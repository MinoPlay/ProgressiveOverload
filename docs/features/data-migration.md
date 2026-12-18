# Data migration

## Purpose

Reconcile legacy GitHub workout data into Supabase for a designated user and explicitly transfer ownership of future writes to Supabase.

## Entry Points

- `npm run migration:help`, `migration:setup`, `migration:forward`, `migration:dispatch`, `migration:cutover`; [`scripts/run-migration.mjs`](../../scripts/run-migration.mjs) and [`scripts/sync-github-to-supabase.mjs`](../../scripts/sync-github-to-supabase.mjs).
- [Sync GitHub data to Supabase](../../.github/workflows/sync-github-to-supabase.yml) runs at 02:17 UTC daily or on manual dispatch. The direct script is also exposed as `npm run sync:github-to-supabase`.

## Expected Behavior

- Setup configures the migration environment. Forward validates the snapshot and computes a reconciliation; the dry-run reports planned changes without applying them to app data.
- Cutover requires confirmation that legacy writes are paused and Supabase has been verified. Successful final reconciliation sets `SUPABASE_CUTOVER=true` and disables future forward workflow runs.

## Edge Cases & Constraints

- The source, target, owner UUID and credentials must be authorized. Invalid references and an empty source that would erase target data are rejected.
- Don't resume forward reconciliation after Supabase starts receiving new writes. Refer to the [migration runbook](../../README.md#cutover-and-backup) before running mutating commands.

## Verification Recipe

1. Run `npm test -- test/migration-runner.test.mjs test/migration.test.mjs` and `npm run migration:help`.
2. For an authorized non-production integration check only, use `npm run migration:forward -- --dry-run` with an isolated target and a known source snapshot. Confirm the plan reports the expected changes without applying them to app data. Do not dispatch or cut over production to verify the docs.
