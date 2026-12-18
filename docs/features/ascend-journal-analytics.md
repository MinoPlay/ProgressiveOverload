# Ascend journal analytics

## Purpose

Compare training activity across periods and see which exercises or supersets recur most often in Ascend.

## Entry Points

- `/ascend/index.html` → Journal → Statistics or Rankings; [`ascend/js/analytics.js`](../../ascend/js/analytics.js), [`ascend/js/analytics-model.js`](../../ascend/js/analytics-model.js).

## Expected Behavior

- Statistics summarizes training and exercise days, muscle activity, and exercise progress. Calendar navigation compares periods without moving into the future.
- Rankings counts distinct days, groups supersets regardless of exercise order, and shares trophy tiers for ties. Volume detail separates weighted kg-reps from unweighted reps and uses the selected superset's own occurrences.

## Edge Cases & Constraints

- Missing exercise references do not rank. The muscle filter doesn't apply to Supersets. Empty periods have no progress series.
- These views use shared workout history but are not the Progressive Overload Statistics or Rankings tabs.

## Verification Recipe

1. Run `npm test -- tests/ascend-analytics.test.mjs tests/ascend-chart.test.mjs`.
2. In Journal, compare two periods in Statistics. Then open Rankings, switch to Supersets, and open a mixed weighted/bodyweight group's volume detail; confirm the units and dates are shown separately where applicable.
