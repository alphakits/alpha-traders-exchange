# WhatsApp Trade Room message catalog

Alpha Traders participants use the Trade Room to negotiate and settle USDT-for-fiat trades. The eight templates below are the application's fixed **Utility** previews for that workflow. Sending remains subject to Meta’s currency-exchange policy and the application’s approval gate. The catalog records local source text. Meta approval, the actual components in WhatsApp Manager, and handset rendering remain unverified. [Policy](https://whatsappbusiness.com/policy/) · [Integration review](whatsapp-trade-notification-review.md)

## Platform message previews

Each event uses the subscriber’s locale. Arabic selects `ar`. English and the fallback select `en_US`. The application sends the template name and language to Meta. All eight Trade Room payloads specify only the template name and language inside `template`. They supply no header, footer, button, body variable or dynamic room URL. The provider-side template components have yet to be verified. The transport can carry an opaque receipt identifier outside the template. Trade Room chat text, photos, locations, amounts, wallet addresses, payment credentials, evidence and counterparty details stay out of the WhatsApp alert. [Template definitions and payload builder](../src/lib/whatsapp-platform.ts)

| Event | Meta template name | English preview (`en_US`) | Arabic preview (`ar`) |
| --- | --- | --- | --- |
| `new_request` | `alpha_new_request` | You have a new request. Open Alpha Traders to review it. | لديك طلب جديد. افتح Alpha Traders لمراجعته. |
| `request_accepted` | `alpha_request_accepted` | Your request was accepted. Open Alpha Traders to continue. | تم قبول طلبك. افتح Alpha Traders للمتابعة. |
| `request_declined` | `alpha_request_declined` | Your request was declined. Open Alpha Traders for details. | تم رفض طلبك. افتح Alpha Traders للاطلاع على التفاصيل. |
| `trade_update` | `alpha_trade_update` | Your request or Trade Room has a new status update. Open Alpha Traders. | يوجد تحديث جديد على طلبك أو في غرفة المتابعة. افتح Alpha Traders. |
| `trade_room_message` | `alpha_trade_room_message` | A new message is waiting in your active Trade Room. Open Alpha Traders to read it. | توجد رسالة جديدة بانتظارك في غرفة المتابعة النشطة. افتح Alpha Traders لقراءتها. |
| `trade_room_reminder` | `alpha_trade_room_reminder` | A participant is waiting in your active Trade Room. Open Alpha Traders. | هناك مشارك بانتظارك في غرفة المتابعة النشطة. افتح Alpha Traders. |
| `trade_completed` | `alpha_request_completed` | Your request is complete. Open Alpha Traders for details. | اكتمل طلبك. افتح Alpha Traders للاطلاع على التفاصيل. |
| `trade_cancelled` | `alpha_request_cancelled` | Your request was cancelled. Open Alpha Traders for details. | تم إلغاء طلبك. افتح Alpha Traders للاطلاع على التفاصيل. |

## Triggers and recipients

“Both” means the canonical buyer and seller. Each participant must independently qualify for the selected WhatsApp category. Only `trade_room_message` uses **chat messages** consent. All seven other events, including reminders, use **trade updates** consent. The worker permits `trade_update` for an active trade or a pending request with a terms proposal. Chat and reminders require an active room with no closure or completion time.

| Event | Committed trigger | Eligible recipient |
| --- | --- | --- |
| `new_request` | Buyer submits a new trade request or price offer | Seller, while the request is pending and the seller has yet to respond or propose terms |
| `request_accepted` | Seller accepts the buyer’s request or price offer, including eligible Cardless ATM acceptance | Buyer, while the trade remains active |
| `request_declined` | Seller declines the request or price offer, or an admin closes a listing with a pending request | Buyer, once the request records the decline |
| `trade_update` | Seller proposes a counteroffer, amount correction or partial-delivery terms, or withdraws the proposal | Buyer |
| `trade_update` | Buyer accepts or declines proposed terms, including acceptance of the seller’s counteroffer or confirmation of partial-delivery terms | Seller. The worker checks the current proposal, outcome and recipient on retry. |
| `trade_update` | Buyer marks payment sent, prepares a Cardless ATM withdrawal, confirms cash handed over, or submits evidence that advances payment | Seller |
| `trade_update` | A participant confirms funds or cash for an eligible payment method | Other participant. Seller confirmation goes to buyer. Buyer confirmation goes to seller. |
| `trade_update` | Seller starts USDT release or marks USDT sent, including a release-evidence submission that advances the trade | Buyer. The explicit USDT-sent status transition also alerts the seller that completion is available. |
| `trade_update` | A participant updates eligible evidence without advancing the stage | Other participant |
| `trade_update` | The USDT release deadline expires, a trade dispute opens, or an admin resolves the dispute | Both. The separate admin monitoring notice carries no WhatsApp event. |
| `trade_room_message` | A buyer or seller posts a new user message in the active Trade Room | Other participant. An owner acting as the buyer or seller follows this same rule. |
| `trade_room_message` | The authorized canonical owner posts a new message as a nonparticipant in the active room | Both. Each gets a separate recipient-bound notification. |
| `trade_room_reminder` | Buyer or seller uses the Trade Room reminder action (“poke”) | Other participant in the active room |
| `trade_room_reminder` | A scheduled reminder becomes due for an active room | Buyer at acceptance or when the buyer needs to respond to terms. Seller at payment sent, funds received, USDT release pending or USDT sent. Pre-acceptance reminders fall outside the worker’s active-room rule. |
| `trade_completed` | Eligible trade completion, including admin-confirmed completion | Both, with a recorded completion time and status `completed`, `locked` or `review_open` |
| `trade_cancelled` | Participant cancellation, manual trade closure, admin or owner force-cancellation, or an admin listing action that cancels an active request | Both, once the request records cancellation |

