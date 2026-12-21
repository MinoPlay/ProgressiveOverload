import { expect, test } from './ascend-fixture.mjs';

test.beforeEach(async ({ page, backend }) => {
    await page.clock.setFixedTime(new Date(2026, 11, 21, 12));
    await page.goto('/ascend/index.html');
    await expect(page.getByRole('button', { name: 'Add exercise', exact: true })).toBeEnabled();
    expect(backend.writes).toEqual([]);
});

test('Journal Load opens the timeline; Train edits or clears its unstarted draft', async ({ page, backend }) => {
    const train = page.getByRole('button', { name: 'Train', exact: true });
    await page.getByRole('button', { name: 'Journal', exact: true }).click();
    await page.getByRole('button', { name: /: 1 exercises$/ }).click();
    await page.getByRole('button', { name: 'Load', exact: true }).click();
    await expect(page.getByRole('listitem', { name: 'Press', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Apply changes' })).toHaveCount(0);
    await train.click();
    await page.getByRole('button', { name: 'Replace Press' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Dips' }).click();
    await page.getByRole('button', { name: 'Apply changes' }).click();
    const dips = page.getByRole('listitem', { name: 'Dips', exact: true });
    await expect(dips).toBeVisible();
    await page.reload();
    await expect(dips).toBeVisible();
    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button', { name: 'Clear workout' }).click();
    await expect(page.getByText('Add an exercise to start.')).toBeVisible();
    await page.reload();
    await expect(page.getByText('Add an exercise to start.')).toBeVisible();
    expect(backend.writes).toEqual([]);
});

test('the timeline adds two exercises as one superset and cancellation makes no write', async ({ page, backend }) => {
    const picker = page.getByRole('dialog');
    const add = page.getByRole('button', { name: 'Add exercise', exact: true });
    await add.click();
    await picker.getByRole('button', { name: 'Dips' }).click();
    const dips = page.getByRole('listitem', { name: 'Dips', exact: true });
    await expect(dips).toBeVisible();
    const pickFirst = async () => {
        await add.click();
        await picker.getByRole('button', { name: 'Add as superset' }).click();
        await picker.getByRole('button', { name: 'Press' }).click();
        await expect(picker.getByRole('status')).toContainText('Choose the second exercise.');
        await expect(picker.getByRole('button', { name: 'Press' })).toHaveCount(0);
    };
    await pickFirst();
    await picker.getByRole('button', { name: 'Close dialog' }).click();
    await expect(dips).toBeVisible();
    expect(backend.writes).toEqual(['ascend_start_session']);
    await pickFirst();
    await picker.getByRole('button', { name: 'Pull-ups' }).click();
    const pair = page.getByRole('listitem', { name: 'Superset: Press and Pull-ups' });
    await expect(pair.getByRole('heading', { name: /Press/ })).toBeVisible();
    await expect(pair.getByRole('heading', { name: /Pull-ups/ })).toBeVisible();
    expect(backend.writes).toEqual(['ascend_start_session', 'ascend_update_session_layout']);
});

test('saved rows remain visible; only the latest can be deselected before finishing', async ({ page, backend }) => {
    await page.getByRole('button', { name: 'Add exercise', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Press' }).click();
    const first = page.getByRole('button', { name: 'Complete Press set 1' });
    const second = page.getByRole('button', { name: 'Complete Press set 2' });
    const reps = index => page.getByRole('spinbutton', { name: `Press set ${index} reps` });
    const kg = index => page.getByRole('spinbutton', { name: `Press set ${index} kg` });
    await reps(1).fill('9');
    await kg(1).fill('45');
    await first.click();
    await expect(first).toHaveAttribute('aria-pressed', 'true');
    await reps(2).fill('6');
    await kg(2).fill('50');
    await second.click();
    await expect(second).toHaveAttribute('aria-pressed', 'true');
    await expect(first).toBeDisabled();
    await expect(reps(1)).toHaveValue('9');
    await expect(kg(2)).toHaveValue('50');
    await expect(page.getByRole('button', { name: /Undo/ })).toHaveCount(0);
    await page.reload();
    await expect(first).toBeDisabled();
    await expect(second).toHaveAttribute('aria-pressed', 'true');
    await second.click();
    await expect(second).toHaveAttribute('aria-pressed', 'false');
    await expect(reps(2)).toBeFocused();
    await expect(reps(2)).toHaveValue('6');
    await page.reload();
    await expect(first).toHaveAttribute('aria-pressed', 'true');
    await expect(second).toHaveAttribute('aria-pressed', 'false');
    await page.getByRole('button', { name: 'Complete workout' }).click();
    const summary = page.getByRole('dialog', { name: 'Workout complete' });
    await summary.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('button', { name: 'Journal', exact: true }).click();
    await page.getByRole('button', { name: /today: 1 exercises$/ }).click();
    await expect(page.getByRole('dialog').getByText('9x45', { exact: true })).toBeVisible();
    expect(backend.writes).toEqual([
        'ascend_start_session', 'ascend_log_set', 'ascend_log_set', 'ascend_undo_set',
        'ascend_review_session', 'ascend_finish_session'
    ]);
});
