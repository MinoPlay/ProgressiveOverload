# Ascend training

## Purpose

Build a training layout, log sets against prior performance, and review and finish the session.

## Entry Points

- `/ascend/index.html` → Train (`#training-view`); [`ascend/js/planner.js`](../../ascend/js/planner.js), [`ascend/js/workout.js`](../../ascend/js/workout.js), [`ascend/js/session-controller.js`](../../ascend/js/session-controller.js).
- Supabase RPCs in `progressive_overload`: `ascend_preview_baselines`, `ascend_start_session`, `ascend_get_session`, `ascend_update_session_layout`, `ascend_log_set`, `ascend_undo_set`, `ascend_review_session`, `ascend_return_to_training`, `ascend_finish_session`, `ascend_delete_session` (see [`js/supabase-api.js`](../../js/supabase-api.js)).

## Expected Behavior

- Filter the exercise picker, add singles, and link adjacent singles into superset pairs. Baseline previews use eligible training history without saving a session; start freezes goals for that session.
- Log sets during training, undo the last logged set when available, and review the session before finishing. Completion makes the session available to history and reports confirmed progression.
- An unfinished session can be resumed or explicitly deleted. A pending operation survives refresh so its result can be recovered or retried.

## Edge Cases & Constraints

- Sign-in and ownership are required. Empty layouts, invalid sets, and a second unfinished session are rejected. Stale revisions can require refreshing the session before retrying.
- Baselines exclude other accounts and ineligible history. Inserts and undo must not double-log a set on retry. Completed sessions cannot be deleted from Train.

## Verification Recipe

1. Run `npm test -- tests/ascend-picker.test.mjs tests/ascend-planner.test.mjs tests/ascend-session.test.mjs tests/ascend-session-controller.test.mjs tests/ascend-workout.test.mjs`.
2. With the local database setup, run `psql 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' -v ON_ERROR_STOP=1 -f supabase/tests/ascend_baseline_preview.sql -f supabase/tests/ascend_session.sql -f supabase/tests/ascend_set_undo.sql`.
3. In a test account, choose an exercise with prior sets, preview its goal, then start, log, undo, log again, and finish. Check that the Journal shows the remaining sets and that refreshing does not duplicate them.
