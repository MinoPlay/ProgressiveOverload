# Training data storage

## Purpose

Persist exercises and logged sets across app visits and make them available to both apps for the same account.

## Entry Points

- [`js/storage.js`](../../js/storage.js), [`js/supabase-api.js`](../../js/supabase-api.js), [`js/supabase-records.js`](../../js/supabase-records.js).
- Supabase REST resources `/rest/v1/exercises`, `/rest/v1/workouts`, `/rest/v1/ascend_sessions`, `/rest/v1/ascend_xp_events` in the `progressive_overload` schema. Used RPCs are called through `/rest/v1/rpc/<name>`, including `initialize_user_data`; see the [Train](ascend-training.md), [Journal](ascend-journal.md), and [Achievements](ascend-achievements-and-progression.md) pages for feature RPCs.
- Reference: [storage and sync](../../.github/features/storage-github-sync.md); schema and access policies live in [`supabase/migrations/`](../../supabase/migrations/).

## Expected Behavior

- Signed-in users can read their catalog and workouts and save updates. Workout records represent sets, including reps, optional weight, date, and order or superset metadata where present.
- Date-range reads and history summaries feed the user-facing workout and analytics views. The GitHub migration and backup paths are operator tools, not normal browser storage.

## Edge Cases & Constraints

- The authenticated account and row-level access policies restrict data to its owner. A browser caller does not gain access by supplying another user ID.
- Keep retired template records and their backup mappings intact; do not treat them as runtime inputs or delete them on startup.

## Verification Recipe

1. Run `npm test -- tests/storage-init.test.mjs tests/storage-exercise-writes.test.mjs tests/supabase-records.test.mjs`.
2. For the SQL recipes in this map, use a **disposable local** Supabase stack with Docker and the Supabase CLI. From the repo root, start it with `supabase start` and confirm migrations have been applied and the database URL matches local port `54322` in [`supabase/config.toml`](../../supabase/config.toml). Use `psql` with `ON_ERROR_STOP=1` as shown in the feature recipes. Never point those commands at a hosted database.
3. Using test accounts, log a set in one app and confirm the same account can see it in the other. Sign in as a different test account and verify the data is not visible.
