# Alpha Traders mobile

Expo/React Native client for iOS and Android. The existing Next.js application
remains the only business-logic backend.

## Private-beta capabilities

- Arabic/English onboarding, server-paginated marketplace with compact
  network/currency/payment/online filters and trusted seller sorting, seller
  profiles, and account access.
- Native account activity and reputation cards, level progress, everyday
  profile editing, and explicit privacy controls. The profile endpoint exposes
  a mobile allowlist and excludes private contact numbers, seller commission
  history, billing details, and persistence identifiers.
- Full native Academy navigation with published-only tracks and lessons,
  bilingual/RTL course content, quizzes, bookmarks, account-scoped progress,
  personal on-device notes, and offline access to previously loaded material.
- Native registration, sign-in, remembered or session-only login, password
  recovery, onboarding, profile/privacy settings, support, account deletion,
  privacy policy, and terms screens.
- Device-bound opaque access/refresh sessions stored with SecureStore.
- Optional Face ID or secure-fingerprint privacy lock that masks authenticated
  content immediately in the app switcher and pauses live query work while
  locked. It protects local presentation only and never replaces server auth.
- Native screen-reader headings and form labels, 44–52 point touch targets,
  readable minimum text sizes, scalable/wrapping financial layouts, and device
  reduced-motion support for navigation transitions.
- Buyer purchase requests with USD/USDT pricing and calculations.
- Network-specific receiving-wallet validation for TRC20, ERC20, BEP20, and
  Solana uses the same portable checksum/format rules as the server.
- Visible USDT release deadlines with warning/overdue states, backed by the
  canonical server timer rather than a client-authored deadline.
- Native notification center with unread badges, localized account updates,
  allowlisted Trade Room deep links, and bounded incremental history loading.
- Participant-only Trade Room lifecycle and bilingual in-room chat for buyers
  and sellers, with direct contact details blocked by the server. Eligible
  buyers can open disputes, buyers can leave verified post-trade reviews, and
  sellers can publish one response without exposing private record identifiers.
- Protected bank-detail reveal after seller acceptance.
- Payment and USDT evidence uploads through the system photo picker. Images
  are resized and re-encoded before upload so embedded photo metadata is not
  retained, then sent as bounded multipart files without base64 duplication in
  the app's JavaScript memory.
- Approved-seller workspace with private listing history, native listing
  creation/edit/removal, idempotent pause/resume controls,
  Available/Away/Vacation switching, payout-bank management, and exact-record
  commission settlement.
- Native owner/administrator review dashboard for pending seller applications
  and marketplace listings, using the same canonical approval records as the
  website.

## Local start

```bash
npm install
npm run mobile:start
```

Validate both native bundles from the repository root before requesting an EAS
build:

```bash
npm run mobile:verify
```

Public-store submission is a separate owner-controlled gate. Use the iOS or
Android command only after the matching signed build, real-device matrix,
review access, store metadata, and legal/policy declarations are complete:

```bash
npm run mobile:store-readiness:submission:ios
npm run mobile:store-readiness:submission:android
```

The platform handoffs live in
`docs/mobile/app-store-connect-submission-pack.md` and
`docs/mobile/google-play-submission-pack.md`.

Set `EXPO_PUBLIC_API_URL` only when testing against a local or preview backend.
Release builds default to `https://www.alphatraders.co.il` and reject cleartext
HTTP origins.

## Security boundary

- Native access and refresh tokens are stored only with Expo SecureStore.
- Reinstall detection clears any iOS Keychain values left by an older install.
- Browser cookies are never read or written by the native API.
- Biometric re-entry protects a separate opaque per-account sentinel; session
  tokens retain their independent rotation, revocation, and expiry lifecycle.
- Refresh calls are serialized and rotate both tokens.
- Slower requests reuse credentials already rotated by another request and
  cannot revive or clear a signed-out or replacement account session.
- Authenticated query caches are isolated by account and purged whenever the
  signed-in identity changes on a shared device.
- Profile edits derive identity from the validated device session, reject
  unknown or role-bearing fields, and safely synchronize the current session
  without allowing an older account response to replace a newer sign-in.
- Academy response caches and learning progress use account-scoped device keys;
  authorization or version failures never fall back to locally cached content.
- Academy media handoffs accept absolute HTTPS URLs only. Draft content and
  storage-provider identifiers are not exposed by the catalog API.
- Foreground recovery immediately revalidates live queries after the app
  returns from the background.
- Mutations may only retry when they are idempotent.
- User IDs, roles, and locale headers never grant authorization.
- Native trade APIs require both a valid device session and canonical trade
  participation, including for owner or administrator accounts.
- Authenticated marketplace, seller-profile, and direct-listing views disable
  self-trade actions consistently and purge their personalized cache on account
  changes.
- Remote marketplace, seller, profile, and Academy images are accepted only as
  absolute credential-free HTTPS URLs; invalid media falls back to initials or
  text without blocking the screen.
- Trade-local bank details and form drafts reset whenever the account or trade
  route changes, and late responses cannot write sensitive state into the next
  Trade Room.
