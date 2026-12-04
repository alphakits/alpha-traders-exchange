import { createHash, randomBytes, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import { requireAuditDatabaseUrl } from "../scripts/integration/audit-database-url.mjs";
import { AUTH_COOKIE_NAME, AUTH_PHONE_VERIFIED_COOKIE_NAME, AUTH_VERIFIED_COOKIE_NAME } from "../src/lib/auth-constants";
import { adminCommissionDestination } from "../src/lib/action-destinations";
import { commissionPaymentDestination } from "../src/lib/commission-payment-destination";
import { confirmMobileCommissionPayment, manualPaymentReason } from "./support/owner-commission-payment";

// The CI database already has the production owner-commission migrations. Add
// unique rows directly so production fixture endpoints can stay inaccessible.
async function seedCommission(pool: Pool) {
  const suffix = randomUUID();
  const ownerId = `manual-owner-${suffix}`, sellerId = `manual-seller-${suffix}`, commissionId = `manual-fee-${suffix}`;
  const now = new Date().toISOString();
  const token = randomBytes(32).toString("hex");
  const hashed = createHash("sha256").update(token).digest("hex");
  const expiresAt = new Date(Date.now() + 3_600_000).toISOString();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const [id, role, fullName] of [[ownerId, "owner", "QA Owner"], [sellerId, "approved_seller", "QA Seller"]]) {
      const email = `${id}@example.test`;
      const user = { id, email, fullName, role, roles: [role], sellerStatus: "approved_seller", emailVerified: true,
        emailVerifiedAt: now, verifiedPhone: "+972500000111", whatsappNumber: "+972500000111", phoneVerifiedAt: now,
        onboardingCompletedAt: now, ageEligibility: { method: "self_attestation_v1", confirmedAt: now }, buyerVerificationStatus: "verified", onlineStatus: "online", availabilityStatus: "available",
        preferredNetworks: ["TRC20"], preferredPaymentMethods: ["Bank Transfer"], languages: ["English"],
        notificationPreferences: { inApp: true, email: false, sms: false }, createdAt: now, updatedAt: now };
      await client.query(`INSERT INTO alpha_exchange.users (id,email,role,seller_status,availability_status,online_status,created_at,updated_at,sort_index,payload)
        VALUES ($1,$2,$3,'approved_seller','available','online',$4,$4,0,$5)`, [id, email, role, now, user]);
    }
    await client.query(`INSERT INTO alpha_exchange.sessions (token_hash,user_id,expires_at,created_at,sort_index,payload)
      VALUES ($1,$2,$3,$4,0,$5)`, [hashed, ownerId, expiresAt, now, { token: hashed, userId: ownerId, expiresAt, createdAt: now }]);
    const due = new Date(Date.now() - 60_000).toISOString();
    const commission = { id: commissionId, source: "admin_manual", sellerId, issuedByUserId: ownerId, issueReason: "Mobile commission settlement QA",
      rate: 0, grossAmount: 0, commissionAmount: 4.18, paymentExpectedAmount: 4.180001, paymentExpectedAmountMode: "unique_v1",
      paymentExpectedAmountAssignedAt: now, paymentStatus: "overdue", dueAt: due, createdAt: now, updatedAt: now };
    await client.query(`INSERT INTO alpha_exchange.commissions (id,seller_id,payment_status,due_at,created_at,updated_at,sort_index,payload)
      VALUES ($1,$2,'overdue',$3,$4,$4,0,$5)`, [commissionId, sellerId, due, now, commission]);
    for (const [status, amount] of [["pending", 5], ["overdue", 6]] as const) {
      const id = `${commissionId}-${status}`;
      const openFee = { ...commission, id, paymentStatus: status, commissionAmount: amount, paymentExpectedAmount: amount + 0.000001 };
      await client.query(`INSERT INTO alpha_exchange.commissions (id,seller_id,payment_status,due_at,created_at,updated_at,sort_index,payload)
        VALUES ($1,$2,$3,$4,$5,$5,0,$6)`, [id, sellerId, status, due, now, openFee]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
  return { ownerId, sellerId, commissionId, token };
}

test("an owner settles an overdue mobile commission exactly once on native PostgreSQL", async ({ page, context, baseURL }) => {
  const url = requireAuditDatabaseUrl(process.env.ALPHA_OWNER_COMMISSION_TEST_DATABASE_URL ?? "");
  const pool = new Pool({ connectionString: url.toString(), ssl: { ca: process.env.SUPABASE_DB_CA, rejectUnauthorized: true } });
  try {
    const { ownerId, sellerId, commissionId, token } = await seedCommission(pool);
    const previousSettlements = async () => (await pool.query(`SELECT id, payment_status,
      (payload - ARRAY['dueAt','displayNumber','updatedAt'])::text AS proof
      FROM alpha_exchange.commissions WHERE payment_status IN ('paid','waived') AND id <> $1 ORDER BY id`, [commissionId])).rows;
    const priorSettlements = await previousSettlements();
    expect(priorSettlements.map(row => row.payment_status)).toEqual(expect.arrayContaining(["paid", "waived"]));
    const previousReminderEvidence = async () => {
      const ids = priorSettlements.map(row => row.id as string);
      const hrefs = ids.flatMap(id => [commissionPaymentDestination(id), adminCommissionDestination(id)]);
      return (await pool.query(`SELECT id FROM alpha_exchange.notifications WHERE payload->>'actionHref'=ANY($1::text[]) AND payload->>'title' IN ('Commission overdue','Commission verification pending')
        UNION ALL SELECT id FROM alpha_exchange.audit_logs WHERE payload->>'action'='commission_overdue' AND payload->>'details'=ANY($2::text[]) ORDER BY id`,
        [hrefs, ids.map(id => `Commission ${id} is overdue.`)])).rows;
    };
    const priorEvidence = await previousReminderEvidence();
    // A real, expiring, hashed owner session authenticates every application request.
    await context.addCookies([[AUTH_COOKIE_NAME, token], [AUTH_VERIFIED_COOKIE_NAME, "1"], [AUTH_PHONE_VERIFIED_COOKIE_NAME, "1"]]
      .map(([name, value]) => ({ name, value, url: baseURL!, httpOnly: true, sameSite: "Lax" as const })));
    await context.route("**/*", route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
    const protectedFixture = await page.request.get("/api/testing/alpha-exchange-state", { headers: { "x-alpha-test-support": "enabled" } });
    expect(protectedFixture.status()).toBe(404);
    const { card, dialog, path, response } = await confirmMobileCommissionPayment(page, commissionId);
    expect(response.status()).toBe(200);
    const command = response.request().postDataJSON();
    const receipt = { operationId: command.clientOperationId, outcome: "applied", mutationApplied: true };
    expect(command.clientOperationId).toMatch(/^[a-f0-9-]{36}$/i);
    expect(await response.json()).toMatchObject({ commandReceipt: receipt });
    await expect(dialog).toBeHidden();
    await expect(card.getByText("Payment settled")).toBeVisible();
    await expect(page.getByText("Commission marked paid.", { exact: true })).toBeVisible();

    const retry = await page.request.patch(path, { data: command, headers: { Origin: baseURL! } });
    expect(retry.status(), await retry.text()).toBe(200);
    expect(await retry.json()).toMatchObject({ commandReceipt: receipt });
    const readback = await page.request.get(path);
    expect(readback.status()).toBe(200);
    expect(await readback.json()).toMatchObject({ commandReceipt: receipt });
    const { rows: fees } = await pool.query("SELECT payload FROM alpha_exchange.commissions WHERE id=$1", [commissionId]);
    expect(fees).toHaveLength(1);
    expect(fees[0].payload).toMatchObject({ id: commissionId, sellerId, commissionAmount: 4.18, paymentStatus: "paid", paymentProvider: "owner_manual",
      paymentVerificationStatus: "verified", paymentVerificationNotes: manualPaymentReason, ownerResolution: { operationId: command.clientOperationId, actorUserId: ownerId, amountMicros: 4_180_000 } });
    const { rows: audit } = await pool.query("SELECT payload FROM alpha_exchange.audit_logs WHERE payload->'newValue'->'resolution'->>'commissionId'=$1", [commissionId]);
    expect(audit).toHaveLength(1);
    expect(audit[0].payload).toMatchObject({ action: "commission_paid", actorUserId: ownerId, targetUserId: sellerId, reason: manualPaymentReason });
    const { rows: notifications } = await pool.query("SELECT payload FROM alpha_exchange.notifications WHERE user_id=$1 AND payload->>'reason'='commission_owner_resolution'", [sellerId]);
    expect(notifications).toHaveLength(1);
    expect(notifications[0].payload.title).toBe("Commission marked paid by the owner");
    expect(await previousSettlements()).toEqual(priorSettlements);
    expect(await previousReminderEvidence()).toEqual(priorEvidence);
    for (const [status, amount] of [["pending", 5], ["overdue", 6]] as const) {
      const id = `${commissionId}-${status}`;
      const overdue = await pool.query("SELECT payload FROM alpha_exchange.commissions WHERE id=$1", [id]);
      expect(overdue.rows[0].payload).toMatchObject({ paymentStatus: "overdue", commissionAmount: amount, paymentExpectedAmount: amount + 0.000001, overdueNotifiedAt: expect.any(String) });
      const reminders = await pool.query(`SELECT payload FROM alpha_exchange.notifications WHERE user_id=$1
        AND payload->>'reason'='commission_payment_due' AND payload->>'actionHref'=$2`, [sellerId, commissionPaymentDestination(id)]);
      expect(reminders.rowCount).toBe(1);
      const reviews = await pool.query(`SELECT n.payload FROM alpha_exchange.notifications n JOIN alpha_exchange.users u ON u.id=n.user_id
        WHERE u.role='owner' AND n.payload->>'actionHref'=$1 AND n.payload->>'actionLabel'='Review Commission'`, [adminCommissionDestination(id)]);
      expect(reviews.rowCount).toBe(1);
      const overdueAudits = await pool.query("SELECT id FROM alpha_exchange.audit_logs WHERE payload->>'action'='commission_overdue' AND payload->>'details'=$1", [`Commission ${id} is overdue.`]);
      expect(overdueAudits.rowCount).toBe(1);
    }
  } finally { await pool.end(); }
});
