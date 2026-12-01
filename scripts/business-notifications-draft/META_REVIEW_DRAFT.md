# Alpha Traders — WhatsApp eligibility review draft

Prepared: 2026-12-01 · **Draft, unsent; no account or messaging changes authorized by this document.**

This packet prepares a specific question for Meta about Alpha Traders' proposed WhatsApp Business notifications. It is not evidence that Meta has approved or rejected this business or these messages. The application's currency-trade restriction is our draft implementation's conservative policy interpretation, not a reported account-specific enforcement decision.

## Business and requested scope

| Item | Information for review |
| --- | --- |
| Public brand | Alpha Traders |
| Website | https://www.alphatraders.co.il |
| Business contact | alphatraders@alphatraders.co.il |
| Actual platform activity | A peer-to-peer platform where members post and respond to USDT buy/sell offers and follow their transactions in a Trade Room. |
| Requested WhatsApp use | Important notices to an opted-in participant about that participant's own request, offer or Trade Room. |
| Initial languages | English and Arabic; existing source text is shown below. |
| Separate SMS use | Account phone verification through a non-Twilio supplier; this packet does not request or establish SMS approval. |
| Current implementation status | Isolated draft; currency-trade WhatsApp sends are blocked in source code. No provider credentials or live sending settings were changed. |

The legal entity name, licensing position, supported recipient countries, existing Meta verification and WhatsApp account status have not been independently established by this packet. Do not equate the brand with a registered legal entity or represent a registration document as a licence for every activity.

## Private information to complete inside the official account

The owner reports that business proofs are available. An authorized business administrator should confirm the following against the actual Meta portfolio. Keep documents, identifiers and account screenshots out of this public repository.

| Required information | Current evidence status |
| --- | --- |
| Exact registered legal name, registration country and address | Owner documents required; not filled by inference |
| Registration and any applicable activity-specific authorization | Supply current, genuine documents through the official private process when requested |
| Authority to represent the business | Confirm the signed-in administrator's access |
| Ownership of the website/domain and business email | Confirm using Meta's offered verification method; an email address alone is not outbound mail authentication |
| Meta business portfolio and WhatsApp/Messaging account identifiers | Read from the correct existing account; not recorded here |
| Existing Business app number, ownership and current provider | Confirm privately; do not register, migrate or disconnect it during review |
| Current verification, restrictions and support cases | Inspect the account; do not presume a restriction or create a duplicate appeal |
| Intended recipient countries and expected monthly volume | Owner/account data required before eligibility and pricing decisions |

## Proposed support inquiry

**Subject: Eligibility clarification — Alpha Traders USDT platform participant notifications**

Hello Meta WhatsApp Business Support,

We are preparing an integration for Alpha Traders, https://www.alphatraders.co.il, with business contact alphatraders@alphatraders.co.il. We can provide our legal business identity and supporting documents through your secure review process.

Our platform supports peer-to-peer USDT buy/sell offers and a Trade Room for the participating members. We want to assess whether the WhatsApp Business Platform can be used for limited notifications to an opted-in participant about their own offer, request or transaction. The exact proposed triggers and current message examples are listed below. Links would lead to the relevant authenticated Alpha Traders page, where the member can see the actual USDT transaction and any actions available to them.

The initial scope excludes marketing, public listing broadcasts and ordinary chat-message notifications. We would not ask for payment credentials, identity documents, wallet secrets or trading instructions inside the WhatsApp notification. This describes the proposed payload and does not change the underlying USDT use case.

We understand that the Business Messaging Policy restricts facilitating currency exchange. We also see Meta's published examples of financial-service account, payment and security notifications. We are asking for clarification on our actual activity, rather than assuming that a verified business identity, generic wording or an approved template settles eligibility.

Please confirm:

