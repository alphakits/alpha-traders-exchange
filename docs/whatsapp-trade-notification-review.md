# Trade Room WhatsApp review · 10 December 2026

Production and the tip of `release/trade-notifications-20261203` both point to `5b8dec0d36ecee50cf5ea0ff49142c600b002b29` (PR #506). The review branch is `codex/whatsapp-trade-notification-audit`. Railway reports successful web deployment `e9c9df0f-8c0a-4fc7-9d44-d478e64d74b6` and web and scheduler Online, each at 1/1. Neither production service has WhatsApp sender or policy variable names, counting sealed names. Generic Twilio feature switches on web do not identify a WhatsApp sender. Only names were inspected. The web handles the provider request and webhook. The scheduler invokes the authenticated web cron route.

## What was reproduced

On the release, a locally signed `delivered` callback completed with HTTP 204 inside a simulated provider call. The subsequent successful send response stored only `accepted` and `delivered_at` remained null. No production occurrence was established.

The optional follow-up migration and worker now record a non-reclaimable Meta dispatch before the POST and include its random token in Meta's `biz_opaque_callback_data`. The signed callback and the HTTP acknowledgement serialize by provider message ID. Early unassociated receipts are committed in a metadata-only inbox and reconciled when the ID becomes known. Correlated callbacks can recover even if the acknowledgement write fails. Duplicate and out-of-order receipts preserve the strongest delivery evidence. A database error returns a retryable webhook failure. The inbox stores message ID, status, timestamps and sanitized failure code. A seven-day cutoff is applied by active sweeps and during unmatched callback processing. [Meta status webhook reference](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/status)

A crash between marking dispatch and performing the POST, an uncertain transport failure, or a lost acknowledgement with no matching callback can leave a row in `awaiting_receipt`. The worker holds that row for investigation. This intentionally trades a possible missed alert for protection against a duplicate send. An explicit retryable provider rejection still follows the bounded outbox schedule. A successful HTTP response records only provider acceptance. Dashboard readiness remains `local_configuration_only` with `endToEndVerified: false`.

## Event and recipient audit

| Trigger | Existing WhatsApp event and recipient |
| --- | --- |
| New request or buyer price offer | `new_request` to the seller while awaiting the first response |
| Seller counteroffer or amount correction | `trade_update` to the buyer. Withdrawal also goes to the buyer. Buyer resolution goes to the seller, including acceptance of the seller's counteroffer. |
| Seller accepts or declines a request or buyer offer | `request_accepted` or `request_declined` to the buyer |
| Payment, evidence, dispute and other tagged progress | `trade_update` for the participant identified by the corresponding committed notification |
| Active Trade Room message or reminder | `trade_room_message` or `trade_room_reminder` for its participant recipient, subject to consent and room state |
| Completion or cancellation | `trade_completed` or `trade_cancelled` for the recipients of the committed lifecycle notifications |

The worker now suppresses superseded proposal revisions and validates role-specific recipients and canonical record identifiers before sending. Pending requests declined by admin listing closure now use the decline event. The release's eight fixed Arabic and English templates, other notification channels, consolidated wallet sharing and expanded chat UI are preserved.

Publication follows the trade commit. The worker reloads notification, request, recipient, verified phone and category-specific consent before sending. The outbox keys by notification, revision and recipient. The authenticated sweep revisits due leases and the 15-minute post-commit recovery window. The webhook checks the raw-body HMAC, WABA and phone-number scope. A recognized STOP revokes consent by phone fingerprint and deduplicates inbound message IDs. In-app participant links resolve the encoded request ID in the authorized Trade Room, with the chat anchor for message/poke. Local WhatsApp payloads carry a fixed template name and locale. An exact-room WhatsApp button or handset navigation was never verified.

## Local verification

On the initial review commit `3784dc84`, 869 tests passed across 40 targeted files with Node 24.22.3. They cover provider gates, the signed Meta route, consent and STOP replay, retry and recovery, actual Trade Room transitions, notification destinations, profile preferences, and existing email, push and in-app behavior. That run included seven focused receipt cases and exercised the optional migrations with PGlite. The original single-case regression was red on `5b8dec0d`: the local row ended at `accepted` and had no delivery timestamp.

A separate disposable PostgreSQL 19.0 run used two sessions and the actual reconciliation function. Both the receipt-first and acknowledgement-first cases forced the second session to wait on the per-message lock. Both finished with one dispatch attempt, one row at `delivered`, cleared lease, and an empty receipt inbox. TypeScript typechecking and focused ESLint passed. Thirty packaging/staging allowlist tests and 17 Railway container contract tests passed using the expected build fixtures. No full container build or live provider test was performed.

The follow-up reproduced recovery starvation and incorrect delivery reporting after an ambiguous POST. Recovery now verifies notification, recipient and request identity before applying the candidate limit. In the regression, 53 older conflicting or malformed notifications produced zero sends, all five valid reference forms progressed, and the next sweep selected no work after each valid send.

If the HTTP response is lost after a signed callback commits, the worker reads the receipt state by delivery ID. The sweep counts signed `sent`, `delivered` and `read` outcomes under `confirmed` and signed failures under `failed`. An unresolved attempt counts once under `awaitingReceipt`, logs as pending, and stays ineligible for automatic resend. The follow-up run passed 57 tests in seven affected suites.

## Phone ownership during an SMS outage

An already received, unexpired account-bound OTP can be resumed for the original number and channel. Source supports configured Twilio SMS or a separately approved and configured WhatsApp authentication OTP. It uses the selected channel without automatic fallback. With the current missing sender configuration, WhatsApp OTP is unavailable. The optional confirmed-email outage path can grant eligible marketplace access while leaving the phone unverified. It cannot grant WhatsApp consent. SMS service and handset receipt were not tested.

## WhatsApp eligibility and sender prerequisites

Checked 10 December 2026 against the published policy and onboarding guide.

**Eligibility blocks the Trade Room use case.** Section 4 covers using WhatsApp for Business to buy, sell, promote or otherwise facilitate exchange of “Real, virtual, or fake currency.” The proposed alerts help counterparties negotiate, accept and settle USDT-for-fiat trades. Section 5 lists limited exceptions for other regulated verticals. Opt-in, generic utility wording, business verification and provider template approval do not establish an exception for this workflow. Keep the trade send gate closed unless Meta explicitly confirms the actual scope in writing, with a reference that the operator can retain. [WhatsApp Business Messaging Policy](https://whatsappbusiness.com/policy/)

**Account evidence supplied by Mark's parent session.** At approximately 23:26 Bucharest on 10 December, the Business App messaging asset `1865849207509970` in portfolio `187579837255267` showed account status **Approved** and business verification **In progress**. Sender asset `682612841583511`, number ending 4600, was **Offline**. Its tooltip said WhatsApp servers could not reach it. WhatsApp Manager reported **Missing valid payment method** and explicitly blocked business-initiated messaging until billing is corrected. Asset `1007765412397050` is a separate test account. The current UI observation supersedes the 8 December report. No eligibility decision appeared in the connected mailbox search since 2 December. Template approvals, coexistence enrollment, and a delivery to a handset remain unverified. [WhatsApp Manager](https://business.facebook.com/latest/whatsapp_manager/phone_numbers/?asset_id=1865849207509970&business_id=187579837255267)

## If Meta confirms eligibility

1. Confirm the scope, markets and allowed events against Meta's response. With separate authorization, an account owner would need to restore sender reachability, resolve the missing valid payment method, and confirm the result of the in-progress business verification and any account-specific requirements in WhatsApp Manager.
2. Use an eligible Solution Partner or Tech Provider's Embedded Signup v4 coexistence flow, with session logging and the Business app onboarding feature. The business keeps its existing mobile account and number and confirms the connection in the official app (version 2.24.17 or newer). Skip phone number registration for this flow. Plan for companion clients to be unlinked and eligible clients re-linked. History sharing requires a separate business choice. Have the provider handle the coexistence webhook fields and any authorized synchronization. Confirm both `is_on_biz_app=true` and `platform_type=CLOUD_API` afterward. [Meta's onboarding guide](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users)
3. On the approved WABA, confirm the exact eight fixed templates and approved English (`en_US`) and Arabic (`ar`) variants applicable to the authorized scope. Set up the sender's app and scoped token, subscribe to the correct WABA's `messages` callbacks at `/api/meta/whatsapp/webhook`, and verify the GET challenge and signed POSTs. For the Meta path the web process needs the six `META_WHATSAPP_` settings ending in `WABA_ID`, `PHONE_NUMBER_ID`, `ACCESS_TOKEN`, `GRAPH_VERSION`, `APP_SECRET` and `WEBHOOK_VERIFY_TOKEN`.
4. Apply the reviewed optional migrations to the intended notification database, confirm the authenticated scheduler invokes `/api/cron/whatsapp-delivery`, and configure a stable, private phone fingerprint secret of at least 32 characters. The source supports `ALPHA_EXCHANGE_WHATSAPP_PHONE_FINGERPRINT_SECRET` or the app-secret fallback. The trade policy approval flag and reference, explicit consent UI and send flag are distinct controls. Recipient consent must be current and bound to the verified phone.
5. Under separate authorization, verify a controlled opt-in recipient, match the returned message ID to a signed delivery receipt and confirm handset receipt and STOP behavior before customer rollout. An HTTP send acknowledgement establishes provider acceptance only.

## Unsent clarification for Meta

**Subject — Eligibility of opted-in WhatsApp notifications for a USDT-for-fiat trade marketplace**

Alpha Traders operates a marketplace where buyers and sellers negotiate and settle USDT-for-fiat trades. We would like a written interpretation of section 4 of the WhatsApp Business Messaging Policy for our service in Israel. We propose sending opted-in participants alerts for an offer, counteroffer, acceptance or decline, payment and evidence updates, disputes, Trade Room messages and reminders, completion and cancellation. The alerts direct participants back to the Trade Room to review or act on the transaction. A fixed template may omit the amount and wallet details, but its purpose is to support the currency exchange.

Does your policy permit any of these events for this business and market? If so, please identify the permitted events, policy basis, applicable conditions and a case reference. If the trade notifications are prohibited, please confirm. Separately, does the account qualify for user-requested authentication codes solely to prove control of a phone number? We will keep the trade notifications disabled pending your determination.
