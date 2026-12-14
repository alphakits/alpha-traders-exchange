import { randomUUID } from "node:crypto";
import type { AlphaExchangeDb, AlphaExchangeUser } from "@/types/alpha-exchange";
import type { DemandTerms, UsdtDemand, DemandWorkspace } from "@/types/usdt-demand";
import type { MarketSnapshot } from "@/types/market";
import { hasSellerOperationalAccess } from "@/lib/seller-approval-verification";
import { needsMarketplaceWhatsAppVerification } from "@/lib/phone-verification";
import { formatIls, formatUsdt } from "@/lib/usdt-demand-format";
import { isOpenBuyerRequest, MAX_BUYER_ACTIVE_REQUESTS } from "@/lib/requestable-listing";
import { demandIdentityProjector } from "@/lib/usdt-demand-identity";
import { isWisePaymentsEnabled, getWisePaymentsMode } from "@/lib/wise-payments-capability";
import { demandAcceptedMatch, demandExpiresAtMs, demandMatchBlockCode } from "./usdt-demand-policy";
import { assertDemandActor, assertDemandListing, assertDemandResponsePrice, assertDemandTerms, canRespond, DEMAND_COOLDOWN_MS, DEMAND_TTL_MS, DEMAND_PUBLICATION_WINDOW_MS, DEMAND_PUBLICATION_LIMIT, demandChangeSchema, demandCreateSchema, DemandError, demandListingAvailableAmount, demandOfferSchema, demandReference, demandState } from "./usdt-demand-policy";

function actor(db: AlphaExchangeDb, id: string) {
  const user = db.users.find(u => u.id === id); assertDemandActor(user); return user;
}
function sameTerms(left: DemandTerms, right: DemandTerms) {
  return (["amount", "price", "network", "paymentMethod", "city"] as const).every(key => left[key] === right[key])
    && (left.currency ?? "ILS") === (right.currency ?? "ILS")
    && (left.bankTransferProvider ?? "israeli_bank") === (right.bankTransferProvider ?? "israeli_bank");
}
function expire(db: AlphaExchangeDb, now: number) {
  for (const d of db.usdtDemands ?? []) {
    const accepted = demandAcceptedMatch(d);
    // Close legacy reopened rows under the same lock as a new publication,
    // preserving their original trade pointer and the one-open SQL invariant.
    if (accepted && d.state !== "matched") {
      d.state = accepted.purchaseRequestId ? "matched" : "cancelled";
      d.purchaseRequestId = accepted.purchaseRequestId; d.acceptedOfferId = accepted.offerId;
      d.updatedAt = new Date(now).toISOString();
    } else if (d.state === "open" && demandExpiresAtMs(d) <= now) {
      d.state = "expired"; d.updatedAt = new Date(now).toISOString();
    }
  }
}
function notice(db: AlphaExchangeDb, user: AlphaExchangeUser, d: UsdtDemand, offerId?: string) {
  const id = `demand-notice:${d.id}:${d.revision}:${offerId ?? "new"}:${user.id}`;
  if (db.notifications.some(n => n.id === id)) return;
  const title = offerId ? "New response to your USDT request" : "New USDT request";
  const offeredPrice = offerId ? d.offers.find(o => o.id === offerId)?.price ?? d.price : d.price;
  const moneyPrefix = d.currency === "USD" ? "USD " : "₪";
  const provider = d.bankTransferProvider === "wise" ? " · Wise" : "";
  const message = `${formatUsdt(d.amount)} USDT ${offerId ? "offered" : "requested"} at ${moneyPrefix}${formatIls(offeredPrice)} per USDT. ${d.paymentMethod}${provider} · ${d.network}.`;
  const href = `/usdt-exchange/requests/${encodeURIComponent(d.id)}${offerId ? `?offer=${encodeURIComponent(offerId)}` : ""}`;
  db.notifications.push({ id, userId: user.id, category: "listing", title, titleEn: title, message, messageEn: message,
    titleAr: offerId ? "رد جديد على طلب USDT الخاص بك" : "طلب USDT جديد",
    messageAr: `${offerId ? "عرض" : "طلب"} ${formatUsdt(d.amount)} USDT بسعر ${moneyPrefix}${formatIls(offeredPrice)} لكل USDT. ${d.network}${provider}.`,
    isRead: false, createdAt: new Date().toISOString(), relatedHref: href, actionHref: href,
    state: user.notificationPreferences?.inApp === false ? "archived" : "unread",
    archivedAt: user.notificationPreferences?.inApp === false ? new Date().toISOString() : undefined,
    demandEmail: user.notificationPreferences?.email === true ? { demandId: d.id, offerId, revision: d.revision, state: "pending" } : undefined,
  });
}
function notifySellers(db: AlphaExchangeDb, d: UsdtDemand) {
  for (const user of db.users) if (canRespond(db, user, d.requesterId)) notice(db, user, d);
}
const demandStatusCopy = {
  cancelled: {
    title: "USDT request cancelled",
    message: "The buyer cancelled the USDT request you responded to. Your response is no longer available.",
    titleAr: "تم إلغاء طلب USDT",
    messageAr: "ألغى المشتري طلب USDT الذي رددت عليه. لم يعد ردك متاحاً.",
  },
  edited: {
    title: "USDT request terms changed",
    message: "The buyer changed the request terms. Review the updated request before submitting a new response.",
    titleAr: "تغيّرت شروط طلب USDT",
    messageAr: "غيّر المشتري شروط الطلب. راجع الشروط الجديدة قبل تقديم رد جديد.",
  },
  expired: {
    title: "Your USDT request expired",
    message: "Your USDT request expired. Open it to review the terms and publish it again if you still need USDT.",
    titleAr: "انتهت صلاحية طلب USDT الخاص بك",
    messageAr: "انتهت صلاحية طلب USDT الخاص بك. افتحه لمراجعة الشروط ونشره مجدداً إذا كنت لا تزال بحاجة إلى USDT.",
  },
  withdrawn: {
    title: "Response to your USDT request withdrawn",
    message: "A seller withdrew their response to your USDT request. Open the request to review other responses.",
    titleAr: "تم سحب رد على طلب USDT الخاص بك",
    messageAr: "سحب أحد البائعين رده على طلب USDT الخاص بك. افتح الطلب لمراجعة الردود الأخرى.",
  },
};

