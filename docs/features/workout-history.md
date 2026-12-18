# Workout history

## Purpose

Review workouts by week and day, correct past sets or their grouping, and reuse a previous day's layout.

## Entry Points

- `/` → History (`#historySection`); [`js/history.js`](../../js/history.js).
- Reference: [workout history](../../.github/features/workout-history.md).

## Expected Behavior

- Open a day to see exercises and their sets. Edits and deletions change stored sets; ordering and superset links can be changed from day details.
- Load sends that day's ordered exercises and superset links to Workout rather than creating a saved template.

## Edge Cases & Constraints

- Empty days have no sets to edit or load. Edits apply to the signed-in user's history.
- A Bodyweight set displays reps without a weight value. Saved-template actions are absent.

## Verification Recipe

1. Run `npm test -- tests/saved-template-retirement.test.mjs` for history reuse.
2. Using test data, open a day with a superset and a single exercise, edit a set, and reload to confirm it persisted. Use Load and confirm the board retains the day's order and superset grouping.
