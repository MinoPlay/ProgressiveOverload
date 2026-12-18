# Statistics

## Purpose

Review training activity and strength trends using the account's logged sets.

## Entry Points

- `/` → Statistics (`#statisticsSection`); [`js/charts.js`](../../js/charts.js), [`js/chart-helpers.js`](../../js/chart-helpers.js).
- Reference: [statistics and charts](../../.github/features/statistics-charts.md).

## Expected Behavior

- Weekly and Monthly show activity across muscle groups for the selected period. Overall shows longer-term activity and progress.
- Exercise charts show relative progress, heaviest weight, or total reps, with bar and line display options. Bodyweight progress uses reps where weight does not apply.

## Edge Cases & Constraints

- Charts depend on signed-in history and Chart.js being available. Empty periods cannot produce lift trends.
- This tab is separate from the distinct-day [Rankings](rankings.md) and from [Ascend journal analytics](ascend-journal-analytics.md).

## Verification Recipe

1. Open Statistics with weighted and bodyweight test history spanning two periods. Switch week and month and confirm only the appropriate period contributes to each view.
2. Compare a weighted exercise chart with a bodyweight one. Change metric or chart type and confirm units and plotted values match the logged sets. Open a period with no logs and check the empty view.