/** Status changes go only to an existing counterparty, never the seller feed.
 * Keep these separate from demandEmail, whose templates require an open offer. */
function statusNotice(db: AlphaExchangeDb, demand: UsdtDemand, actorId: string | null, recipientId: string,
  event: keyof typeof demandStatusCopy, offerId?: string) {
  const recipient = db.users.find(user => user.id === recipientId);
  const actor = db.users.find(user => user.id === actorId);
  if (!recipient || recipient.disabled || recipientId === actorId
    || (actorId && recipient.blockedUserIds?.includes(actorId)) || actor?.blockedUserIds?.includes(recipientId)) return false;
  try { assertDemandActor(recipient); } catch { return false; }
  if ((event === "cancelled" || event === "edited") && !canRespond(db, recipient, demand.requesterId)) return false;
  const kind = event === "withdrawn" ? `withdrawn-${offerId}` : event;
  const id = `demand-notice:${demand.id}:${demand.revision}:${kind}:${recipientId}`;
  if (db.notifications.some(notification => notification.id === id)) return false;
  const href = `/usdt-exchange/requests/${encodeURIComponent(demand.id)}${event === "withdrawn" && offerId ? `?offer=${encodeURIComponent(offerId)}` : ""}`;
  const { title, message, titleAr, messageAr } = demandStatusCopy[event];
  const at = new Date().toISOString();
  db.notifications.push({
    id, userId: recipientId, category: "listing", title, titleEn: title, message, messageEn: message,
    titleAr, messageAr,
    reason: event === "withdrawn" ? "buy_request_offer_withdrawn" : `buy_request_${event}`,
    priority: event === "withdrawn" ? "high" : "normal",
    isRead: false, createdAt: at, relatedHref: href, actionHref: href, actionLabel: "View USDT request",
    state: recipient.notificationPreferences?.inApp === false ? "archived" : "unread",
    archivedAt: recipient.notificationPreferences?.inApp === false ? at : undefined,
  });
  return true;
}

