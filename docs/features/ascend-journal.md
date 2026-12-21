# Ascend journal

## Purpose

Browse recorded training, review saved legacy workout days, and load a previous day's layout into a new session.

## Entry Points

- `/ascend/index.html` → Journal → Records (`#journal-view`); [`ascend/js/journal.js`](../../ascend/js/journal.js), [`ascend/js/history-layout.js`](../../ascend/js/history-layout.js).
- Legacy history review and the `progressive_overload.ascend_finalize_legacy_days` RPC are wired through [`ascend/js/app.js`](../../ascend/js/app.js) and [`js/supabase-api.js`](../../js/supabase-api.js).

## Expected Behavior

- Browse Monday-through-Sunday weeks and open day details with each saved set and its supported superset grouping.
- Load copies the day's layout into the Train timeline without copying logged sets or historical identities. Tap Train again to open the draft editor, or use **Clear workout** to discard the draft without changing history. Legacy-day review lets the user finalize eligible history for Ascend progression.

## Edge Cases & Constraints

- Missing exercise references block reuse with a recovery message. Ambiguous pairings do not invent a superset; the user can see pairing warnings.
- Unfinished or pending work can block loading. Replacing an existing draft requires confirmation where prompted. Fetch failures show a retry action.

## Verification Recipe

1. Run `npm test -- tests/ascend-journal.test.mjs`.
2. Run `npm run test:browser` to verify Journal Load, editing, and clearing across reloads. In a test account, load a day with a superset and confirm Train shows the pair without completed sets. With a legacy day awaiting review, finalize it and verify its status after reload.
