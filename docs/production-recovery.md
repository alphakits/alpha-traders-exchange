# Production recovery

Use the existing approved release environment, a private incident record and a
second reviewer for financial decisions. Keep credentials, database output,
provider logs, account identifiers, invoices and customer information out of
GitHub. This procedure does not authorize a payment, a deployment or a data change.

## Establish scope before restarting anything

1. Match the last successful hosting deployment and image to its exact Git
   revision and branch. Check the custom domain, certificate, service logs,
   restart history, worker leases, database and Auth availability, connection
   limits, storage and project restrictions. Check environment **names** and
   secret bindings with the owner, never print their values. Record timestamps
   in UTC. An HTTP error alone cannot distinguish billing from network, pool,
   configuration or database failures.
   Website Health and error logs use the Railway commit when supplied. An
   unknown revision needs an independent image-to-commit check. A prior
   snapshot or passing configuration checks are not proof of live delivery.
2. Compare multiple fresh and reused connections to `/api/health` (HTTP 200,
   `status: "ok"` and `checks.database: "ok"`), the public listings JSON
   contract and the public pages. Inspect the monitor's **report**, including
   coverage gaps and active incidents, not just the job conclusion. Record
   last known good, first bad, last bad and first independently confirmed
   recovery. Do not infer continuity across gaps. A working home page or
   `/health/live` does not establish that account or financial operations work.
   Inspect the individual market pairs, not just the HTTP status. Missing
   crypto prices are unavailable, not zero-valued trades. Fixed references
   are not live data. A valid USD/ILS benchmark can still be used when a
   separate crypto feed fails. `/api/alpha-exchange/market-rate` returns a
   non-cacheable 503 with `rate: null` if that benchmark is unusable. Do not
   use the historical market snapshot in its place.
3. Do not restart a warm instance until a replacement can start. The warm
   liveness latch survives loss of a dependency. Confirmed failures route safe
   HTML navigations to the screened, non-cacheable service notice. The browser
   retries only a credentialless health read. Neither that notice nor a healthy
   probe is a financial write freeze or clearance. Keep affected processing
   on hold using the approved operational controls; if no such controls are
   available, escalate rather than changing user roles, credentials or data.
4. During account recovery, distinguish an actual quota response (429) from
   an unavailable login, registration, verification or reset limiter (503).
   Both deny the operation. Do not bypass a limiter, retry a submission
   automatically or assume an unconfirmed verification link was rejected.
   After recovery, check account status before requesting another email.

## Preserve the recovery point

Verify the existing backup or point-in-time recovery window covers the incident
and retain a current protected recovery point before any potentially destructive
work. Record the snapshot identity, UTC cutoff, retention deadline, encryption
and restore permissions privately. Check separately what the backup covers for
Auth, storage objects, uploaded evidence and external providers. Do not assume
that database metadata backs up object bytes.

Restore only to an approved, isolated destination with jobs, outbound delivery
and payment processing disabled. Compare schema, migration receipts, constraints,
counts and deterministic content fingerprints at the **same** cutoff, including
accounts, balances, listings, trade messages, receipts, commission reservations,
claims and audit history. Validate referenced object versions separately.
`scripts/check-postgres-restoration.mjs` is for disposable CI fixtures only:
it simulates corruption and must never target a real backup or customer database.
Do not overwrite production with an old snapshot or replace transactions that
arrived after the cutoff.

The Academy dashboard's Backup action exports the current lesson list only.
It is not a database or media backup. A failed content read is not an empty
library; retry the read after service recovers. Keep unsaved edits open. If a
change is unconfirmed, check the saved revision, history and any stored objects
in a separate view before acting again. Import validates files before uploading,
but storage and lesson changes are not one transaction: a service interruption
can leave part of a batch committed. Never upload the entire folder again
without comparing individual items.
The editor's publication status is separate from the packaged student catalog
in `src/lib/content.ts`. Verify the approved lesson list and access rules on web
and mobile independently. Do not copy historical editor records into student
content or expose uploaded objects as a recovery shortcut.

## Owner reconciliation

Run `docs/sql/exchange-recovery-review.sql` in a **fresh**, authorized read-only
PostgreSQL session, preferably on the verified consistent copy. Confirm role
visibility independently, including row policies. Do not elevate privileges or
disable RLS. The script starts and rolls back its own transaction. Use a verified
TLS connection through the owner's approved private tooling. Example for an
already configured `psql` session, using synthetic UTC times only:

```sql
\set ON_ERROR_STOP on
SET alpha_review.last_good_utc = '2026-01-03T00:00:00Z';
SET alpha_review.recovered_utc = '2026-01-05T00:00:00Z';
\i docs/sql/exchange-recovery-review.sql
```