1. Are any of the participant notifications below permitted for this business and use case? Please assess the event, underlying USDT activity and linked destination together, including notices that prompt a participant to act on an offer or trade.
2. If any are permitted, what precise scope, countries, message categories, templates and review requirements apply? Please identify the applicable policy basis and any conditions in the written response.
3. If trade-related notifications are not permitted, may the same accurately described business use WhatsApp solely for genuine account authentication, account-security alerts or user-initiated support unrelated to progressing a trade? Please assess these separately; we will not relabel trade events as security or support messages.
4. If an eligible scope exists, is this existing WhatsApp Business app account eligible for official coexistence with Cloud API, and which supported onboarding path applies to it? We need to preserve the owner's current Business app operation and understand any feature/device changes before authorizing onboarding.

No live integration, message send, number migration or new paid subscription is being requested through this inquiry. Please direct us to the correct eligibility review process if this support channel cannot make that determination.

Thank you,

Alpha Traders

## Message examples and destinations for review

These are existing local source preview texts, not independently retrieved Meta template bodies or evidence of template approval. The listed review scope is a proposed limited rollout; it is not an activated WhatsApp event filter. Every example concerns the underlying USDT business described above. No generic text should be presented to Meta without that context.

The current WhatsApp send payload references a template name and language without a per-trade URL component. The application's canonical in-app destination is `/trade-room/<requestId>`. The destinations below describe the intended experience for review, not a verified working WhatsApp link. Read the actual stored template bodies and buttons from the account and separately implement/test any permitted per-trade navigation before activation.

| Event to assess | Existing source event/template | Message body | Intended destination and recipient scope |
| --- | --- | --- | --- |
| New request or price offer | `new_request` / `alpha_new_request` | You have a new request. Open Alpha Traders to review it. | The request's seller; the corresponding Trade Room |
| Request accepted by seller | `request_accepted` / `alpha_request_accepted` | Your request was accepted. Open Alpha Traders to continue. | The request's buyer; the accepted Trade Room, which may lead to further trade actions |
| Request declined by seller | `request_declined` / `alpha_request_declined` | Your request was declined. Open Alpha Traders for details. | The request's buyer; the corresponding declined request in the Trade Room |
| Counteroffer or payment/status change | `trade_update` / `alpha_trade_update` | Your request or Trade Room has a new status update. Open Alpha Traders. | The affected participant's Trade Room; see the exact action/recipient mapping below |
| Completed request | `trade_completed` / `alpha_request_completed` | Your request is complete. Open Alpha Traders for details. | Both participants' own notices; buyer to the Trade Room, seller to the commission-payment page if a commission exists, otherwise the Trade Room |
| Cancelled request | `trade_cancelled` / `alpha_request_cancelled` | Your request was cancelled. Open Alpha Traders for details. | Both participants' own notices; the corresponding cancelled Trade Room |

For `trade_update`, a seller's proposed or withdrawn terms notify the buyer; the buyer's response notifies the seller. A buyer marking payment sent notifies the seller, and a participant confirming receipt notifies the counterparty. Starting USDT release notifies the buyer. Marking USDT sent produces a buyer status notice and a seller ready-to-complete notice. These are transaction-progress events, even though the preview text is generic.

The existing seller completion exception uses `/usdt-exchange?commission=pay&commissionId=<commissionId>#commission-payment`. That destination can prompt payment of a commission associated with the USDT trade and must be disclosed in the same eligibility review. It is not currently a personalized WhatsApp URL component.

Arabic source preview for `alpha_new_request`: **لديك طلب جديد. افتح Alpha Traders لمراجعته.** Counteroffers currently reuse `trade_update`; there is no dedicated counteroffer template. All final language variants and destinations must be included in the applicable template review after use-case eligibility is established.

The existing `trade_room_message` and `trade_room_reminder` templates are outside this proposed initial scope. A time-sensitive reminder, dispute notice or new event would need a precise trigger and a separate scope decision before being added. Account authentication, security and support examples in question 3 are requests for eligibility clarification; this packet does not claim that those new workflows are implemented or approved.

