# Workout logging

## Purpose

Plan a workout, execute it set by set or enter sets directly, and save it to training history.

## Entry Points

- `/` → Workout (`#workoutSection`) embeds [`workout.html`](../../workout.html). [`js/app.js`](../../js/app.js) handles the parent side of saving and loading.
- References: [Workout skill](../../.github/skills/workout-tab/SKILL.md), [workout logger](../../.github/features/workout-logger.md), [iframe bridge](../../.github/features/iframe-bridge.md).

## Expected Behavior

- Pick exercises, enter sets with equipment-appropriate fields, and link adjacent cards into supersets. Previous sets are available as hints or history.
- The board restores in-progress work on reload. Submit sends entered sets to the parent; after a successful save, they appear in History with order and superset grouping.

## Edge Cases & Constraints

- Bodyweight sets do not require added weight. A standalone visit to `/workout.html` is a demo, not a way to save account data.
- Saving requires an authenticated account. Saved templates are retired; History Load is still available.

## Verification Recipe

1. Run `npm test -- tests/saved-template-retirement.test.mjs` for draft restoration and history reuse.
2. Sign in at `/`, add one weighted and one bodyweight exercise, link them, enter sets, and reload. Confirm the draft and links return.
3. Submit the sets and open History. Confirm the date, order, and superset match, and that the board acknowledges the save.
