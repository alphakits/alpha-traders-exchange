# Initial offline draft audit — 2026-12-01

This report records the initial offline checkpoint at commit `064a677ea4b20b6bc7658793df9131d7532794a8`. Subsequent application changes and current launch readiness are documented in [APPLICATION_AUDIT.md](./APPLICATION_AUDIT.md). The source-boundary statements below describe that initial checkpoint.

## Result

**62 core tests passed, zero failed. 36 DOM scenario/language combinations passed, zero failed.** The offline draft is implemented and its tested behavior is reproducible. External provider delivery and real phone/browser layout remain unverified.

| Check | Observed result |
| --- | --- |
| Notification engine | 40 Node tests passed |
| OTP rehearsal | 22 Node tests passed |
| Inline preview controls | 12 scenarios × 3 locales = 36 DOM checks passed |
| DOM runtime errors | 0 |
| Outbound attempts during DOM checks | 0; network primitives replaced with rejecting stubs, external resource loader absent |
| Actual WhatsApp/SMS/email messages | 0 |
| Messaging provider charges from this work | 0; no provider transport or billing action |
| Accounts whose phone verification was changed | 0 |
| Production source/configuration writes | 0 |
| Browser layout and physical phone | Not verified |
| Actual Meta/SMS/Workspace delivery | Not verified |

## Reproducible checks

Executed with Node.js `v24.22.3`:

```bash
node --test scripts/business-notifications-draft/engine.test.mjs scripts/business-notifications-draft/otp.test.mjs
node scripts/business-notifications-draft/build-preview.mjs
node scripts/business-notifications-draft/dom-check.mjs
git diff --check
```

The DOM checker used an isolated installation of the repository's existing `jsdom` development dependency through `ALPHA_DRAFT_JSDOM_PATH`; package.json and the lockfile were not changed.

The 36 DOM checks exercise offer, counteroffer, duplicate, confirmed-read, withdrawn-consent, stale-revision, unauthorized-recipient, ambiguous-timeout, retry-exhaustion, WhatsApp-policy, excluded-chat and blocked-SMS scenarios in Arabic, English and Hebrew. These are control/script checks, not 36 real deliveries or phone tests.

## Independently reviewed defects closed

1. A consent withdrawal and regrant within one millisecond could revive a pending event. Rows now retain a consent generation that changes on actual transitions.
2. Saving an unchanged consent preference incorrectly invalidated a valid notification. An unchanged preference is now idempotent.
3. An event ID first seen as a duplicate could be reused for a different payload. Duplicate aliases now retain their fingerprints in a bounded registry.
4. Array-valued IDs passed regex coercion and bypassed event-ID conflict checks. IDs now require an actual string before validation.

Each issue has a regression test. The independent reviewer reran the original four reproductions and confirmed all four corrected outcomes.

The review also checked OTP replay, cross-account binding, expiry, attempt limits surviving resends, secret/audit separation, and the absence of real transport/account-store paths. It found no reproducible OTP defect in the reviewed implementation.

## Preserving the current platform

The baseline was read from the successful Railway production deployment on commit `e1b054f73ec10b634c101f360cbe5683df814ff0`, branch `release/alpha-owner-overview-20261201`.

The changed-file boundary is the new `scripts/business-notifications-draft/` directory plus the draft branch's Vercel Git exclusion in `vercel.json`. The remaining Vercel JSON content is semantically unchanged; line endings were normalized to LF so the whitespace check succeeds.

Compared with the baseline, there are no edits in `src/`, `apps/`, `packages/`, `supabase/`, package manifests, Railway configuration, Dockerfile, or existing GitHub workflows. There are no migrations, cron registrations, live routes or provider setup actions in this draft.

The new remote branch must first point at the guarded commit. No pull request is opened because that would trigger broader repository CI and could engage provider PR-preview integrations. This task does not merge or deploy.

## Concrete verification limitation

The local Playwright package had no installed Chromium executable; the system Chromium launcher referenced a missing binary. The official Playwright browser download was denied by the environment's network policy. A cloud-browser file preview was also rejected because that browser permits only HTTP/HTTPS, not local-file URLs. The blocked browser action was stopped, and no policy workaround was attempted.

Therefore responsive CSS is implemented but not visually certified. `browser-check.mjs` is provided for a permitted browser environment; it was not reported as passing. DOM checks ran locally without browser navigation and passed.

## External service limits

USDT trade WhatsApp events remain policy-blocked. The official policy's currency restriction is not resolved by neutral message wording or an approved template. Real SMS verification still needs an accepted non-Twilio supplier and an authorized external test; this package only rehearses the verification logic. The Workspace address is the draft identity, not proof of mailbox authentication or outbound delivery.

See the primary policy/pricing links and integration boundary in [README.md](./README.md). Live activation remains a separate owner-approved task.
