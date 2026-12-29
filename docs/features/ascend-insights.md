# Ascend insights

## Purpose

Understand recent training time, consistency, muscle balance, records, and progress compared with earlier training.

## Entry Points

- `/ascend/index.html` → Insights (`#insights-view`); [`ascend/js/insights.js`](../../ascend/js/insights.js), [`ascend/js/insights-model.js`](../../ascend/js/insights-model.js).

## Expected Behavior

- Shows current-month insights through today alongside historical comparisons, including training time, totals, streaks, muscle balance, records, and volume movers.
- Training time uses saved durations where available and estimates untimed history. Records compare weighted lifts by weight and unweighted lifts by reps.
- App Preferences includes Appearance and a device-local Train scale setting (75%–125% in 5% steps; default 100%). See [Ascend training](ascend-training.md).

## Edge Cases & Constraints

- Untimed legacy days must not count as measured sessions. A comparison is omitted when there is no comparable baseline. An exercise's first session does not count as breaking a prior record.

## Verification Recipe

1. Run `npm test -- tests/ascend-insights.test.mjs tests/ascend-volume.test.mjs`.
2. Open Insights with test history containing timed and untimed training in different months. Confirm estimated time, period comparisons, and records are consistent with that history; compare with an account that has no training.
3. Change Train scale in App Preferences and verify Train and its dialogs resize, the setting survives reload, and Insights remains unchanged.
