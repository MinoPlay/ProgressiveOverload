# Data backups

## Purpose

Export a designated Supabase user's data to a GitHub backup branch in deterministic JSON.

## Entry Points

- `npm run migration:backup` or `npm run backup:supabase-to-github`; [`scripts/export-supabase-to-github.mjs`](../../scripts/export-supabase-to-github.mjs).
- [Back up Supabase data to GitHub](../../.github/workflows/backup-supabase-to-github.yml) runs at 02:47 UTC daily or on manual dispatch. Reference: [legacy backend files](../../.github/features/backend-files.md).

## Expected Behavior

- Export validates one user's exercises and workouts, including Ascend records, and serializes the snapshot to the configured backup repository and branch (`supabase-backup` by default).
- The workflow publishes a report artifact when a report is produced; the backup branch is not a live input to either app.

## Edge Cases & Constraints

- Requires an authorized Supabase service role, legacy user ID, and GitHub credentials for the backup destination. Protect the backup as account data.
- An empty catalog is rejected. Removing every workout month needs an explicit destructive-change override. A backup run writes outside the app; do not use a production destination for a check.

## Verification Recipe

1. Run `npm test -- test/migration.test.mjs` for deterministic serialization, reconciliation safety and preservation of Ascend records.
2. For authorized integration verification only, use a disposable target repository and a test user's data. Run `npm run migration:backup` with those settings and inspect the report and snapshot; a second export of unchanged data should make no file changes.
