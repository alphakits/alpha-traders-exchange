# Trade Room WhatsApp review · 10 December 2026

Production and the tip of `release/trade-notifications-20261203` both point to `5b8dec0d36ecee50cf5ea0ff49142c600b002b29` (PR #506). The review branch is `codex/whatsapp-trade-notification-audit`. Railway reports successful web deployment `e9c9df0f-8c0a-4fc7-9d44-d478e64d74b6` and web and scheduler Online, each at 1/1. Neither production service has WhatsApp sender or policy variable names, counting sealed names. Generic Twilio feature switches on web do not identify a WhatsApp sender. Only names were inspected. The web handles the provider request and webhook. The scheduler invokes the authenticated web cron route.

## What was reproduced

On the release, a locally signed `delivered` callback completed with HTTP 204 inside a simulated provider call. The subsequent successful send response stored only `accepted` and `delivered_at` remained null. No production occurrence was established.

The optional follow-up migration and worker now record a non-reclaimable Meta dispatch before the POST and include its random token in Meta's `biz_opaque_callback_data`. The signed callback and the HTTP acknowledgement serialize by provider message ID. Early unassociated receipts are committed in a metadata-only inbox and reconciled when the ID becomes known. Correlated callbacks can recover even if the acknowledgement write fails. Duplicate and out-of-order receipts preserve the strongest delivery evidence. A database error returns a retryable webhook failure. The inbox stores message ID, status, timestamps and sanitized failure code. A seven-day cutoff is applied by active sweeps and during unmatched callback processing. [Meta status webhook reference](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/status)

A crash between marking dispatch and performing the POST, an uncertain transport failure, or a lost acknowledgement with no matching callback can leave a row in `awaiting_receipt`. The worker holds that row for investigation. This intentionally trades a possible missed alert for protection against a duplicate send. An explicit retryable provider rejection still follows the bounded outbox schedule. A successful HTTP response records only provider acceptance. Dashboard readiness remains `local_configuration_only` with `endToEndVerified: false`.

## Event and recipient audit

See the [message catalog](whatsapp-message-catalog.md) for all eight English and Arabic platform previews, the exact consent copy, opt-out commands, and the trigger and recipient for each message.

| Trigger | Existing WhatsApp event and recipient |
| --- | --- |
| New request or buyer price offer | `new_request` to the seller while awaiting the first response |
| Seller counteroffer or amount correction | `trade_update` to the buyer. Withdrawal also goes to the buyer. Buyer resolution goes to the seller, including acceptance of the seller's counteroffer. |
| Seller accepts or declines a request or buyer offer | `request_accepted` or `request_declined` to the buyer |
| Payment, evidence, dispute and other tagged progress | `trade_update` for the participant identified by the corresponding committed notification |
| Active Trade Room message or reminder | `trade_room_message` or `trade_room_reminder` for its participant recipient, subject to consent and room state |
| Completion or cancellation | `trade_completed` or `trade_cancelled` for the recipients of the committed lifecycle notifications |

The worker now suppresses superseded proposal revisions and validates role-specific recipients and canonical record identifiers before sending. Pending requests declined by admin listing closure now use the decline event. The release's eight fixed Arabic and English templates, other notification channels, consolidated wallet sharing and expanded chat UI are preserved.

Publication follows the trade commit. The worker reloads notification, request, recipient, verified phone and category-specific consent before sending. The outbox keys by notification, revision and recipient. The authenticated sweep revisits due leases and the 15-minute post-commit recovery window. The webhook checks the raw-body HMAC, WABA and phone-number scope. A recognized STOP revokes consent by phone fingerprint and deduplicates inbound message IDs. In-app participant links resolve the encoded request ID in the authorized Trade Room, with the chat anchor for message/poke. Default WhatsApp payloads carry a fixed template name and locale. The optional draft Meta button is documented in the message catalog. No actual WhatsApp button or handset navigation has been verified.

## Local verification

On the initial review commit `3784dc84`, 869 tests passed across 40 targeted files with Node 24.22.3. They cover provider gates, the signed Meta route, consent and STOP replay, retry and recovery, actual Trade Room transitions, notification destinations, profile preferences, and existing email, push and in-app behavior. That run included seven focused receipt cases and exercised the optional migrations with PGlite. The original single-case regression was red on `5b8dec0d`: the local row ended at `accepted` and had no delivery timestamp.

A separate disposable PostgreSQL 19.0 run used two sessions and the actual reconciliation function. Both the receipt-first and acknowledgement-first cases forced the second session to wait on the per-message lock. Both finished with one dispatch attempt, one row at `delivered`, cleared lease, and an empty receipt inbox. TypeScript typechecking and focused ESLint passed. Thirty packaging/staging allowlist tests and 17 Railway container contract tests passed using the expected build fixtures. The platform artifact and startup results are recorded below.

The follow-up reproduced recovery starvation and incorrect delivery reporting after an ambiguous POST. Recovery now verifies notification, recipient and request identity before applying the candidate limit. In the regression, 53 older conflicting or malformed notifications produced zero sends, all five valid reference forms progressed, and the next sweep selected no work after each valid send.

If the HTTP response is lost after a signed callback commits, the worker reads the receipt state by delivery ID. The sweep counts signed `sent`, `delivered` and `read` outcomes under `confirmed` and signed failures under `failed`. An unresolved attempt counts once under `awaitingReceipt`, logs as pending, and stays ineligible for automatic resend. The follow-up run passed 57 tests in seven affected suites.

## Platform build and startup verification

**Artifact source** `e3210a7d37be8b4a3f1f6fa3e7581f94891bca77`. GitHub Reliability Shield run `48654724389` passed all 18 jobs, including Release acceptance. The checkout was PR merge commit `77f570944812a9949c14bb33c506a800cf71d977` with zero file differences from the review head. Its 17-step release gate completed the production build (215/215 pages). Two isolated Chromium runs started Next successfully. CI retained test evidence, with no runnable platform image. [Release build](https://github.com/alphakits/alpha-traders-exchange/actions/runs/48654724389/job/149539794530) · [Release acceptance](https://github.com/alphakits/alpha-traders-exchange/actions/runs/48654724389/job/149560508554)

The isolated Codex build used the Railway recipe’s pinned Node 24.22.1 base, all 145 checksum-verified public assets, clean locked dependencies, synthetic public build inputs, the production Next build and the pruned runtime dependencies. The repository’s pre-build test groups and commission release checks passed. The first compiler invocation failed TLS verification while fetching Inter and IBM Plex Sans Arabic. A packaging-only retry with the Cloud trust bundle available to the compiler completed all 215 pages. No broad test group was repeated for that retry.

**Local packaging limits.** The unmodified Dockerfile stopped at asset download because the inner container lacked Cloud proxy trust. With trust supplied, the 32 GiB executor’s VFS driver copied the hydrated media and installed dependencies for each intermediate layer. The layer-by-layer attempt was stopped before the disk filled. Temporary Dockerfiles outside the repository grouped build commands and assembled the same eight runtime copy groups into one node-owned copy. BuildKit mounted the executor’s CA bundle as `/run/secrets/cloud_ca`, with `NODE_EXTRA_CA_CERTS` and `NODE_USE_ENV_PROXY=1` scoped to the network-dependent build commands. TLS verification remained enabled. This produced local image `sha256:6469f5ed3217212c10dbc290d17a104cb9725bf4cf631d274f17057e1886a812` (Next build ID `9ZAni2LTrjLqa8wXDpXzZ`). Verification covers the runnable local artifact. The original Railway image layer sequence and a Railway deployment were outside the completed checks.

The image started under its default `node scripts/container-server.cjs` command as UID 1000 in a network namespace with no external interface or published ports. The build-only CA mount and environment settings were absent, and a scan of 50,269 application and trust-store files found no copy of the session CA. The platform icon served over HTTP matched its source manifest, and the runtime user could write the Next cache. The initial smoke probe used an adjacent asset’s expected checksum. The corrected probe selected the icon by exact manifest path and passed on the same image.

| Baseline runtime probe | Observed result |
| --- | --- |
| Railway `GET` and `HEAD /health/live` | HTTP 200, JSON `{"status":"ok"}` for GET and an empty HEAD body |
| `GET /api/health` | HTTP 200 and database `ok`. The disposable PostgreSQL 19.0 fixture required verified TLS, used a read-only role and logged `select 1`. After shutdown it contained zero application schemas and zero public relations. |
| Meta webhook | Unconfigured GET challenge and unsigned POST each returned 403 |
| WhatsApp delivery cron | Missing bearer returned 401. A synthetic valid bearer returned 200, `enabled: false` and zero in every work and delivery counter. |
| Shutdown | SIGTERM exited 0 and both smoke containers were removed |

Only local fixture inputs were supplied. Railway’s separate predeploy command can write fee-schema migrations and was excluded from this startup check. The optional WhatsApp migrations were not applied during this smoke.

## Canonical owner chat follow-up

On `e3210a7d37be8b4a3f1f6fa3e7581f94891bca77`, a nonparticipant canonical owner’s chat message produced distinct notifications for the buyer and seller, but the seller’s notification lacked the WhatsApp event. The new assertion failed for the seller with `null` instead of `trade_room_message`. The omission also exists on production source `5b8dec0d`.

The follow-up adds the event tag to that existing seller notification. The test now verifies the two participant recipients, distinct persisted notification IDs and revision keys, correct classification, exclusion of the owner and the message body, and identical notifications on replay. The corrected source passed all 117 tests across four suites (74 trade chat, 14 WhatsApp delivery integration, 11 notification policy, 18 platform/template). Project TypeScript and ESLint on both changed TypeScript files passed. All eight template names and all 16 preview strings matched source. Follow-up checks used Node 24.22.3 and the exact `src` tree `72e75704b5b7e0798f19d8eed09d43822273f3f6`. The [draft PR verification report](https://github.com/alphakits/alpha-traders-exchange/pull/507) pins its commit. The container smoke above covers the preceding code revision. No provider or handset delivery was tested.

## Exact-room navigation follow-up

The preceding head `f775a5cfbedee7a8f4d37bccd258cf28c62a836f` passed all 18 CI jobs, including final release acceptance, before work on the buttons began. [Preceding release acceptance](https://github.com/alphakits/alpha-traders-exchange/actions/runs/48661826974/job/149581649347)

All eight templates retain their default buttonless behavior. An optional WABA-bound local record must match the sixteen exact approved Utility bodies and proposed localized buttons before the worker can add a button. The independent USDT eligibility gate still requires its own written reference. The [message catalog](whatsapp-message-catalog.md) includes both labels, both template URLs, the encoded chat example and destination by event. No account-side template was inspected or changed during this engineering check.

The worker confirms current recipient, phone, consent, request, configuration and button destination before committing dispatch intent. Three regressions first failed with the preceding worker. Under the proposed contract the revised worker sends the canonical request even for a legacy trade-ID lookup, ignores supplied links, distinguishes chat and Poke from scheduled reminders, and suppresses invalid local input or a gate closing during the final reread. The invalid-ID fixture rejects any intermediate database write to `awaiting_receipt` and observes zero provider POSTs. Transport tests exercise URL and opaque dispatch token preservation on retry. They also exercise ordinary buttonless sends, Twilio, the separate OTP and locally simulated admin readiness.

Admin closure of a listing with a pending counteroffer reproduces a declined request whose proposal remains in its history. The participant room now shows saved terms and a neutral decline headline. Terminal rooms omit proposal actions. An active face-to-face room retains its applicable partial-delivery controls. The regression exercises the actual closure, the rejected subsequent buyer action and the rendered English buyer and Arabic seller views. It changes no stored proposal or permission.

**Receipt outcome audit.** Independent review found that a signed receipt could settle during the POST, then a later HTTP acknowledgement would log and count the send as accepted even if the stored outcome was failed or delivered. Six focused checks reproduced the mismatch. The worker now reads the persisted claim after acknowledgement, ambiguous transport or an explicit rejection that lost its lease. Result, log and sweep totals follow the signed evidence. A dispatch with no conclusive response or callback still stays in `awaiting_receipt` without automatic resend. The reviewer checked the correction in worker blob `76e5ce8aaaf4922521fd67456de8666320e843ff`.

| Local verification | Evidence |
| --- | --- |
| URL contract, destination resolution, access, environment and notification rules | 99 passed in five suites, including 25 button cases. All eight source names and sixteen fixed EN/AR bodies matched the catalog and the preceding head. |
| Transport, Twilio and admin readiness | 34 passed in four suites using simulated provider responses. |
| Receipt, delivery integration and delivery cron | 21, 14 and 3 passed respectively. One concurrent attempt hit the existing ten-second PGlite startup hook timeout during the production build. The receipt suite passed independently with the same source and default timeout. |
| Store and rendered Trade Room | 710 passed in five suites, covering the store closure and stale proposal plus applicable face-to-face actions. |
| Static checks | Node 24.22.3 project TypeScript and ESLint (zero warnings on all 15 changed TypeScript/TSX files, including the normally excluded browser spec) passed. A missing test-env field and overly narrow fixture name in the first typecheck were corrected. Final source tree `37bb875fb6fdd6baa57ea0e1274e8c4a6280fe15`. |

The isolated production build completed 215/215 pages with Next 15.5.29, build ID `6POQXDgK9f1bkplib04SK`. The server started on loopback in 1.399 seconds using fixture accounts and data, local fonts and the repository network guard. Playwright 1.61.1 with Chromium 149.0.7827.55 passed all six participant-entry scenarios on the first attempt. English and Arabic buttons restored a real signed-out login, preserved conversation focus on signed-in re-entry, and reached the participant’s pending, declined, cancelled and completed rooms. A signed-out room API request returned 401. A signed-in unrelated account following the link saw no room and received 403 from the API. Existing guest/student mobile and desktop paths also passed.

The local browser artifact covers source tree `5e177be4193395b272123915290d36ade692b630` and browser tree `b7a342747ca60cec9f0138b54c5c1798284376f6`. It predates the final receipt-reporting correction. Final commit and current-head CI are recorded on the [draft PR](https://github.com/alphakits/alpha-traders-exchange/pull/507). The earlier Railway image smoke used the separate baseline identified above. Live provider acceptance, signed delivery, handset rendering, button navigation in WhatsApp and STOP on a real handset remain unverified.

## Phone ownership during an SMS outage

An already received, unexpired account-bound OTP can be resumed for the original number and channel. Source supports configured Twilio SMS or a separately approved and configured WhatsApp authentication OTP. It uses the selected channel without automatic fallback. With the current missing sender configuration, WhatsApp OTP is unavailable. The optional confirmed-email outage path can grant eligible marketplace access while leaving the phone unverified. It cannot grant WhatsApp consent. SMS service and handset receipt were not tested.

## WhatsApp eligibility and sender prerequisites

Checked 10 December 2026 against the published policy and onboarding guide.

**Eligibility blocks the Trade Room use case.** Section 4 covers using WhatsApp for Business to buy, sell, promote or otherwise facilitate exchange of “Real, virtual, or fake currency.” The proposed alerts help counterparties negotiate, accept and settle USDT-for-fiat trades. Section 5 lists limited exceptions for other regulated verticals. Opt-in, generic utility wording, business verification and provider template approval do not establish an exception for this workflow. Keep the trade send gate closed unless Meta explicitly confirms the actual scope in writing, with a reference that the operator can retain. [WhatsApp Business Messaging Policy](https://whatsappbusiness.com/policy/)

**Account evidence supplied by Mark's parent session.** At approximately 23:26 Bucharest on 10 December, the Business App messaging asset `1865849207509970` in portfolio `187579837255267` showed account status **Approved** and business verification **In progress**. Sender asset `682612841583511`, number ending 4600, was **Offline**. Its tooltip said WhatsApp servers could not reach it. WhatsApp Manager reported **Missing valid payment method** and explicitly blocked business-initiated messaging until billing is corrected. Asset `1007765412397050` is a separate test account. The current UI observation supersedes the 8 December report. No eligibility decision appeared in the connected mailbox search since 2 December. Template approvals, coexistence enrollment, and a delivery to a handset remain unverified. [WhatsApp Manager](https://business.facebook.com/latest/whatsapp_manager/phone_numbers/?asset_id=1865849207509970&business_id=187579837255267)

## Production database prerequisite

The parent’s read-only metadata audit identified Supabase project `pihtougaocftqvcfcdhj` as the production database using the Railway identity guard and the platform’s `SUPABASE_DB_URL` selection order. The `alpha_exchange` schema exists. All five WhatsApp tables were absent: `whatsapp_subscriptions`, `whatsapp_consent_events`, `whatsapp_deliveries`, `whatsapp_inbound_commands` and `whatsapp_meta_receipts`. Neither optional migration version appeared in migration history. Production consequently lacks the receipt inbox, the delivery status constraint permitting `awaiting_receipt`, and the unique `whatsapp_meta_dispatch_token` index.

## If Meta confirms eligibility

1. Confirm the scope, markets and allowed events against Meta's response. With separate authorization, an account owner would need to restore sender reachability, resolve the missing valid payment method, and confirm the result of the in-progress business verification and any account-specific requirements in WhatsApp Manager.
2. Use an eligible Solution Partner or Tech Provider's Embedded Signup v4 coexistence flow, with session logging and the Business app onboarding feature. The business keeps its existing mobile account and number and confirms the connection in the official app (version 2.24.17 or newer). Skip phone number registration for this flow. Plan for companion clients to be unlinked and eligible clients re-linked. History sharing requires a separate business choice. Have the provider handle the coexistence webhook fields and any authorized synchronization. Confirm both `is_on_biz_app=true` and `platform_type=CLOUD_API` afterward. [Meta's onboarding guide](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users)
3. On the approved WABA, confirm the exact eight fixed templates and approved English (`en_US`) and Arabic (`ar`) variants applicable to the authorized scope. For exact-room buttons, retain the WABA template evidence and verify all sixteen approved localized bodies, labels and URL components against the message catalog before configuring the optional contract. Set up the sender's app and scoped token, subscribe to the correct WABA's `messages` callbacks at `/api/meta/whatsapp/webhook`, and verify the GET challenge and signed POSTs. For the Meta path the web process needs the six `META_WHATSAPP_` settings ending in `WABA_ID`, `PHONE_NUMBER_ID`, `ACCESS_TOKEN`, `GRAPH_VERSION`, `APP_SECRET` and `WEBHOOK_VERIFY_TOKEN`.
4. After policy clearance, sender prerequisites and explicit rollout approval, apply [the base notification migration](../supabase/optional-migrations/20260912023000_alpha_exchange_whatsapp_notifications.sql) first and [the Meta dispatch migration](../supabase/optional-migrations/20261210233000_alpha_exchange_whatsapp_meta_dispatch.sql) second. Verify the tables, constraint and unique index before enabling delivery. Confirm the authenticated scheduler invokes `/api/cron/whatsapp-delivery`, and configure a stable, private phone fingerprint secret of at least 32 characters. The source supports `ALPHA_EXCHANGE_WHATSAPP_PHONE_FINGERPRINT_SECRET` or the app-secret fallback. The trade policy approval flag and reference, explicit consent UI and send flag are distinct controls. Recipient consent must be current and bound to the verified phone.
5. Under separate authorization, verify a controlled opt-in recipient, match the returned message ID to a signed delivery receipt and confirm handset receipt and STOP behavior before customer rollout. An HTTP send acknowledgement establishes provider acceptance only.

## Meta support inquiry and intake status

The parent session reports sending the approved USDT-for-fiat eligibility question to the signed-in Alpha Traders Meta Business Support chat. Meta AI said a human specialist must review it. With Mark’s authorization, the parent accepted the intake terms, submitted the exact question and the verified WhatsApp Manager URL through **WhatsApp Manager → Help → Contact support**, and selected portfolio `187579837255267` after the lookup could not match the Business App WABA. Intake ended at a Help Center link without a chat or email case option.

The parent also sent the authorized human-review follow-up in the existing Meta AI conversation. When asked for a case ID, Meta AI explicitly confirmed that handover was blocked and no support case had been created. Business Support Home showed no new WhatsApp case. Three prior Alpha Traders cases were marked completed, including closed verification case `3255049478019200`. Access to a human support channel remains the obstacle. There is no written eligibility ruling or usable eligibility case reference.

### Original engineering draft

The wording below is the source draft. The submission history above is from the parent session.

**Subject — Eligibility of opted-in WhatsApp notifications for a USDT-for-fiat trade marketplace**

Alpha Traders operates a marketplace where buyers and sellers negotiate and settle USDT-for-fiat trades. We would like a written interpretation of section 4 of the WhatsApp Business Messaging Policy for our service in Israel. We propose sending opted-in participants alerts for an offer, counteroffer, acceptance or decline, payment and evidence updates, disputes, Trade Room messages and reminders, completion and cancellation. The alerts direct participants back to the Trade Room to review or act on the transaction. A fixed template may omit the amount and wallet details, but its purpose is to support the currency exchange.

Does your policy permit any of these events for this business and market? If so, please identify the permitted events, policy basis, applicable conditions and a case reference. If the trade notifications are prohibited, please confirm. Separately, does the account qualify for user-requested authentication codes solely to prove control of a phone number? We will keep the trade notifications disabled pending your determination.
