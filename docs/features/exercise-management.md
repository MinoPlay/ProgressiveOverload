# Exercise management

## Purpose

Maintain the exercises available for workout logging and find them by equipment or muscle group.

## Entry Points

- `/` → Manage (`#exercisesSection`); [`js/exercises.js`](../../js/exercises.js), [`js/exercise-options.js`](../../js/exercise-options.js).
- Reference: [exercise management](../../.github/features/exercise-management.md).

## Expected Behavior

- Equipment and muscle chips narrow the catalog. Create or edit an exercise by supplying its name, equipment, and muscle; equipment determines whether weight is required.
- Unused exercises can be removed after confirmation. Saved changes appear in the workout picker.

## Edge Cases & Constraints

- Writes require sign-in. Exercises with logged workouts cannot be deleted; [Ascend](ascend-library.md) also has session layout and goal protections.

## Verification Recipe

1. Run `npm test -- tests/storage-exercise-writes.test.mjs`.
2. In Manage, create a test exercise, filter to its equipment and muscle, rename it, and confirm the workout picker shows the new name. Try deleting an exercise with existing sets and verify it remains; then remove the unused test exercise.
