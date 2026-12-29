import { expect, test } from './ascend-fixture.mjs';

test.beforeEach(async ({ page, backend }) => {
    await page.clock.setFixedTime(new Date(2026, 11, 21, 12));
    await page.goto('/ascend/index.html');
    await expect(page.getByRole('button', { name: 'Add exercise', exact: true })).toBeEnabled();
    expect(backend.writes).toEqual([]);
});

test('Train scale changes content and dialogs without changing other screens', async ({ page }) => {
    const train = page.getByRole('button', { name: 'Train', exact: true });
    const insights = page.getByRole('button', { name: 'Insights', exact: true });
    const add = page.getByRole('button', { name: 'Add exercise', exact: true });
    const scale = page.getByLabel('Train scale');
    const navWidth = (await train.boundingBox()).width;
    const baselineButton = await add.boundingBox();
    expect(baselineButton.width).toBeCloseTo(35.2, 0);
    const baselineHeading = await page.locator('#training-view h1').evaluate(node => node.getBoundingClientRect().height);

    await insights.click();
    await expect(scale).toHaveValue('100');
    await scale.selectOption('125');
    await train.click();
    expect((await train.boundingBox()).width).toBeCloseTo(navWidth, 1);
    expect((await add.boundingBox()).width).toBeCloseTo(baselineButton.width * 1.25, 0);
    expect(await page.locator('#training-view h1').evaluate(node => node.getBoundingClientRect().height))
        .toBeCloseTo(baselineHeading * 1.25, 0);
    await add.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    expect((await dialog.getByRole('button', { name: 'Close dialog' }).boundingBox()).width)
        .toBeCloseTo(44 * .8 * 1.25, 0);
    const bounds = await dialog.boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(320);
    await dialog.getByRole('button', { name: 'Dips' }).click();
    const reps = page.getByRole('spinbutton', { name: 'Dips set 1 reps' });
    await reps.fill('12');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await page.reload();
    await expect(reps).toHaveValue('12');
    expect((await add.boundingBox()).width).toBeCloseTo(baselineButton.width * 1.25, 0);

    await insights.click();
    await expect(scale).toHaveValue('125');
    await scale.selectOption('75');
    await train.click();
    expect((await add.boundingBox()).width).toBeCloseTo(baselineButton.width * .75, 0);
    await insights.click();
    await scale.selectOption('105');
    await train.click();
    expect((await add.boundingBox()).width).toBeCloseTo(baselineButton.width * 1.05, 0);
    await expect(reps).toHaveValue('12');

    await page.getByRole('button', { name: 'Journal', exact: true }).click();
    await page.getByRole('button', { name: /: 1 exercises$/ }).click();
    expect((await page.getByRole('dialog').getByRole('button', { name: 'Close dialog' }).boundingBox()).width)
        .toBeCloseTo(44, 0);
    await page.getByRole('dialog').getByRole('button', { name: 'Close dialog' }).click();
    await page.setViewportSize({ width: 768, height: 900 });
    await insights.click();
    await scale.selectOption('125');
    await train.click();
    await add.click();
    const wideDialog = await page.getByRole('dialog').boundingBox();
    expect(wideDialog.x).toBeGreaterThanOrEqual(0);
    expect(wideDialog.x + wideDialog.width).toBeLessThanOrEqual(768);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(768);
});

test('Train scale falls back to 100% for invalid stored values', async ({ page }) => {
    await page.evaluate(() => localStorage.setItem('ascend:train-scale', '999'));
    await page.reload();
    await page.getByRole('button', { name: 'Insights', exact: true }).click();
    await expect(page.getByLabel('Train scale')).toHaveValue('100');
    await page.getByRole('button', { name: 'Train', exact: true }).click();
    expect((await page.getByRole('button', { name: 'Add exercise', exact: true }).boundingBox()).width).toBeCloseTo(35.2, 0);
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
