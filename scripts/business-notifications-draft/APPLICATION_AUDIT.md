# Alpha Traders notification application audit

Date: 2026-12-01 · Status: **Draft — not approved for live activation**

This report covers the actual application changes on `draft/alpha-business-notifications-20261201`. The earlier [offline audit](./AUDIT.md) covers the separate synthetic rehearsal. Passing either audit is not proof of real handset delivery or a guarantee that the entire platform has no defects.

## Release boundary

The initial draft was based on `e1b054f73ec10b634c101f360cbe5683df814ff0`. While this work continued, another release moved production to `release/alpha-engine-audit-20261201`, commit `e37e61cede4d7d4b1fb1e383dd82b78f4d60f5cb`. That release was merged into the isolated draft before application changes and testing. Railway later reported deployment `2987a24c-19de-4739-8f54-460368361426` successful, with no staged production changes.

This task did not deploy, merge into a release branch, edit live variables, run a migration, send a message, authenticate a new provider, or create a paid account. The existing draft-branch Vercel deployment exclusion remains in place. No PR was opened. Existing release changes were retained.

Company identity remains **Alpha Traders** and **alphatraders@alphatraders.co.il**. The mailbox address is a verified project identity, not proof of Google Workspace outbound authentication. Existing email delivery was not modified.

## Application changes

### Important browser alerts

The profile notification preferences now offer **Focus on trades and requests**. It sets the existing trade-update category on and chat, new-listing broadcasts and optional feedback categories off. The member reviews the choices and clicks Save Preferences. The form only sends changed keys and requires a matching canonical response before reporting success.

It does not enable browser permission or a push subscription. It does not change email or admin alert preferences. Existing users retain their choices until they select and save the preset. The settings apply to website browser/Home Screen alerts, not the separate native Expo channel.

### Correct action badges

Canonical trade snapshots now include an optional `termsProposalPending` boolean. Pending counteroffers and accepted-trade corrections correctly require the buyer's response and classify the seller as waiting. Historical snapshots are refreshed from the canonical trade on inbox loading, without a migration.

The mobile projection now uses the shared action classifier. Archived notifications and ordinary Trade Room chat cannot regain an action badge through a second stage-only calculation. Chat text containing “action required” does not turn a conversation notice into a lifecycle action.

### Read and deletion suppression

Browser delivery now honors both the SQL read flag and the JSON `isRead`, `state=read`, `state=archived` and `deletedAt` markers. The same predicate runs when selecting candidates and immediately before sending. Session, recipient, revision, subscription and VAPID checks remain in place.

### WhatsApp restriction enforced in code

All eight existing Alpha Exchange trade event/template pairs are restricted by a source-controlled map. Readiness reports `blocked_by_policy`. The platform wrapper, Meta sender and direct Twilio helper return a terminal failure before any provider request. Environment switches, claimed approval references, alternate retry paths and an OTP-shaped argument cannot override the trade-template restriction.

The consent channel is unavailable while this restriction applies. The settings API and English/Arabic UI explain the actual policy reason rather than presenting it as missing configuration or pending template approval. Existing unrelated authentication helpers and inbound webhook processing are preserved; their preservation does not establish business eligibility.

The official WhatsApp policy prohibits facilitating real or virtual currency exchange. Applying that restriction to Alpha Traders' USDT offer/payment/trade notifications is the basis for this block. Generic text or a template approval does not establish an exception. [Official policy](https://whatsappbusiness.com/policy/).

This is the draft's technical restriction and policy interpretation, not an observed Meta account suspension or account-specific eligibility decision. Meta also publishes financial-service account/security examples. The unsent [Meta eligibility review packet](./META_REVIEW_DRAFT.md) therefore asks about the actual USDT use case and any separately permitted account/security scope. Business documents support identity review; no use-case approval has been established by this work.

### Non-Twilio SMS OTP draft integration

The provider selector now supports a gated `vonage` path using the application's already-persisted six-digit challenge. All of these must be satisfied: explicit master enablement, explicit provider selection, explicit Vonage send enablement, valid credentials, separate sender/use-case evidence references and an Israeli mobile destination. No values were configured by this work.

The adapter sends one fixed bilingual Alpha Traders OTP, makes one request, refuses redirects, bounds response size/deadline and never falls back to Twilio or WhatsApp. A provider-accepted response means queued, not delivered or verified. Timeout, invalid response and network uncertainty are non-retryable for that attempt. Diagnostics omit the OTP, phone, credentials and provider error text. Existing storage, send limits, verification attempt checks and ten-minute expiry remain authoritative.

The proposed alphanumeric sender is `AlphaTrader`, because the full unspaced name has 12 characters and exceeds the documented 11-character sender limit. The complete **Alpha Traders** brand appears in the message. Sender approval/presentation has not been verified.

