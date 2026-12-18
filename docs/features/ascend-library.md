# Ascend exercise library

## Purpose

Find and maintain the shared exercise catalog from Ascend.

## Entry Points

- `/ascend/index.html` → Library (`#library-view`); [`ascend/js/library.js`](../../ascend/js/library.js), [`ascend/js/exercise-filter.js`](../../ascend/js/exercise-filter.js), [`js/exercise-options.js`](../../js/exercise-options.js).

## Expected Behavior

- Text, equipment, and muscle filters narrow results together. Create or edit an exercise using the same catalog rules as Progressive Overload.
- Unused exercises can be removed after confirmation. A failed removal stays visible and can be retried.

## Edge Cases & Constraints

- A reference from an unfinished layout or frozen goal protects an exercise from deletion and metric changes, without blocking renames. Exercises with logged workouts are also protected from deletion.

## Verification Recipe

1. Run `npm test -- tests/ascend-library.test.mjs tests/ascend-picker.test.mjs`.
2. With the local database setup, run `psql 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' -v ON_ERROR_STOP=1 -f supabase/tests/ascend_exercise_protection.sql`.
3. Create and filter to a test exercise, then use it in an unfinished Train session. In Library, check that renaming works but deletion or a metric change is blocked.
