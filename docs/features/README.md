# Feature Map

Active features for Progressive Overload, Ascend, and repository operators. Status describes availability, not test coverage. Tabs and screens share their app's page URL unless noted.

| Feature | Status | Entry points |
| --- | --- | --- |
| [Workout logging](workout-logging.md) | Active | `/` → Workout; `workout.html` iframe |
| [Exercise management](exercise-management.md) | Active | `/` → Manage; `js/exercises.js` |
| [Workout history](workout-history.md) | Active | `/` → History; `js/history.js` |
| [Statistics](statistics.md) | Active | `/` → Statistics; `js/charts.js` |
| [Rankings](rankings.md) | Active | `/` → Rankings; `js/rankings.js` |
| [Appearance](appearance.md) | Active | `/` → theme button; `js/app.js` |
| [Ascend training](ascend-training.md) | Active | `/ascend/index.html` → Train; `ascend/js/session-controller.js` |
| [Ascend journal](ascend-journal.md) | Active | `/ascend/index.html` → Journal → Records; `ascend/js/journal.js` |
| [Ascend journal analytics](ascend-journal-analytics.md) | Active | `/ascend/index.html` → Journal → Statistics or Rankings; `ascend/js/analytics.js` |
| [Ascend library](ascend-library.md) | Active | `/ascend/index.html` → Library; `ascend/js/library.js` |
| [Ascend achievements and progression](ascend-achievements-and-progression.md) | Active | `/ascend/index.html` → Achievements and header; `ascend/js/achievements.js` |
| [Ascend insights](ascend-insights.md) | Active | `/ascend/index.html` → Insights; `ascend/js/insights.js` |
| [Account and configuration](account-and-configuration.md) | Active | `/` → Configuration; `/ascend/index.html` → sign-in or Insights profile; `js/supabase-auth.js` |
| [Training data storage](training-data-storage.md) | Active | `js/storage.js`, `js/supabase-api.js`; Supabase `progressive_overload` schema |
| [App installation](app-installation.md) | Active | `manifest.json`, `ascend/manifest.json`, `android/`, `.github/workflows/android.yml` |
| [Local development](local-development.md) | Active | `node server.js`, `dev-start.ps1`, `npm test`, `npm run test:browser`, PR regression workflow |
| [Branch previews and Pages deployment](branch-previews.md) | Active | `/preview/`, `/preview/<slug>/`; `.github/workflows/pages.yml` |
| [Data migration](data-migration.md) | Active | `npm run migration:help`; `.github/workflows/sync-github-to-supabase.yml` |
| [Data backups](data-backups.md) | Active | `npm run migration:backup`; `.github/workflows/backup-supabase-to-github.yml` |

Use the [feature-map skill](../../.github/skills/feature-map/SKILL.md) when changing behavior. For browser recipes, use [local development](local-development.md) with an authorized test account and data. For SQL recipes, follow the [local database instructions](training-data-storage.md#verification-recipe).