Chat authorization uses stored participant IDs and the server’s canonical owner identity. The store rechecks authorization against the current trade before committing the message. Retrying the same client message ID and content reuses its committed identity. Reuse with different content is rejected. The WhatsApp worker checks each recipient’s membership, consent and verified phone again before dispatch. It deduplicates deliveries by notification, revision and recipient, and coalesces rapid chat alerts per participant and request within two minutes. An outsider receives no alert from the owner’s authority. [Event publication and chat authorization](../src/lib/alpha-exchange-store.ts) · [Proposal recipients](../src/lib/trade-proposal-notice.ts) · [Reminder recipients](../src/lib/trade-action-reminder-plan.ts) · [Delivery checks](../src/lib/whatsapp-notifications.ts)

**Links in Alpha Traders.** The participant’s in-app notification can open the authorized `/trade-room/{encoded request ID}` route. Chat and poke links include `#chat`. A seller’s completion notice can link to the commission view when applicable. The fixed WhatsApp previews invite the recipient to open Alpha Traders. The application supplies no per-trade link or clickable action to these templates. [Notification destinations](../src/lib/alpha-exchange-store.ts) · [Template payload](../src/lib/whatsapp-platform.ts)

## Consent and withdrawal

The Settings opt-in requires an authenticated account, explicit acceptance of version `2026-09-12.v1`, a current verified phone and at least one selected category. The subscription records its language, copy hash, phone fingerprint, categories and consent time. A send requires the matching current phone, version, localized copy and category, with an event at or after consent. A changed verified phone invalidates the previous consent. [Consent and delivery checks](../src/lib/whatsapp-notifications.ts)

Settings displays **Request and Trade Room updates** (تحديثات الطلب وغرفة التداول), **New message waiting alerts** (تنبيه بوجود رسالة جديدة), and **Turn off all WhatsApp notifications** (إيقاف جميع إشعارات WhatsApp). The API returns the versioned copy below. Web Settings has separate fallback wording if the API omits the text. Mobile displays the returned text. [Web Settings](../src/components/settings/account-settings-panel.tsx) · [Mobile Settings](../apps/mobile/app/settings.tsx)

**English consent**

> Yes, send me private WhatsApp notifications from Alpha Traders about my own requests and active Trade Rooms. Messages will not include amounts, payment details, wallet details, or chat content. I can turn this off at any time in Settings or reply STOP.

**Arabic consent**

> نعم، أرسلوا لي إشعارات خاصة عبر واتساب من Alpha Traders عن طلباتي وغرف التداول النشطة الخاصة بي. لن تتضمن الرسائل المبالغ أو تفاصيل الدفع أو المحافظ أو محتوى الدردشة. يمكنني إيقافها في أي وقت من الإعدادات أو بالرد بكلمة STOP.

**Web Settings fallback when the API omits consent text**

> By enabling, I agree to receive Alpha Traders alerts on my verified WhatsApp number. Messages do not include chat text or transaction details, and I can opt out in Settings or by replying STOP.

> عند التفعيل، أوافق على استلام تنبيهات Alpha Traders على رقم WhatsApp الموثّق. لا تتضمن الرسائل نص المحادثة أو تفاصيل المعاملة، ويمكنني إيقافها من الإعدادات أو بالرد STOP.

Subscribers can disable WhatsApp in Settings or reply with a recognized opt-out command. The Meta parser recognizes the full command in a text message, button response or interactive button reply after case, punctuation, whitespace and Arabic normalization. The Meta webhook verifies the signature, WABA and sender number. A matching inbound command revokes active subscriptions for that phone fingerprint with consent at or before the command time. A replayed command ID is deduplicated and an older STOP preserves a later explicit opt-in. Ordinary incoming messages are ignored by the Trade Room integration. The handler sends no STOP confirmation message. [Webhook](../src/app/api/meta/whatsapp/webhook/route.ts) · [Command parser](../src/lib/whatsapp-platform.ts) · [Revocation](../src/lib/whatsapp-notifications.ts)

| Language | Recognized opt-out text after normalization |
| --- | --- |
| English | `stop`, `stopall`, `unsubscribe`, `cancel`, `end`, `quit`, `opt out`, `stop messages` |
| Arabic | `توقف`, `ايقاف`, `قف`, `الغاء`, `الغاء الاشتراك`, `وقف الرسائل`, `لا اريد رسائل` |
| Hebrew | `הסר`, `הסרה`, `הפסק`, `הפסק הודעות`, `ביטול` |

## Phone ownership verification

`alpha_phone_verification` is a separate **Authentication** template for a user-requested six-digit ownership code, in `ar` or `en_US`. Its Meta payload includes the code as a body parameter and button parameter. It requires the authentication send flag, authentication template approval, recorded policy approval and configured sender. The provider controls the approved OTP wording and button label. The platform source supplies the parameters. Verification requires a successful challenge. Receiving a code or verifying the number does not enroll the user in trade alerts. [Authentication payload and gates](../src/lib/whatsapp-platform.ts) · [Verification-code route](../src/app/api/alpha-exchange/phone/verify-code/route.ts)
