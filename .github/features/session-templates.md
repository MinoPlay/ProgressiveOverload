# Retired Feature: Saved Session Templates

Saved plans/templates are no longer available in Ascend or the main app. There is no Plans tab, template management, template picker, Save as plan/template action, or template iframe protocol.

## Retained Workflows
- Build and edit an ad hoc session in Train or the main Workout planner.
- Load a past workout from Ascend Journal or main History, preserving exercise order and supersets.
- Restore active session drafts, including edited and completed sets.
- Manage the exercise catalog independently of session planning.

## Data Compatibility and Cleanup
UI retirement does not delete live records. Both apps previously shared Supabase `session_templates`; tenant-scoped adapter reads/deletion remain available for a separately confirmed account-specific cleanup. Do not delete records automatically on startup or through a global migration.

Keep the table/schema, record mappings, backups, and import/export/migration tooling. Historical template backups are not runtime UI inputs. See `workout-logger.md` and `iframe-bridge.md` for current session loading.
