# Alpha Traders — direct Meta activation checklist

Status: 2026-12-01 — draft, not a production activation. Owner direction: no Twilio for this integration. Preserve the existing Israeli WhatsApp account; the Romanian number is not an eligibility workaround.

## Observed production state

Railway project alpha-traders-web, web service, production: last observed successful deployment bc5636db0938e3e5cafa7e3e43c8347dc83182c6 (domain proof). No Meta WhatsApp configuration variables were listed on either web or scheduler. The web service lists ALPHA_EXCHANGE_PHONE_VERIFICATION_PROVIDER, ALPHA_EXCHANGE_TWILIO_OTP_SEND_ENABLED and ALPHA_EXCHANGE_TWILIO_SEND_ENABLED, but the OAuth connection redacts their values. No Twilio credentials were listed. This is not a verified reading of those switches' values. No recent approval email was found in the connected mailbox search; actual Meta account status is unknown.

## Owner-side prerequisites

1. Sign in to the existing Alpha Traders Meta business portfolio at https://business.facebook.com/settings/. Inspect Security Center / Business Verification. Use the existing domain proof if Meta offers that method; complete the actual verification in Meta. Do not create a duplicate portfolio.
2. Open https://business.facebook.com/wa/manage/ and inspect the existing business phone number status, restrictions, and connected account. Do not delete, deregister, migrate, or replace the existing Business app number. If necessary, request the supported coexistence onboarding path from Meta; availability is account-specific.
3. Submit the accurate use-case inquiry in META_REVIEW_DRAFT.md through the existing account support channel or https://developers.facebook.com/support/. An account-specific policy decision is required before considering any USDT-trade WhatsApp messages; generic copy and template approval alone do not establish eligibility. Ask separately about genuine account security/authentication and unrelated support.
4. Only for a permitted scope, register the official Cloud API integration, confirm actual message templates, recipient consent, applicable pricing, and an authorized test recipient. Store access credentials in the secure Railway settings, never in this document, GitHub or chat.

## Release contract

Use the existing Meta Cloud API transport rather than adding a second transport. Set the WhatsApp provider to meta. The six provider configuration keys already consumed by whatsapp-platform.ts are META_WHATSAPP_WABA_ID, META_WHATSAPP_PHONE_NUMBER_ID, META_WHATSAPP_ACCESS_TOKEN, META_WHATSAPP_GRAPH_VERSION, META_WHATSAPP_APP_SECRET and META_WHATSAPP_WEBHOOK_VERIFY_TOKEN. Use the API version actually supported by the app. Do not substitute invented credentials or store them in source.

For the eventual configuration-only cutover, explicitly verify ALPHA_EXCHANGE_TWILIO_SEND_ENABLED=false and ALPHA_EXCHANGE_TWILIO_OTP_SEND_ENABLED=false before any release, and do not select Twilio in the phone-verification or WhatsApp provider. These switches were not modified by this task.

Keep ALPHA_EXCHANGE_WHATSAPP_SEND_ENABLED and ALPHA_EXCHANGE_WHATSAPP_CONSENT_UI_ENABLED disabled while eligibility is unresolved. The draft's source-level restriction for all eight currency-trade event/template pairs remains in place. No activation by changing wording, approval flags, phone number, or provider. ALPHA_EXCHANGE_WHATSAPP_AUTH_SEND_ENABLED must also remain disabled until a separately permitted authentication scope is established. The existing marketplace phone verification selector intentionally disables the WhatsApp channel; enabling genuine Meta OTP would need a separate reviewed implementation and tests, not just changing environment settings.

Use the existing owner-authenticated readiness route /api/alpha-exchange/admin/whatsapp/readiness for configuration diagnosis after review. Readiness is not a policy approval, real message delivery, or verified phone ownership. Require fresh regression tests and an authorized end-to-end staging test of any permitted scope, including webhook signature checks, explicit opt-in, revocation, ambiguous outcomes and no Twilio fallback. Preserve current domain verification and all unrelated platform releases. Do not deploy the isolated branch without its release gates.

The existing browser/Home Screen notification route remains the preferred channel for USDT request and Trade Room updates. No external message, provider account change, paid subscription, number change, or live release is performed by this checklist.

Official references: https://whatsappbusiness.com/policy/ ; https://developers.facebook.com/documentation/business-messaging/whatsapp/overview ; https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users/ ; https://developers.facebook.com/documentation/business-messaging/whatsapp/support

## 2026-12-02 — owner recording and production recheck

Owner-provided screen recording shows an active Alpha Traders WhatsApp Business profile on the existing Israeli number (ending 4600), existing chats/groups, linked business profile, and a Facebook Business notification stating that the WhatsApp account was connected to Instagram and added to the Alpha Traders business portfolio. It also shows account confirmation-code messages. This is evidence of app/portfolio linkage and receipt of account-verification messages, not proof of Cloud API registration, a verified business, approved templates, or an Alpha Traders-generated notification. No verification codes, contact data, images, or tokens are retained here.

Railway production service web was rechecked: deployment c9956921-832a-4c8d-888e-bfe807780152 remains SUCCESS, pinned to bc5636db0938e3e5cafa7e3e43c8347dc83182c6; no staged changes and no Meta WhatsApp configuration variable names were present. The isolated notification branch and deployed domain-proof branch have diverged (10 draft commits ahead, 1 behind); reconcile and test a release candidate rather than switching the production source directly.

Official policy (updated 2026-09-23, rechecked 2026-12-02) still restricts facilitating real or virtual currency exchange, and no currency-exchange exception was identified in section 5. Retain the source-level trade-event block. The existing Israeli number must not be deleted, migrated, disconnected, or replaced. Obtain account-specific clarification from Meta and determine separately whether legitimate account-security/authentication messages are eligible; only then consider supported coexistence onboarding and a permitted end-to-end test. Existing browser/Home Screen trade alerts remain the alternative. No Meta console access, new provider message, configuration change or production release was performed in this check.
