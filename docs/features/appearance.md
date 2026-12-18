# Appearance

## Purpose

Choose a display theme for Progressive Overload and keep it across visits.

## Entry Points

- `/` → `#themeToggleBtn`; [`js/app.js`](../../js/app.js), [`css/styles.css`](../../css/styles.css), and the [`workout.html`](../../workout.html) iframe.
- Reference: [theme system](../../.github/features/theme-system.md).

## Expected Behavior

- The button cycles Light → Dark → Green → Light. The last choice is stored locally and restored on reload.
- The theme updates the app shell, Workout iframe, and chart colors.

## Edge Cases & Constraints

- The choice belongs to the browser and deployment's local storage, not the account. Ascend does not use this control.

## Verification Recipe

1. Open `/`, cycle all three modes, and check the shell and embedded workout board on each change.
2. With test data, open Statistics and change theme. Confirm charts update and the last theme survives reload.
