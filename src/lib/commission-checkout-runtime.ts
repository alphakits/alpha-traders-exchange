import "server-only";
import { getRuntimePostgresPool } from "@/lib/postgres-runtime";
import { getAlphaExchangeRepository } from "@/lib/alpha-exchange-repository";
import { invalidateAlphaExchangeStoreCache, publishCommittedNotifications } from "@/lib/alpha-exchange-store";
import type { AlphaExchangeDb, AlphaExchangeNotification } from "@/types/alpha-exchange";
import { verifyBep20Commission } from "@/lib/bep20-commission-verifier";
import { readEvmCheckoutPolicy } from "./commission-evm-policy";
import { evmObserver, evmScope, scanEvmCheckoutNetwork } from "./commission-evm-observer";
import { readNewTronRoute } from "./commission-tron-route";
import { cachedCommissionNetworkAvailability } from "./commission-network-availability";
import type { EvmNetwork, EvmRoute, EvmObservation } from "../../packages/evm-commission/evm-commission.mjs";
import type { CheckoutNetwork, CheckoutRoute } from "./commission-checkout-workflow";
import { resolveCommissionWalletForNetwork } from "@/lib/commission-config";
import { commissionRecipientCutoverAt, readTronFeeStorageReady } from "./commission-tron-storage";
import { verifyBinanceInternalCommissionDeposit, scanTronCommissionDeposits, scanBep20CommissionDeposits, scanBinanceCommissionDeposits } from "@/lib/commission-deposit-discovery";
import { discoverCommissionHistory, postgresCommissionHistoryStore, type CommissionHistoryScope } from "@/lib/commission-deposit-history";
import { verifyCommissionBatchTronReceipt } from "@/lib/commission-batch-tron-verifier";
import { createCommissionCheckoutWorkflow, pendingCommissionCheckouts, type CommissionCheckout } from "./commission-checkout-workflow";