## Technical facts and remaining implementation evidence

The existing application contains a Meta Cloud API transport, a durable WhatsApp outbox, recipient/consent checks, stale/read suppression and signature-checked inbound webhooks. The draft additionally blocks all eight currency-trade event/template pairs at its transport boundaries. Environment flags and operator-supplied approval references cannot override that source-level restriction.

The requested design limits notifications to the relevant participant, avoids sensitive trade detail in the notification payload, and requires consent and opt-out handling. A future permitted design still needs real, account-specific verification of consent collection and revocation, templates, recipient destinations, links, webhook delivery state and duplicate handling. This packet does not assert that every intended control has passed an end-to-end WhatsApp test.

The offline rehearsal's stricter synthetic event checks are not proof that the live WhatsApp transport has identical behavior. The application's existing provider acceptance/receipt-write gap and ambiguous retries must be reviewed before any permitted WhatsApp activation. Do not claim exactly-once delivery.

For the implemented application changes and the 498 passing regression tests, see [APPLICATION_AUDIT.md](./APPLICATION_AUDIT.md) and [VALIDATION.json](./VALIDATION.json). Those tests use mocked providers and do not establish Meta eligibility, actual delivery or account verification.

## Official route and account preservation

Start with a read-only inspection of the existing business portfolio and WhatsApp account. Meta documents developer support; enterprise/partner Direct Support availability depends on the account. An end-client of a solution provider should use that provider's support route. A new eligibility question is not an appeal. Use an account's review/appeal action only if an actual eligible violation is visible. See the [support documentation](https://developers.facebook.com/documentation/business-messaging/whatsapp/support) and [policy enforcement process](https://developers.facebook.com/documentation/business-messaging/whatsapp/policy-enforcement).

Meta's official coexistence flow can connect an eligible existing Business app account to Cloud API while retaining one-to-one app messaging. The documented integration uses Solution Partner/Tech Provider Embedded Signup. It changes some app features and unlinks companion devices during onboarding, so completing it is a separate operational change. App messages remain free; API messages follow API pricing. No free unlimited automation or account eligibility is established here. See [coexistence documentation](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users/).

Do not submit a ticket, upload proofs, accept paid terms, create a new provider account or change the current number as part of this draft. Prepare the account-specific submission for owner review first.

## Decision record to complete after an official answer

Record the decision privately with the date, responding organization, applicable business/account, exact permitted or rejected scope, countries, conditions and supporting case reference. A template's category or approval status alone does not answer the business-use-case question.

If an explicit applicable answer supports a permitted scope, separately review the source restriction and implementation, then perform authorized staging/device tests and price confirmation. The owner must approve a concrete production release after those results. If the requested trade scope remains restricted or the answer is unclear, keep its transport block and use the website's existing browser/Home Screen notification route for trade updates.

## Primary sources checked on 2026-12-01

- [WhatsApp Business Messaging Policy](https://whatsappbusiness.com/policy/), last updated September 23, 2026. Section 4 covers currency exchange; the restriction is not automatically removed by business licences or registrations.
- [Meta financial-services examples](https://whatsappbusiness.com/blog/securing-financial-transactions/), March 17, 2026. This supports asking about separate financial account/security use cases; it does not establish a USDT trade-notification exception.
- [Business verification](https://developers.facebook.com/documentation/development/release/business-verification). Verification establishes business identity; the business administrator must complete the applicable process.
- [WhatsApp support](https://developers.facebook.com/documentation/business-messaging/whatsapp/support).
- [Policy enforcement and review](https://developers.facebook.com/documentation/business-messaging/whatsapp/policy-enforcement).
- [Existing Business app account onboarding/coexistence](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users/).
- [WhatsApp Business Platform pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing). Confirm current destination/category pricing before any budget approval.

This public packet intentionally contains no business certificates, private correspondence, phone numbers, account identifiers, credentials or customer data.
