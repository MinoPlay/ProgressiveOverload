# Ascend training

## Purpose

Build a training layout, log sets against prior performance, and review and finish the session.

## Entry Points

- `/ascend/index.html` → Train (`#training-view`); [`ascend/js/planner.js`](../../ascend/js/planner.js), [`ascend/js/workout.js`](../../ascend/js/workout.js), [`ascend/js/session-controller.js`](../../ascend/js/session-controller.js).
- Supabase RPCs in `progressive_overload`: `ascend_preview_baselines`, `ascend_start_session`, `ascend_get_session`, `ascend_update_session_layout`, `ascend_log_set`, `ascend_undo_set`, `ascend_review_session`, `ascend_return_to_training`, `ascend_finish_session`, `ascend_delete_session` (see [`js/supabase-api.js`](../../js/supabase-api.js)).

## Expected Behavior

- Filter the exercise picker and add a single exercise or two new exercises as one superset. The layout editor can also link adjacent singles. Baseline previews use eligible training history without saving a session; start freezes goals for that session.
- Tap Train while its timeline is selected to edit an unstarted draft or an unfinished session. Replacing or removing a draft exercise discards only that exercise's set inputs. **Clear workout** discards the entire unstarted draft without deleting history or an active session.
- Completed sets stay visible and checked. Deselect the latest eligible checked set to restore its inputs for editing; older completed sets are locked. Completion makes the session available to history and reports confirmed progression.
- An unfinished session can be resumed or explicitly deleted. A pending operation survives refresh so its result can be recovered or retried.
- Insights → App Preferences sets the scale of Train and its dialogs from 75% to 125% in 5% steps. The default is 100%, with Train controls sized at 80% of their former size. The preference is saved on the current browser/device and does not scale other screens or navigation.

## Edge Cases & Constraints

- Sign-in and ownership are required. Empty layouts, invalid sets, and a second unfinished session are rejected. Stale revisions can require refreshing the session before retrying.
- Baselines exclude other accounts and ineligible history. Inserts and undo must not double-log a set on retry. Completed sessions cannot be deleted from Train.

## Verification Recipe

1. Run `npm test -- tests/ascend-picker.test.mjs tests/ascend-planner.test.mjs tests/ascend-session.test.mjs tests/ascend-session-controller.test.mjs tests/ascend-workout.test.mjs`.
2. With the local database setup, run `psql 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' -v ON_ERROR_STOP=1 -f supabase/tests/ascend_baseline_preview.sql -f supabase/tests/ascend_session.sql -f supabase/tests/ascend_set_undo.sql`.
3. Run `npm run test:browser` for the draft, superset, and completion flows. In a test account, preview the goal for an exercise with prior sets, log two sets, reload, deselect the latest, and finish. Check that Journal shows the remaining set once.
4. In Insights → App Preferences, change Train scale and verify Train and its dialogs resize without affecting navigation or other screens. Reload and verify the preference persists on the same device.