export const DEMAND_EXPIRY_NOTIFICATION_BATCH = 100;
export const DEMAND_EXPIRY_NOTIFICATION_LOOKBACK_MS = 24 * 60 * 60 * 1000;
export function isDemandExpiryNotificationDue(demand: UsdtDemand, now: number) {
  const expiresAt = demandExpiresAtMs(demand);
  return ["open", "expired"].includes(demand.state) && expiresAt > 0 && expiresAt <= now
    && expiresAt >= now - DEMAND_EXPIRY_NOTIFICATION_LOOKBACK_MS
    && (demand.expiryNotifiedRevision ?? 0) < demand.revision
    && !demandAcceptedMatch(demand) && !demand.offers.some(offer => offer.state === "accepted");
}

/** Observe the existing expiry policy without changing request, offer or trade
 * state. The revision marker survives inbox pruning/deletion. The lookback
 * permits delayed cron recovery without alerting historical requests on rollout. */
export function appendDueDemandExpiryNotifications(db: AlphaExchangeDb, now = Date.now()) {
  let notified = 0;
  let processed = 0;
  const due = (db.usdtDemands ?? []).filter(demand => isDemandExpiryNotificationDue(demand, now))
    .sort((a, b) => demandExpiresAtMs(a) - demandExpiresAtMs(b) || a.id.localeCompare(b.id));
  const existingIds = new Set(db.notifications.map(notification => notification.id));
  for (const demand of due) {
    const existing = existingIds.has(`demand-notice:${demand.id}:${demand.revision}:expired:${demand.requesterId}`);
    const created = !existing && statusNotice(db, demand, null, demand.requesterId, "expired");
    if (existing || created) {
      demand.expiryNotifiedRevision = demand.revision;
      processed += 1;
      if (created) notified += 1;
    }
    if (processed >= DEMAND_EXPIRY_NOTIFICATION_BATCH) break;
  }
  return { notified };
}
function assertSingleOpen(db: AlphaExchangeDb, userId: string, exceptId?: string) {
  if ((db.usdtDemands ?? []).some(d => d.requesterId === userId && d.id !== exceptId && d.state === "open")) throw new DemandError("OPEN_REQUEST_EXISTS", "You already have an open USDT request. Update or cancel it first.");
}
function publicationLimits(db: AlphaExchangeDb, userId: string, now: number) {
  const times = (db.usdtDemands ?? []).filter(d => d.requesterId === userId)
    .flatMap(d => d.history.filter(h => ["created", "renewed"].includes(h.action)).map(h => Date.parse(h.at)))
    .filter(Number.isFinite).sort((a, b) => a - b);
  const recent = times.filter(at => now - at < DEMAND_PUBLICATION_WINDOW_MS);
  const cooldownUntil = (times.at(-1) ?? 0) + DEMAND_COOLDOWN_MS;
  const dailyUntil = recent.length >= DEMAND_PUBLICATION_LIMIT ? recent[recent.length - DEMAND_PUBLICATION_LIMIT] + DEMAND_PUBLICATION_WINDOW_MS : 0;
  const nextAt = Math.max(cooldownUntil, dailyUntil);
  const openRequestId = db.usdtDemands?.find(d => d.requesterId === userId && d.state === "open" && !demandAcceptedMatch(d) && demandExpiresAtMs(d) > now)?.id ?? null;
  return { cooldownUntil, dailyUntil, publishing: { remaining: Math.max(0, DEMAND_PUBLICATION_LIMIT - recent.length), nextAllowedAt: nextAt > now ? new Date(nextAt).toISOString() : null, openRequestId } };
}
function assertPostRate(db: AlphaExchangeDb, userId: string, now: number) {
  const limits = publicationLimits(db, userId, now);
  if (limits.cooldownUntil > now) throw new DemandError("REQUEST_COOLDOWN", "Wait five minutes between publishing or renewing requests.", 429);
  if (limits.dailyUntil > now) throw new DemandError("DAILY_LIMIT", "You can publish up to two requests in any 24 hours. Editing an open request does not use a publication.", 429);
}
export function createDemand(db: AlphaExchangeDb, userId: string, body: unknown, market: MarketSnapshot, assertCanPublish: () => void = () => {}) {
  const input = demandCreateSchema.parse(body); actor(db, userId);
  const previous = (db.usdtDemands ?? []).find(d => d.requesterId === userId && d.operationId === input.operationId);
  if (previous) {
    const originalTerms = previous.createTerms ?? previous;
    if (!sameTerms(originalTerms, input.terms)) throw new DemandError("IDEMPOTENCY_CONFLICT", "This submission key was already used with different terms.");
    return previous;
  }
  assertCanPublish();
  const now = Date.now(); expire(db, now); assertSingleOpen(db, userId); assertPostRate(db, userId, now);
  assertDemandTerms(input.terms, market, now);
  const at = new Date(now).toISOString();
  const demand: UsdtDemand = { ...input.terms, city: input.terms.paymentMethod === "Face-to-Face (Meet in Person)" ? input.terms.city : "",
    id: `demand-${randomUUID()}`, requesterId: userId, operationId: input.operationId, createTerms: { ...input.terms }, revision: 1, state: "open",
    createdAt: at, updatedAt: at, expiresAt: new Date(now + DEMAND_TTL_MS).toISOString(), offers: [],
    history: [{ action: "created", actorId: userId, at, revision: 1 }] };
  (db.usdtDemands ??= []).push(demand); notifySellers(db, demand); return demand;
}
export function changeDemand(db: AlphaExchangeDb, userId: string, id: string, body: unknown, market?: MarketSnapshot) {
  const input = demandChangeSchema.parse(body); actor(db, userId);
  const demand = (db.usdtDemands ?? []).find(d => d.id === id && d.requesterId === userId);
  if (!demand) throw new DemandError("NOT_FOUND", "Request not found.", 404);
  if (demand.revision !== input.revision) throw new DemandError("REQUEST_CHANGED", "This request changed. Refresh before trying again.");
  // A selected response permanently locks its request, including after the
  // resulting trade closes. A later purchase needs a separate publication.
  if (demandAcceptedMatch(demand)) {
    throw new DemandError("TRADE_EXISTS", "This accepted request is locked. Continue in the existing Trade Room.");
  }
  const now = Date.now(); expire(db, now);
  if (input.action === "cancel" && demand.state === "cancelled") return demand;
  const wasOpen = demand.state === "open";
  // Older clients used renew for both editing and publishing again. A request
  // that is still open always follows edit rules, so retries/old clients cannot
  // extend its lifetime or consume an additional publication by editing it.
  const editing = input.action !== "cancel" && wasOpen;
  if (input.action === "edit" && !editing) throw new DemandError("REQUEST_CHANGED", "This request has closed. Publish it again to receive new responses.");
  if (input.action !== "cancel") {
    if (!market) throw new DemandError("QUOTE_UNAVAILABLE", "A fresh USD/ILS reference is required. Please try again shortly.");
    assertSingleOpen(db, userId, id);
    if (!editing) assertPostRate(db, userId, now);
    assertDemandTerms(input.terms, market, now);
    if (editing && sameTerms(demand, input.terms)) return demand;
    demand.createTerms ??= { amount: demand.amount, price: demand.price, network: demand.network, paymentMethod: demand.paymentMethod, city: demand.city,
      ...(demand.currency ? { currency: demand.currency } : {}), ...(demand.bankTransferProvider ? { bankTransferProvider: demand.bankTransferProvider } : {}) };
    delete demand.currency;
    delete demand.bankTransferProvider;
    Object.assign(demand, input.terms); demand.state = "open";
    if (!editing) demand.expiresAt = new Date(now + DEMAND_TTL_MS).toISOString();
  } else demand.state = "cancelled";
  demand.revision += 1; demand.updatedAt = new Date(now).toISOString();
  const priorTrade = { purchaseRequestId: demand.purchaseRequestId, offerId: demand.acceptedOfferId };
  delete demand.purchaseRequestId; delete demand.acceptedOfferId;
  const affectedSellers = new Set<string>();
  for (const offer of demand.offers) {
    if (offer.state !== "open") continue;
    if (wasOpen && offer.revision === input.revision) affectedSellers.add(offer.sellerId);
    offer.state = "superseded";
  }
  demand.history.push({ action: input.action === "cancel" ? "cancelled" : editing ? "edited" : "renewed", actorId: userId, at: demand.updatedAt, revision: demand.revision, ...priorTrade });
  for (const sellerId of affectedSellers) statusNotice(db, demand, userId, sellerId, editing ? "edited" : "cancelled");
  // Editing is unrestricted by publication quota, so it must not rebroadcast
  // a new-request notice to every seller. Existing cards refresh by revision.
  if (input.action === "renew" && !editing) notifySellers(db, demand);
  return demand;
}
export function respondToDemand(db: AlphaExchangeDb, userId: string, id: string, body: unknown, market: MarketSnapshot) {
  const input = demandOfferSchema.parse(body); const seller = actor(db, userId);
  if (needsMarketplaceWhatsAppVerification(seller)) throw new DemandError("WHATSAPP_VERIFICATION_REQUIRED", "Verify your WhatsApp number before making an offer.", 403);
  const demand = (db.usdtDemands ?? []).find(d => d.id === id);
  if (!demand || !canRespond(db, seller, demand.requesterId)) throw new DemandError("NOT_FOUND", "Request not found.", 404);
  const previous = demand.offers.find(o => o.sellerId === userId && o.operationId === input.operationId);
  if (previous) {
    if (previous.listingId !== input.listingId || previous.price !== Number(input.price).toFixed(2) || previous.revision !== input.revision) throw new DemandError("IDEMPOTENCY_CONFLICT", "This response key was already used with different terms.");
    return previous;
  }
  if (demandState(db, demand, market) !== "open" || input.revision !== demand.revision) throw new DemandError("REQUEST_CHANGED", "This request is no longer open with these terms.");
  assertDemandTerms({ ...demand, price: input.price }, market);
  const listing = db.marketplaceListings.find(l => l.id === input.listingId && l.sellerId === userId);
  assertDemandListing(db, demand, listing);
  assertDemandResponsePrice(demand, listing, input.price);
  if (demand.offers.some(o => o.sellerId === userId && o.revision === demand.revision && Number(o.price) === Number(input.price))) {
    throw new DemandError("DUPLICATE_RESPONSE_PRICE", "You already sent this price for this request.");
  }
  if (demand.offers.some(o => o.sellerId === userId && Date.now() - Date.parse(o.createdAt) < 60_000)) throw new DemandError("RESPONSE_COOLDOWN", "Wait one minute before updating your response.", 429);
  if (demand.offers.length >= 100) throw new DemandError("RESPONSE_LIMIT", "This request has reached its response limit.");
  for (const offer of demand.offers) if (offer.sellerId === userId && offer.state === "open") offer.state = "superseded";
  const offer = { id: `offer-${randomUUID()}`, sellerId: userId, listingId: listing.id, listingUpdatedAt: listing.updatedAt,
    operationId: input.operationId, revision: demand.revision, price: Number(input.price).toFixed(2), state: "open" as const, createdAt: new Date().toISOString() };
  demand.offers.push(offer); demand.updatedAt = offer.createdAt;
  notice(db, db.users.find(u => u.id === demand.requesterId)!, demand, offer.id); return offer;
}
export function withdrawDemandOffer(db: AlphaExchangeDb, userId: string, id: string, offerId: string) {
  actor(db, userId);
  const demand = (db.usdtDemands ?? []).find(d => d.id === id);
  const offer = demand?.offers.find(o => o.id === offerId && o.sellerId === userId);
  if (!demand || !offer) throw new DemandError("NOT_FOUND", "Response not found.", 404);
  if (offer.state === "accepted") throw new DemandError("TRADE_EXISTS", "Continue in the Trade Room.");
  if (offer.state === "open") {
    const notifyBuyer = demand.state === "open" && !demandAcceptedMatch(demand)
      && offer.revision === demand.revision && demandExpiresAtMs(demand) > Date.now();
    offer.state = "withdrawn"; demand.updatedAt = new Date().toISOString();
    if (notifyBuyer) statusNotice(db, demand, userId, demand.requesterId, "withdrawn", offer.id);
  }
}
export function readDemandWorkspace(db: AlphaExchangeDb, userId: string, market: MarketSnapshot, input: { id?: string; scope?: string; cursor?: string } = {}): DemandWorkspace {
  const user = actor(db, userId);
  const identity = demandIdentityProjector(db, userId);
  const compareRequests = (a: UsdtDemand, b: UsdtDemand) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id);
  const visible = (db.usdtDemands ?? []).filter(d => {
    if (input.id && d.id !== input.id) return false;
    if (d.requesterId === userId) return Boolean(input.id || input.scope !== "available");
    if (!canRespond(db, user, d.requesterId)) return false;
    return Boolean(input.id || (input.scope === "available" && demandState(db, d, market) === "open"));
  }).sort(compareRequests);
  if (input.id && !visible.length) throw new DemandError("NOT_FOUND", "Request not found.", 404);
  // The previous page's last request can close or expire between reads. Its
  // persisted sort key still anchors the next page even when it is no longer
  // part of the visible feed; finding its index there would restart at page 1.
  const anchor = input.cursor ? db.usdtDemands?.find(d => d.id === input.cursor) : undefined;
  if (input.cursor && !anchor) throw new DemandError("CURSOR_INVALID", "This request page is no longer available. Refresh the list.", 400);
  const remaining = anchor ? visible.filter(d => compareRequests(d, anchor) > 0) : visible;
  const page = remaining.slice(0, 30);
  const requests = page.map(d => {
    const state = demandState(db, d, market);
    const offers = d.offers.filter(o => d.requesterId === userId || o.sellerId === userId).map(o => {
      let available = state === "open" && o.state === "open" && o.revision === d.revision;
      try {
        assertDemandTerms({ ...d, price: o.price }, market);
        const listing = db.marketplaceListings.find(l => l.id === o.listingId);
        assertDemandListing(db, d, listing); assertDemandResponsePrice(d, listing, o.price); available &&= listing.updatedAt === o.listingUpdatedAt && listing.sellerId === o.sellerId;
      } catch { available = false; }
      // Only the requester can see whether their other trades prevent a match.
      const matchBlockCode = available && d.requesterId === userId ? demandMatchBlockCode(db, userId, o.sellerId) : undefined;
      return { id: o.id, listingId: o.listingId, price: o.price, revision: o.revision, state: o.state, createdAt: o.createdAt,
        sellerName: identity(o.sellerId).displayName, seller: identity(o.sellerId), isMine: o.sellerId === userId,
        available: available && !matchBlockCode, ...(matchBlockCode ? { matchBlockCode } : {}) };
    });
    const accepted = demandAcceptedMatch(d);
    const canSeeTrade = d.requesterId === userId || d.offers.some(o => o.id === accepted?.offerId && o.sellerId === userId);
    const offer = d.offers.find(o => o.id === accepted?.offerId);
    const settled = canSeeTrade && state === "fulfilled" && offer ? db.purchaseRequests.find(r =>
      r.id === accepted?.purchaseRequestId && r.buyerId === d.requesterId && r.sellerId === offer.sellerId
      && r.listingId === offer.listingId && (!r.usdtDemandId || r.usdtDemandId === d.id)) : undefined;
    const settlement = settled?.pricePerUsdt && (settled.completedAt || settled.status === "completed" || settled.completionReceipt?.completedAt)
      ? { usdtAmount: settled.usdtAmount, fiatAmount: settled.fiatAmount, pricePerUsdt: settled.pricePerUsdt, currency: settled.currency } : undefined;
    return { id: d.id, amount: d.amount, price: d.price, settlement, network: d.network, paymentMethod: d.paymentMethod, city: d.city,
      ...(d.currency ? { currency: d.currency } : {}), ...(d.bankTransferProvider ? { bankTransferProvider: d.bankTransferProvider } : {}),
      revision: d.revision, state, updatedAt: d.updatedAt, expiresAt: new Date(demandExpiresAtMs(d)).toISOString(), isMine: d.requesterId === userId,
      requesterName: identity(d.requesterId).displayName, requester: identity(d.requesterId),
      purchaseRequestId: canSeeTrade ? accepted?.purchaseRequestId : undefined, offers };
  });
  const selected = input.id ? page[0] : undefined;
  const listings = selected && selected.requesterId !== userId ? db.marketplaceListings.filter(l => {
    if (l.sellerId !== userId) return false;
    try { assertDemandListing(db, selected, l); return true; } catch { return false; }
  }).map(l => ({ id: l.id, price: l.price, amount: demandListingAvailableAmount(db, l) })) : [];
  return { actorId: userId, canRespond: hasSellerOperationalAccess(user), reference: demandReference(market), requests, listings,
    ...(isWisePaymentsEnabled() ? { wiseDraftEnabled: true, wisePaymentsMode: getWisePaymentsMode() as "draft" | "hosted" } : {}),
    ...(input.scope !== "available" && (!selected || selected.requesterId === userId) ? {
      buyerCapacity: { used: db.purchaseRequests.filter(r => r.buyerId === userId && isOpenBuyerRequest(r)).length, maximum: MAX_BUYER_ACTIVE_REQUESTS },
    } : {}),
    publishing: publicationLimits(db, userId, Date.now()).publishing,
    nextCursor: page.length < remaining.length ? page.at(-1)!.id : null };
}