Local review references are operator attestations, not proof of provider approval; readiness explicitly retains `providerApprovalVerified: false`. Israeli destination scope is not a business-policy exemption. US/Canada cryptocurrency restrictions prevent treating this as a global route. Exact Israeli eligibility, sender requirements and prices require confirmation before activation. [SMS API](https://developer.vonage.com/en/api/sms), [Israel restrictions](https://api.support.vonage.com/hc/en-us/articles/204017803-Israel-SMS-Features-and-Restrictions), [US restrictions](https://api.support.vonage.com/hc/en-us/articles/204017023-United-States-SMS-Features-and-Restrictions), [Canada restrictions](https://api.support.vonage.com/hc/en-us/articles/204024183-Canada-SMS-Features-and-Restrictions).

### Recovery after an unconfirmed SMS send

The account-verification gate previously left first-time code entry disabled after a lost send response, even if an SMS later arrived. It now offers **Reload saved verification** after an attempted send fails or times out. The same-site full reload uses the existing authenticated server-side challenge recovery, preserving the locale and safe return destination. It does not send another SMS or assert that delivery/verification succeeded. Expiry, cooldown and account binding remain canonical. The account-settings phone flow already allows a code received after an unconfirmed response.

## Verification

**498 application tests passed in 27 files, with no failures or skipped tests. Full-project TypeScript checking passed. ESLint passed for all 31 changed JavaScript/TypeScript files with zero errors and zero warnings.**

Final result and source digest are recorded in [VALIDATION.json](./VALIDATION.json). Reproduce the fixed application suite from an isolated checkout:

```bash
npm ci
node scripts/business-notifications-draft/verify-application.mjs
node node_modules/typescript/bin/tsc --noEmit --incremental false --pretty false
git -c core.whitespace=cr-at-eol diff --check
```

The audit runner refuses hosted deployments and inherited provider/database credentials. Provider calls in its selected tests are mocked. PostgreSQL behavior is exercised with local PGlite or the repository's in-memory fixtures; no production database is contacted. Full-project TypeScript checking includes the application and its configured test surface. ESLint covers the changed files; the entire platform's lint/build/browser pipeline was not claimed as executed.

The original rehearsal remains isolated: 62 Node tests and 36 DOM scenario/language combinations passed, with zero outbound attempts in the DOM checks. DOM checks do not certify visual layout. The application regression suite and full type check are separate evidence from those rehearsal results.

## Known delivery limits

- Browser push remains bounded at-least-once delivery. A provider can accept an alert before the server persists its receipt; recovery can retry up to three attempts after the two-minute lease delay. A visible notification tag reduces duplicate alerts but is not an exactly-once guarantee.
- Send-time checks validate notification, account, session and subscription. They do not reconstruct the current trade/proposal. A delayed older unread row can produce a generic Trade update after the proposal changes. Canonical inbox loading repairs the action state; the push is a prompt to open current details.
- Offline clients holding older snapshots may show the old action classification until their next canonical refresh.
- The existing WhatsApp utility payload selects a template and language but does not pass a per-trade URL. Local preview text is not proof of the remote template's body or buttons. Any permitted WhatsApp scope needs account-template inspection and separately tested navigation, including the seller completion/commission destination described in the review packet.
- Notification permission, OS restrictions, expired subscriptions, offline phones and carrier failures affect external delivery. Actual delivery and opening the correct trade on a physical phone remain unverified here.
- A browser runtime was unavailable locally. Its download was denied by the environment, and a cloud file-preview attempt was rejected. No workaround was used. No screenshots, browser layout pass or end-to-end phone pass is claimed.

## Live decision

**Do not enable WhatsApp currency-trade alerts. Do not enable SMS or merge/deploy this branch as part of this audit.**

| Area | Current status | Remaining evidence |
| --- | --- | --- |
| Application logic and regression tests | Draft implementation tested | Review final diff and validation result |
| Browser alerts | Preferred route without an added SMS/WhatsApp message charge | Isolated staging/browser test, approved recipient device, consent, real delivery, correct trade link, logout/read/revocation checks |
| WhatsApp trade alerts | Blocked by this draft's policy guard; no account-specific Meta decision observed | Submit the exact use case for official eligibility clarification after owner review; any permitted scope needs a separately reviewed design and real delivery tests |
| SMS OTP | Gated draft; no real messages | Provider business/sender approval, actual price, explicit budget approval, credentials and an authorized delivery/verification test |
| Workspace email | Project identity confirmed | Sender authentication/delivery test only if email work is separately required |
| Release | Not approved | Owner approval after concrete staging evidence and a current-release comparison |

No messaging-provider charges were incurred by this work. Browser push uses the existing hosting and push infrastructure. Production SMS is not established as free: Vonage charges per SMS part, including parts of a long message. [Official charging explanation](https://api.support.vonage.com/hc/en-us/articles/217491638-How-will-I-be-charged-for-concatenated-SMS).

The rollout should keep SMS disabled unless its separate gates are satisfied. Existing Twilio code is retained for compatibility; the new Vonage path never calls it. Both legacy Twilio send switches must be off to establish an account-wide Twilio shutdown in a future separately approved configuration change.

## Follow-up transport hardening — 2026-12-01

The isolated draft restricts the direct Twilio WhatsApp transport to the canonical phone-verification template; arbitrary configured aliases and absent or malformed authentication codes fail closed before any request. The existing eight currency-trade templates remain explicitly blocked. The canonical authentication template name is shared between the Meta and Twilio paths without a runtime dependency cycle. Both providers' WhatsApp requests refuse HTTP redirects so sensitive request data is not automatically forwarded to another endpoint.

A Meta regression assertion for the redirect option was added. The additional Twilio regression-file update did not succeed and remains pending. The prior 498-test result and VALIDATION.json apply to the previously tested source, not these follow-up edits. Full suite, TypeScript, lint and device testing must be rerun before a release. No external send, number change, production deployment, or eligibility claim is made by this follow-up.
