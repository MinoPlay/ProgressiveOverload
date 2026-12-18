# Ascend achievements and progression

## Purpose

Track earned XP, levels, achievements, and titles, and review projected progression before accepting updated rules.

## Entry Points

- `/ascend/index.html` → Achievements (`#achievements-view`) and progression header; [`ascend/js/achievements.js`](../../ascend/js/achievements.js), [`ascend/js/header-progression.js`](../../ascend/js/header-progression.js).
- Supabase `progressive_overload` RPCs: `ascend_preview_progression`, `ascend_accept_progression_rules`, and `ascend_equip_title` (see [`js/supabase-api.js`](../../js/supabase-api.js)).

## Expected Behavior

- The header uses confirmed XP for level, rank, and progress toward the next level. Earned and projected rewards are distinct in Achievements.
- Review progression-rule changes before accepting. Eligible titles can be equipped or cleared.

## Edge Cases & Constraints

- Accepting rules uses the reviewed fingerprint. Loading, failed, or stale requests do not turn projections into earned rewards.
- Authenticated access is required and progression belongs to the account.

## Verification Recipe

1. Run `npm test -- tests/ascend-achievements.test.mjs tests/ascend-header-progression.test.mjs tests/ascend-progression.test.mjs`.
2. With the local database setup, run `psql 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' -v ON_ERROR_STOP=1 -f supabase/tests/ascend_progression.sql -f supabase/tests/ascend_progression_v2.sql -f supabase/tests/ascend_progression_v2_edges.sql`.
3. Using a test account with earned and projected rewards, compare the header and Achievements, then equip and clear an eligible title.
