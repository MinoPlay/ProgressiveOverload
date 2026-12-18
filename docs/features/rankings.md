# Rankings

## Purpose

Find the exercises and supersets performed most often and open a ranked item's volume history.

## Entry Points

- `/` → Rankings (`#rankingsSection`); [`js/rankings.js`](../../js/rankings.js).
- Reference: [Rankings skill](../../.github/skills/rankings-tab/SKILL.md).

## Expected Behavior

- Counts distinct days, not sets. Supersets with the same exercises in different orders rank as one combination. Equal day counts share a placement; ties sort by name and the top three distinct counts receive trophies.
- Both modes support `1M`, `3M`, `6M`, `1Y`, and `All`. The muscle filter only applies to Exercises; returning to that mode restores its selection. Selecting a ranked row opens the volume chart.

## Edge Cases & Constraints

- Superset ranking needs saved group metadata and at least two recognized exercises. Unknown exercise references are skipped.
- Deselecting the current period returns to `All`. An empty result shows a message instead of ranking rows.

## Verification Recipe

1. Sign in with test data containing multiple sets on one day, the same superset in both orders, and entries tied on day count. Check that they count once per day and that tied rows share the same trophy.
2. Toggle modes and filters, deselect a period, open and close a row's chart, and reload to confirm the saved mode and filter selection.
