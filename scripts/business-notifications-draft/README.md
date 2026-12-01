# Alpha Traders business notifications — offline draft

**Status:** runnable local rehearsal; no external messages, provider accounts, deployment, or real phone verification.

**Company identity:** Alpha Traders · `alphatraders@alphatraders.co.il`.

The email address is the intended business identity in this draft. This work does not authenticate Google Workspace, migrate the mailbox, change the existing email sender, or prove delivery from that mailbox.

## Source and isolation

- Based on the observed Railway production source `e1b054f73ec10b634c101f360cbe5683df814ff0`, branch `release/alpha-owner-overview-20261201`, read on 2026-12-01.
- Work is isolated on `draft/alpha-business-notifications-20261201`.
- No changes to application routes, registration, trade calculations, production notification code, schemas, provider credentials, dependencies, scheduler, or live configuration.
- The new modules have no production imports, database client, outbound transport or credential reader. Passing production sending flags cannot enable sending.
- Only two explicit synthetic accounts and a synthetic Trade Room are accepted. OTP recipients are the non-routable labels `test:buyer` and `test:seller`.
- No Twilio transport exists in this package. The existing application's historical Twilio code is untouched.
- The branch-specific Vercel Git exclusion protects this draft branch from automatic Vercel deployments. Do not remove that exclusion while reviewing the draft. No pull request is required to run this package.

## Run

Use the repository's Node.js 24 runtime. Core rehearsal and tests have no package dependencies:

```bash
node --test scripts/business-notifications-draft/engine.test.mjs scripts/business-notifications-draft/otp.test.mjs
node scripts/business-notifications-draft/build-preview.mjs
```

Open `scripts/business-notifications-draft/preview.html` directly in a browser. It is self-contained, uses no external fonts/assets, and has `connect-src 'none'`. It does not open the production platform.

For browser verification, use the repository's existing Playwright development dependency and its installed Chromium runtime:

```bash
node scripts/business-notifications-draft/browser-check.mjs
```

An existing Chromium binary can be selected with `ALPHA_DRAFT_CHROMIUM_PATH`. The browser script only opens the local preview, blocks external requests, and writes synthetic screenshots/results beneath `test-results/business-notifications-draft/`. It does not run Next.js or a Railway build.

For DOM-only control and language checks, the existing `jsdom` development dependency is sufficient:

```bash
node scripts/business-notifications-draft/dom-check.mjs
```

`ALPHA_DRAFT_JSDOM_PATH` may select an isolated QA installation. DOM checks exercise the inline script and controls without loading network resources; they do not prove browser layout. See [AUDIT.md](./AUDIT.md) for what was actually executed in this session.

## Implemented behavior

The offline notification engine models new offers, counteroffers, accepted offers, confirmed payments, required actions, disputes, completion and cancellation. Ordinary chat, marketing, login and unrelated email events are excluded.

Each event is checked for its synthetic participant, Trade Room, current revision, lifecycle state, age, consent generation, changed recipient identity, and read/archive state. These checks are repeated before simulation. Event IDs cannot be repurposed; different IDs for the same trade/revision/event/recipient/channel are deduplicated. Memory retention is bounded. An ambiguous timeout is terminal and does not receive an automatic retry. Explicit simulated temporary failures have a maximum of three attempts with backoff.

The preview supports Arabic, English and Hebrew. These are **local preview translations**, not Meta-approved templates. It shows simulated, blocked, suppressed, failed and unknown outcomes separately. No outcome is labelled actually delivered.

### OTP rehearsal

- Cryptographically generated six-digit codes, per-instance secret, per-challenge salt, HMAC-SHA256 storage and constant-time comparison.
- Five-minute expiry, 60-second resend cooldown and single use.
- New challenge invalidates the old challenge and code.
- Five incorrect attempts cause a 15-minute lockout; resend does not reset the attempt budget.
- Five issues per hour, enforced by account and recipient.
- Audit entries omit codes, recipient identifiers, challenge IDs and secret material.
- `demoCode` is returned only by this isolated local service for rehearsal. Never expose it in a production route.
- Every result includes `simulation: true`, `provider: "offline_mock"`, `delivered: false`, and `realPhoneVerified: false`.

This is not a configured SMS supplier. Real non-Twilio SMS delivery still needs a provider that accepts the actual business use, supports the required destinations, provides credentials and an approved test recipient, and has known pricing. Email verification does not verify ownership of a telephone number.

## Current WhatsApp boundary

The official WhatsApp Business Messaging Policy prohibits buying, selling, promoting or otherwise facilitating exchange of real or virtual currency. Alpha Traders' USDT trade notifications could facilitate such exchange; therefore this draft hard-blocks them with `currency_trade_policy_block`.

Generic wording or template approval is not evidence that the underlying trading use is permitted. No environment flag or invented approval reference can override this draft block. Changing it would require a separately reviewed implementation based on explicit official clarification applicable to the actual use case.

Meta documents test WhatsApp accounts and test numbers with relaxed limits and template testing without a payment method. An actual message to a test number remains an external send and has not been performed here.

The developer pricing page reflects changes effective 2026-10-01: utility messages are charged even within the customer-service window, and the free service-message tier is 1,000 per business phone number per month. This draft therefore makes **no claim of free unlimited production WhatsApp** or of the earlier unverified $0.0053 rate. Local rehearsal delivery cost is zero because no delivery exists.

Primary sources checked on 2026-12-01:

- [WhatsApp Business Messaging Policy](https://whatsappbusiness.com/policy/)
- [Meta WhatsApp Business Platform pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing)
- [Meta test resources](https://developers.facebook.com/documentation/business-messaging/whatsapp/about-the-platform)
- [Vercel Git deployment exclusions](https://vercel.com/docs/project-configuration/git-configuration)

## Review findings and limits

The existing application already contains a Meta Cloud API transport, durable WhatsApp outbox, consent checks, stale/read suppression and signature-checked webhooks. This rehearsal does not replace them.

Read-only review identified production-integration issues to resolve separately: there is no structural offline/zero-spend barrier in the existing delivery path, its notification defaults include chat events, and existing templates support Arabic/English only. The existing retry path can produce a duplicate after an ambiguous provider timeout or accepted-message/database-write gap. Local deduplication is not proof of exactly-once external delivery.

Independent review of the new draft found and closed four reproducible defects: consent withdrawn/regranted in one millisecond, unchanged-consent saves incorrectly suppressing a pending event, duplicate event aliases not retaining identity, and array-valued IDs passing regex coercion. Each has a regression test.

Passing rehearsal tests proves the tested draft behavior only. It does not certify the whole live platform, authenticate Meta/Workspace/SMS accounts, prove external delivery, or authorize deployment. A future live change remains subject to the owner's explicit approval.
