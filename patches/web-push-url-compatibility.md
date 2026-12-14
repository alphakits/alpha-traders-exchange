# web-push 3.6.7 URL compatibility backport

Node 24 deprecates the legacy `url.parse()` API. The bundled web-push 3.6.7 dependency invokes it when preparing VAPID authorization and an HTTPS destination. This repository applies the exact URL-only change from [upstream commit 810773f275557c2f2176488d6033ed66f9328cec](https://github.com/web-push-libs/web-push/commit/810773f275557c2f2176488d6033ed66f9328cec), merged in [web-push PR 948](https://github.com/web-push-libs/web-push/pull/948).

The backport removes the unused legacy URL import, uses `new URL()` at both call sites, and forms the outgoing request path from `pathname + search`. The patched `src/web-push-lib.js` is byte-identical to that upstream commit. It preserves the package's existing signing, encryption, request headers, timeout and transport behavior. Application endpoint allowlists, recipient checks, authentication, and delivery retry rules are unchanged.

The existing installation patcher requires web-push version 3.6.7 and the reviewed source checksum before applying the four replacements. Every installed copy is checked before any file is written. Unknown versions, source drift, missing copies and modified patched files fail closed. Repeated application is idempotent. Production's existing post-prune integrity check verifies the patched hash.

This is a Node compatibility fix, not an additional dependency advisory exemption or a warning filter. [Node's DEP0169 documentation](https://nodejs.org/download/release/v24.22.3/docs/api/deprecations.html#DEP0169) recommends the WHATWG URL API. [Upstream issue 943](https://github.com/web-push-libs/web-push/issues/943) records the same warning.

Upstream web-push 4.0.0 includes the fix but also migrates to ESM named exports and updates transitive dependencies. Retire this backport when that upgrade has been reviewed and the current application's imports, signing and delivery contracts have been verified against it.

## License and attribution

web-push is Copyright 2015 Marco Castelluccio and distributed under the Mozilla Public License 2.0. Its original notice is preserved in `patches/licenses/web-push-LICENSE` and in the installed package. The manifest preserves the upstream commit, license, original checksum and patched checksum; the URL change is attributed to the upstream contribution above.