export async function getCommissionCheckoutRuntime() {
  if (process.env.ALPHA_EXCHANGE_COMMISSION_CHECKOUT_V1 !== "1") throw new Error("Automatic checkout is not enabled");
  const pool = getRuntimePostgresPool();
  if (!pool) throw new Error("Durable checkout storage is required");
  const guard = await pool.query<{ ready: boolean }>(`SELECT
    to_regclass('alpha_exchange.commission_checkouts') IS NOT NULL
    AND to_regclass('alpha_exchange.commission_deposit_scan_progress') IS NOT NULL
    AND to_regclass('alpha_exchange.commission_checkout_amount_reservations') IS NOT NULL
    AND to_regclass('alpha_exchange.commission_checkout_receipt_recoveries') IS NOT NULL
    AND to_regclass('alpha_exchange.commission_batch_receipt_reservations') IS NOT NULL
    AND to_regprocedure('alpha_exchange.commission_checkout_tolerance_matches(jsonb,jsonb)') IS NOT NULL
    AND to_regprocedure('alpha_exchange.is_earlier_checkout_received_amount(text,bigint,numeric)') IS NOT NULL
    AND to_regprocedure('alpha_exchange.is_closed_checkout_rounded_reference(text,bigint,numeric)') IS NOT NULL
    AND to_regprocedure('alpha_exchange.is_closed_same_seller_checkout_reference(text,jsonb,bigint)') IS NOT NULL
    AND alpha_exchange.commission_checkout_tolerance_micros() = 2000000
    AND (SELECT count(*)=4 FROM pg_trigger WHERE tgenabled='O' AND
      (tgrelid='alpha_exchange.audit_logs'::regclass AND tgname IN ('reserve_commission_checkout','reserve_approved_commission_batch_receipt')
      OR tgrelid='alpha_exchange.commissions'::regclass AND tgname IN ('protect_commission_checkout_amount','enforce_commission_batch_receipt_reservation'))) AS ready`);
  if (!guard.rows[0]?.ready) throw new Error("Automatic checkout storage guards are unavailable");
  const routeStorageReady = await readTronFeeStorageReady(pool);
  // Older schemas remain usable, but never advertise a switch they cannot persist.
  const switchGuard = await pool.query<{ ready: boolean }>(`SELECT
    to_regprocedure('alpha_exchange.assert_owner_checkout_network_switch(jsonb,text)') IS NOT NULL
    AND coalesce(has_function_privilege(to_regprocedure('alpha_exchange.assert_owner_checkout_network_switch(jsonb,text)'), 'EXECUTE'), false)
    AND EXISTS (SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('alpha_exchange.reserve_commission_checkout()')
      AND position('owner_switch_same_group_amount_reference_v1' in prosrc)>0)
    AND EXISTS (SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('alpha_exchange.check_onchain_checkout_issuance()')
      AND position('assert_owner_checkout_network_switch' in prosrc)>0)
    AND EXISTS (SELECT 1 FROM pg_trigger WHERE NOT tgisinternal AND tgenabled IN ('O','A')
      AND tgrelid=to_regclass('alpha_exchange.audit_logs') AND tgname='check_onchain_checkout_issuance'
      AND tgfoid=to_regprocedure('alpha_exchange.check_onchain_checkout_issuance()'))
    AND EXISTS (SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('alpha_exchange.check_evm_fee_settlement()')
      AND position('The commission group already has a different settled receipt' in prosrc)>0)
    AND EXISTS (SELECT 1 FROM pg_trigger WHERE NOT tgisinternal AND tgenabled IN ('O','A')
      AND tgrelid=to_regclass('alpha_exchange.commissions') AND tgname='check_evm_fee_settlement'
      AND tgfoid=to_regprocedure('alpha_exchange.check_evm_fee_settlement()') AND tgdeferrable AND tginitdeferred) AS ready`);
  const retiredAt = await commissionRecipientCutoverAt(pool);
  const repository = await getAlphaExchangeRepository();
  async function prepareOwnerRoute(network: CheckoutNetwork): Promise<CheckoutRoute> {
    const policy = await readEvmCheckoutPolicy(pool!);
    if (!routeStorageReady || !policy.active || retiredAt === null) throw new Error("Owner checkout unavailable");
    if (network === "TRC20") {
      const tron = readNewTronRoute(process.env);
      if (!tron || Date.parse(tron.activatedAt) > Date.now()) throw new Error("TRON checkout unavailable");
      return { version: 2, network, recipient: tron.recipient };
    }
    if (!policy.networks.includes(network)) throw new Error("EVM network unavailable");
    const observer = evmObserver(network);
    const route = await observer.issueRoute(network);
    const probe = await observer.scanPage(route, null, 16);
    if (probe.status !== "complete") throw new Error("EVM receiving history unavailable");
    return route;
  }
  const workflow = createCommissionCheckoutWorkflow({
    legacyRetiredAt: retiredAt,
    ownerNetworkChangesEnabled: switchGuard.rows[0]?.ready === true,
    prepareOwnerRoute,
    async ownerNetworks() {
      const networks = ["TRC20", "BEP20", "ERC20"] as const;
      const eligibility = `${routeStorageReady ? "ready" : "held"}:${retiredAt ?? "legacy"}`;
      const available = await Promise.all(networks.map(network =>
        cachedCommissionNetworkAvailability(pool!, `${eligibility}:${network}`, () => prepareOwnerRoute(network))));
      return networks.filter((_, i) => available[i]);
    },
    assertRouteStorageReady() {
      if (!routeStorageReady) throw new Error("Recipient-bound checkout storage is unavailable");
    },
    // Read-only checkout state needs no trade history, attachments or sessions.
    // Keep the complete canonical snapshot for mutations and their rebase below.
    read: () => repository.loadSelectedSnapshot(["users", "commissions", "audit_logs"]),
    async atomic(mutation) {
      const snapshot = await repository.loadSnapshot();
      let notifications: AlphaExchangeNotification[] = [];
      const apply = (latest: AlphaExchangeDb) => {
        const existingIds = new Set(latest.notifications.map(notification => notification.id));
        const result = mutation(latest);
        notifications = latest.notifications.filter(notification => !existingIds.has(notification.id));
        return result;
      };
      let result = apply(snapshot);
      await repository.saveSnapshot(snapshot, { selectedTables: ["commissions", "audit_logs", "notifications"],
        rebaseOnLatest: (latest) => { result = apply(latest); return latest; } });
      publishCommittedNotifications(notifications);
      return result;
    },
    destination(network) {
      const resolved = resolveCommissionWalletForNetwork(network);
      if (!resolved.available) throw new Error("Commission destination unavailable");
      return resolved.walletAddress;
    },
    async verify(receipt, earliestTimestamp, route) {
      if (route?.version === 3) {
        if (!routeStorageReady || !receipt.coverage || !receipt.receiptKey) return { verified: false, pending: true };
        const policy = await readEvmCheckoutPolicy(pool);
        if (!policy.networks.includes(route.network)) return { verified: false, pending: true };
        return evmObserver(route.network).verify(route, receipt as EvmObservation, receipt.coverage, receipt.amountMicros, earliestTimestamp);
      }
      if (route) {
        if (!routeStorageReady) return { verified: false, pending: true };
        if (route.version !== 2 || route.network !== "TRC20" || receipt.network !== "TRC20"
          || !/^[a-f0-9]{64}$/i.test(receipt.signature) || receipt.recipient !== route.recipient) return { verified: false };
        return verifyCommissionBatchTronReceipt({ ...receipt, network: "TRC20" }, earliestTimestamp, route.recipient);
      }
      if (receipt.recipient !== undefined || receipt.network === "ERC20") return { verified: false };
      const resolved = resolveCommissionWalletForNetwork(receipt.network);
      if (!resolved.available) return { verified: false };
      if (receipt.signature.startsWith("binance-deposit:")) return verifyBinanceInternalCommissionDeposit({
        signature: receipt.signature, network: receipt.network, recipient: resolved.walletAddress,
        amount: receipt.amountMicros / 1e6, earliestTimestamp, depositTimestamp: receipt.timestamp,
        ...(retiredAt !== null ? { beforeTimestamp: retiredAt } : {}) });
      if (receipt.network === "BEP20") return verifyBep20Commission({ txHash: receipt.signature,
        recipientWalletAddress: resolved.walletAddress, amountDueUsdt: receipt.amountMicros / 1e6,
        earliestPaymentTimestampMs: earliestTimestamp, ...(retiredAt !== null ? { beforeTimestamp: retiredAt } : {}) });
      const tronReceipt = { ...receipt, network: "TRC20" as const };
      return retiredAt === null ? verifyCommissionBatchTronReceipt(tronReceipt, earliestTimestamp)
        : verifyCommissionBatchTronReceipt(tronReceipt, earliestTimestamp, undefined, retiredAt);
    },
    afterCommit: invalidateAlphaExchangeStoreCache,
  });
  return { ...workflow,
    async scan(deadline: number) {
      const snapshot = await repository.loadSelectedSnapshot(["commissions", "audit_logs"]);
      const pending = pendingCommissionCheckouts(snapshot);
      if (!pending.length) return { enabled: true, pendingCheckouts: 0, scanned: 0, verified: 0, errors: 0, complete: true };
      const groups = new Map<CommissionHistoryScope, CommissionCheckout[]>();
      const evmRoutes = new Map<string, EvmRoute>();
      let missingRouteStorage = false;
      for (const checkout of pending) {
        if (!checkout.onchainRoute && retiredAt !== null && Date.parse(checkout.createdAt) >= retiredAt) continue;
        if (checkout.onchainRoute?.version === 3) {
          evmRoutes.set(evmScope(checkout.onchainRoute), checkout.onchainRoute);
          continue;
        }
        if (checkout.onchainRoute && !routeStorageReady) {
          missingRouteStorage = true;
          continue;
        }
        const scope: CommissionHistoryScope = checkout.onchainRoute ? `checkout:tron-v2:${checkout.onchainRoute.recipient}` : "checkout";
        const group = groups.get(scope);
        if (group) group.push(checkout);
        else groups.set(scope, [checkout]);
      }
      const store = postgresCommissionHistoryStore(pool);
      const histories = await Promise.all([...groups].map(([scope, group]) => {
        const address = group[0].onchainRoute?.recipient;
        return discoverCommissionHistory({ scope, retiredAt: scope === "checkout" ? retiredAt ?? undefined : undefined, since: Math.min(...group.map(checkout => Date.parse(checkout.createdAt))),
          networks: [...new Set(group.map(checkout => checkout.network).filter((network): network is "TRC20" | "BEP20" => network !== "ERC20"))], store,
          scanners: { TRC20: address ? (since, progress) => scanTronCommissionDeposits(since, progress, address) : scanTronCommissionDeposits,
            BEP20: scanBep20CommissionDeposits, BINANCE_DEPOSITS: scanBinanceCommissionDeposits } });
      }));
      const evmIncomplete = new Set<EvmNetwork>();
      const releases: Awaited<ReturnType<typeof scanEvmCheckoutNetwork>>[] = [];
      if (evmRoutes.size) {
        const policy = await readEvmCheckoutPolicy(pool);
        const networks = [...new Set([...evmRoutes.values()].map(route => route.network))];
        await Promise.all(networks.map(async network => {
          if (!routeStorageReady || !policy.networks.includes(network) || Date.now() + 14_000 >= deadline) {
            evmIncomplete.add(network);
            return;
          }
          try {
            const routes = [...evmRoutes.values()].filter(route => route.network === network);
            const scan = await scanEvmCheckoutNetwork(pool, routes, deadline);
            releases.push(scan);
            if (!scan.complete) evmIncomplete.add(network);
          } catch { evmIncomplete.add(network); }
        }));
      }
      const newlyCovered = releases.flatMap(scan => scan.deposits);
      const result = await workflow.reconcile({ deposits: [...histories.flatMap(history => history.deposits), ...newlyCovered], deadline, limit: 2 });
      // Fixed diagnostic fields only: never log persisted provider cursors or receipt details.
      const scopes = [...groups.keys()];
      const healthByProvider: Record<string, object> = {};
      for (const [index, history] of histories.entries()) {
        for (const [provider, health] of Object.entries(history.providers)) {
          const label = scopes[index] === "checkout" ? provider : `TRC20_ROUTE_${index}`;
          healthByProvider[label] = {
            configured: health.configured, complete: health.complete, pages: health.pages ?? 0, deposits: health.deposits ?? 0,
            ...(health.error ? { error: health.error } : {}),
            ...(health.diagnostics ? { diagnostics: health.diagnostics } : {}),
          };
        }
      }
      const providerHealth = JSON.stringify(healthByProvider);
      const incomplete = new Set<CheckoutNetwork>([...histories.flatMap(history => history.incompleteNetworks), ...evmIncomplete]);
      if (missingRouteStorage) incomplete.add("TRC20");
      return { enabled: true, pendingCheckouts: pending.length, scanned: histories.reduce((count, history) => count + history.scanned, newlyCovered.length),
        complete: !missingRouteStorage && evmIncomplete.size === 0 && histories.every(history => history.complete), incompleteNetworks: [...incomplete],
        checkpointConflict: histories.some(history => history.checkpointConflict) || releases.some(scan => scan.conflict), providerHealth, ...result };
    },
  };
}