Use the last good sample, **not** the first failure, and the first verified
recovery. The end of that interval is a label, not a cutoff: the review includes
later activity through the snapshot, earlier open requests, unresolved checkout
and approval intents, missing links, suspect receipts, pending trust, disputes,
overdue fees and orphaned locks. Flags are candidates, not proof of loss or
duplicate settlement. A shared listing has one pointer even with several active
trades. One verified batch can cover multiple invoices. Legacy receipts, owner
corrections, superseded or retired checkouts and manual fees require historical
context. `latest_activity` is not a complete event timeline.

Keep the entire result private. `review_ref` is the SHA-256 hex digest of
`entity:id` in UTF-8, for matching records inside the same authorized environment.
For checkout and batch entries use their journal intent IDs. A `journal` entry
with a missing intent ID uses the audit row ID. An `orphan_event` uses the
missing request ID.
Treat missing references, limited visibility, timeouts and incomplete checks as
unverified, never as an empty successful review.

Compare each candidate with the private timeline, current owner view, prior
recovery point, audit trail, inventory and an independent provider record of
network, destination, asset, finality and exact amount. Verify issued amounts,
fee rule version and existing tolerance once per settlement group. An upload,
an API timeout, an admin note or an empty result is not payment proof. Do not
automatically resend, credit, release, cancel, complete or edit uncertain items.
Recheck events since the snapshot before resuming. Require documented owner
sign-off and the normal audited workflow for any subsequent action.

## Release, rollback and monitoring

- Review every required CI job and approval against the actual release head.
  Verify all five version, name and statement digests against
  `scripts/production-fee-operator/expected.json` (the embedded statements, not
  the enclosing source files). Separately verify the three later carry-ledger
  receipts and installed schema checks in `scripts/production-fee-operator/installed-checks.sql`.
  Do **not** run the pre-deploy operator as a diagnostic:
  absent receipts can trigger writes. Stop on absent, partial or conflicting
  history until the backup, restore, migration and rollback plan are approved.
- If release setup fails, check the pinned static path and HTTP status. Only
  408, 429, 502, 503 and 504 can retry twice within the original deadline.
  Longer than five seconds or nonnumeric `Retry-After` stops retries. Do not
  bypass size or digest checks or automatically retry large media downloads.
- Promote only through the approved hosting workflow. Preserve authentication,
  screening, rate limits, TLS, retention and financial locks. Verify cold startup,
  warm dependency recovery, public probes and approved synthetic account, email,
  listing, read-only trade history and worker freshness checks. No live transfers.
  Confirm a single job owner, delivery deduplication and no outstanding unknown
  commits before resuming affected processing.
- Measure the strict trade latency gate on isolated data both without devices
  and with active synthetic registrations and a simulated transport. Keep the
  same workload, concurrency and action timings. Check that scheduled pushes
  yield to a queued database burst without holding a connection, resume on
  drain or after at most two seconds of yielding, and recheck eligibility.
  Verify one delivery per eligible revision and device, including sweep
  recovery after worker restarts, and reconcile receipts even for inactive
  devices. A device-free result alone cannot establish enrolled performance.
- On regression stop promotion, retain evidence and route back to the last
  known-good **compatible** image and configuration through the host's approved
  rollback. Verify pre-deploy behavior again first. Do not reverse database
  migrations, restore over new writes or replay the queue. Repeat the readiness
  and reconciliation checks before declaring recovery.
- Verify the scheduled monitor on the repository default branch separately from
  the serving branch. Updating this probe does not change that schedule. Use
  `--previous` only for a verified immediate predecessor. On a missing artifact,
  a separately reviewed scheduler can supply `--incident-baseline` instead with
  `--max-observation-gap-seconds 900`. Only a complete, recent report from a
  verified earlier run can deduplicate matching component failures. Keep a
  prominent unknown-coverage warning; do not infer cadence or recovery from
  that comparison. Without trustworthy history, confirmed failures alert even
  if they might be repeats. Check the actual incidents, not workflow color.
  Configure an independent missed-heartbeat alert and verify notification
  delivery privately.
- With the billing owner, set native utilization and forecast notifications
  below each approved cap, with escalation before the limit. Verify contacts,
  invoices, credits, project count, idle replicas, compute, storage, egress,
  log retention and job frequency. Check asset transfer quotas before rebuilding
  media. Avoid duplicate workers, paid upgrades, hard cutoffs that would interrupt
  active trades, or changes to backup retention without explicit approval.
