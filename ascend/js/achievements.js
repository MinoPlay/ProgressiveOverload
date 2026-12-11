// Achievement overview, earned rewards, detail dialogs and reviewed rules upgrades.

import { AchievementCategories, achievementTitle } from './achievement-catalog.js';
import { describeLevel } from './progression.js';
import { button, element, openDialog } from './ui.js';

/**
 * Join projected progress with persisted unlocks without treating a preview as earned.
 * @param {object} summary
 * @returns {Array<object>}
 */
export function getAchievementRows(summary) {
    if (!Array.isArray(summary?.catalog) || !Array.isArray(summary.earnedAchievements) ||
        !Array.isArray(summary.achievementProgress) || !Array.isArray(summary.unlockedTitles) ||
        !Array.isArray(summary.essenceHistory) || !Number.isFinite(summary.achievementXp) ||
        !Number.isFinite(summary.essenceBalance)) {
        throw new Error('Achievements need a database update. Refresh after the reward migration is deployed.');
    }
    const earned = new Map(summary.earnedAchievements.map(item => [item.key, item]));
    const progress = new Map(summary.achievementProgress.map(item => [item.key, item]));
    return summary.catalog.map(item => ({
        ...item,
        progress: Number(progress.get(item.key)?.progress || 0),
        earnedDate: earned.get(item.key)?.earnedDate || null,
        rewardPending: summary.rulesVersion !== 'v2',
        projected: !earned.has(item.key) && Boolean(progress.get(item.key)?.earnedDate)
    }));
}

/**
 * Create an original category crest using the shared SVG emblem sheet.
 * @param {string} category
 * @param {string} className
 * @returns {HTMLImageElement}
 */
export function achievementCrest(category, className = '') {
    const image = element('img', `achievement-crest ${className}`);
    const key = AchievementCategories.find(item => item.key === category)?.icon || 'training';
    image.src = new URL(`../assets/achievements/crests.svg#${key}`, import.meta.url).href;
    image.alt = '';
    image.setAttribute('aria-hidden', 'true');
    return image;
}

/**
 * Add a batch of newly earned achievements.
 * @param {HTMLElement} root
 * @param {Array<object>} achievements
 * @param {Function} [onDismiss]
 */
export function appendAchievementRewards(root, achievements, onDismiss) {
    if (!achievements.length) return;
    const section = element('section', 'achievement-reveal');
    section.append(element('p', 'eyebrow', 'ACHIEVEMENT UNLOCKED'),
        element('h3', '', achievements.length === 1 ? achievements[0].name : `${achievements.length} new achievements`));
    const list = element('div', 'achievement-reward-list');
    achievements.forEach(item => {
        const row = element('div', 'achievement-earned-row');
        row.append(achievementCrest(item.category || 'training'),
            element('strong', '', item.name),
            element('span', 'achievement-reward', `+${item.xp} XP · +${item.essence} Essence`));
        list.append(row);
    });
    section.append(list);
    if (onDismiss) {
        section.classList.add('achievement-notification');
        section.append(button('×', 'achievement-dismiss', () => {
            section.remove();
            onDismiss();
        }, 'Dismiss achievement notification'));
    }
    root.append(section);
}

/**
 * Build the connected achievements destination.
 * @param {object} options
 * @returns {{render: Function, dispose: Function}}
 */
export function createAchievementsView({
    root, getSummary, getStatus, getError, onRetry, onAcceptRules, onEquipTitle
}) {
    let category = 'all';
    let filter = 'all';
    let detail = null;
    let selectedKey = null;
    let openerKey = null;
    const cards = new Map();
    let busy = false;
    let actionError = '';

    function rewards(item) {
        return element('span', 'achievement-reward', `+${item.xp} XP · +${item.essence} Essence${item.rewardPending ? ' · After rules review' : ''}`);
    }

    function progressBar(row) {
        const progress = element('progress', 'achievement-progress');
        progress.max = Number(row.target);
        progress.value = Math.min(row.progress, progress.max);
        progress.setAttribute('aria-label', `${row.name}: ${row.progress} of ${row.target}`);
        return progress;
    }

    async function perform(action) {
        if (busy) return;
        busy = true;
        actionError = '';
        render();
        try {
            await action();
        } catch (error) {
            actionError = error.message;
        } finally {
            busy = false;
            render();
        }
    }

    function renderDetail(row) {
        const body = detail.body;
        body.replaceChildren();
        body.append(achievementCrest(row.category, 'achievement-hero-crest'),
            element('h3', 'achievement-detail-title', row.name),
            element('p', 'muted', row.description), rewards(row),
            element('p', 'achievement-status', row.earnedDate ? `Unlocked · ${row.earnedDate}` :
                row.projected ? 'Awaiting history review' : 'Locked'),
            progressBar(row),
            element('p', 'muted', `${row.progress.toLocaleString()} / ${Number(row.target).toLocaleString()}`));
        body.append(element('p', 'muted', 'Badge: ' + row.name));
        const summary = getSummary();
        const title = achievementTitle(row.category);
        const titleCopy = element('p', 'muted', `Category title: ${title}. Unlock every core achievement in this category to earn it.`);
        body.append(titleCopy);
        if (summary.unlockedTitles.includes(row.category)) {
            const equipped = summary.equippedTitle === row.category;
            const control = button(equipped ? 'Clear title' : `Equip ${title}`, 'training-button',
                () => perform(() => onEquipTitle(equipped ? null : row.category)));
            control.disabled = busy;
            body.append(control);
        }
        if (actionError) body.append(element('p', 'training-error', actionError));
    }

    function openDetails(row, cardKey) {
        if (detail) detail.close();
        selectedKey = row.key;
        openerKey = cardKey;
        detail = openDialog('Achievement details');
        detail.dialog.classList.add('achievement-dialog');
        detail.dialog.addEventListener('close', () => {
            detail = null;
            selectedKey = null;
            cards.get(openerKey)?.focus();
        }, { once: true });
        renderDetail(row);
    }

    function card(row, source = 'catalog') {
        const key = `${source}:${row.key}`;
        const node = button('', `achievement-card${row.earnedDate ? ' is-earned' : ''}`, () => openDetails(row, key));
        cards.set(key, node);
        node.append(achievementCrest(row.category));
        const copy = element('span', 'achievement-card-copy');
        copy.append(element('strong', '', row.name), element('span', 'achievement-description', row.description),
            rewards(row), progressBar(row),
            element('span', 'achievement-status', row.earnedDate ? `Unlocked · ${row.earnedDate}` :
                row.projected ? 'Awaiting history review' : `${row.progress.toLocaleString()} / ${Number(row.target).toLocaleString()} · Locked`));
        node.append(copy);
        return node;
    }

    function renderRulesReview(summary) {
        const review = summary.rulesReview;
        if (!review) return;
        const panel = element('section', 'achievement-review');
        panel.append(element('h3', '', 'A new progression system'),
            element('p', 'muted', 'Keep your current rewards until you accept this recalculation of finalized history. Unreviewed days are not included.'));
        const current = describeLevel(Number(review.currentXp));
        const projected = describeLevel(Number(review.projectedXp));
        panel.append(element('p', 'achievement-comparison',
            `${Number(review.currentXp).toLocaleString()} → ${Number(review.projectedXp).toLocaleString()} XP`),
        element('p', 'muted', `LV ${current.level} ${current.rank} → LV ${projected.level} ${projected.rank} · ${summary.earnedAchievements.length} → ${review.achievements.length} achievements`),
        element('p', 'muted', `${summary.essenceBalance} → ${review.essenceBalance} Essence · ${summary.unlockedTitles.length} → ${review.unlockedTitles.length} titles`));
        panel.append(element('p', 'muted', `Current titles: ${summary.unlockedTitles.map(achievementTitle).join(', ') || 'None'}. After review: ${review.unlockedTitles.map(achievementTitle).join(', ') || 'None'}.`));
        const changes = element('details', 'achievement-review-changes');
        changes.append(element('summary', '', 'Review achievement changes'));
        const oldKeys = new Set(summary.earnedAchievements.map(item => item.key));
        const newKeys = new Set(review.achievements.map(item => item.key));
        review.achievements.forEach(item => {
            const name = summary.catalog.find(entry => entry.key === item.key)?.name || item.key;
            changes.append(element('p', 'muted', `${oldKeys.has(item.key) ? 'Retained' : 'Unlock'}: ${name} · +${item.xp} XP · +${item.essence} Essence`));
        });
        summary.earnedAchievements.filter(item => !newKeys.has(item.key)).forEach(item => {
            changes.append(element('p', 'muted', `Revoke: ${summary.catalog.find(entry => entry.key === item.key)?.name || item.key}`));
        });
        panel.append(changes,
            element('p', 'muted', 'Reviewed history corrections can reduce rewards and revoke titles. Finish any active session before accepting.'));
        const accept = button(busy ? 'Applying…' : 'Accept reviewed rewards', 'button button-primary',
            () => perform(() => onAcceptRules(review.fingerprint)));
        accept.disabled = busy;
        panel.append(accept);
        root.append(panel);
    }

    function render() {
        cards.clear();
        root.replaceChildren();
        root.append(element('p', 'eyebrow', 'PERSONAL TRAINING SYSTEM'),
            element('h1', 'achievement-heading', 'Achievements'),
            element('p', 'muted', 'Train. Earn. Unlock.'));
        if (getStatus() !== 'ready') {
            const error = getStatus() === 'error';
            const message = element('p', error ? 'training-error' : 'muted',
                error ? `Could not load achievements: ${getError()}` : 'Loading achievements…');
            if (error) message.setAttribute('role', 'alert');
            root.append(message);
            if (detail) detail.body.replaceChildren(element('p', 'muted', error ? 'Could not refresh achievement details. Close and retry.' : 'Refreshing achievement details…'));
            if (error) root.append(button('Retry', 'training-button', onRetry));
            return;
        }
        const summary = getSummary();
        let rows;
        try {
            rows = getAchievementRows(summary);
        } catch (error) {
            detail?.close();
            root.append(element('p', 'training-error', error.message), button('Retry', 'training-button', onRetry));
            return;
        }
        if (detail) renderDetail(rows.find(row => row.key === selectedKey));
        const stats = element('div', 'achievement-summary');
        [
            [`${rows.filter(row => row.earnedDate).length} / ${rows.length}`, 'Unlocked'],
            [Number(summary.achievementXp).toLocaleString(), 'Achievement XP'],
            [Number(summary.essenceBalance).toLocaleString(), 'Essence crystals']
        ].forEach(([value, label]) => {
            const stat = element('div', 'achievement-stat');
            stat.append(element('strong', '', value), element('span', '', label));
            stats.append(stat);
        });
        root.append(stats);
        const xpRules = element('details', 'achievement-xp-rules');
        xpRules.append(element('summary', '', 'How XP works'),
            element('p', 'muted', '100 XP per training day. Per exercise: 10 XP for less volume, 25 for the same, 50 for more, or 15 for your first baseline.'),
            element('p', 'muted', 'Compare with your previous session, not other exercises. One best reward per exercise/day; an upgrade awards only the difference. A lighter workout never removes XP.'));
        root.append(xpRules);
        if (summary.equippedTitle) root.append(element('p', 'achievement-equipped', `Title · ${achievementTitle(summary.equippedTitle)}`));
        renderRulesReview(summary);
        if (actionError) {
            const error = element('p', 'training-error', actionError);
            error.setAttribute('role', 'alert');
            root.append(error);
        }
        const recent = rows.filter(row => row.earnedDate).sort((a, b) => b.earnedDate.localeCompare(a.earnedDate)).slice(0, 3);
        root.append(element('h2', 'achievement-section-heading', 'Recently unlocked'));
        if (recent.length) recent.forEach(row => root.append(card(row, 'recent')));
        else root.append(element('p', 'muted', 'Your first finalized training day unlocks your first badge. Review past training at the top of this page or complete a workout.'));
        root.append(element('h2', 'achievement-section-heading', 'Achievement categories'));
        const categories = element('div', 'achievement-categories');
        AchievementCategories.forEach(item => {
            const entries = rows.filter(row => row.category === item.key);
            const earned = entries.filter(row => row.earnedDate).length;
            const tile = button('', 'achievement-category', () => { category = category === item.key ? 'all' : item.key; render(); });
            tile.setAttribute('aria-pressed', String(category === item.key));
            tile.append(achievementCrest(item.key), element('strong', '', item.name),
                element('span', 'muted', `${earned} / ${entries.length}`),
                progressBar({ name: item.name, progress: earned, target: entries.length }));
            categories.append(tile);
        });
        root.append(categories, element('h2', 'achievement-section-heading',
            category === 'all' ? 'All achievements' : AchievementCategories.find(item => item.key === category).name));
        const filters = element('div', 'filter-chips');
        filters.setAttribute('role', 'group');
        filters.setAttribute('aria-label', 'Achievement status');
        [['all', 'All'], ['earned', 'Unlocked'], ['locked', 'Locked']].forEach(([key, label]) => {
            const control = button(label, 'filter-chip', () => { filter = key; render(); });
            control.setAttribute('aria-pressed', String(filter === key));
            filters.append(control);
        });
        if (category !== 'all') filters.append(button('All categories', 'filter-chip', () => { category = 'all'; render(); }));
        root.append(filters);
        const visible = rows.filter(row => (category === 'all' || row.category === category) &&
            (filter === 'all' || Boolean(row.earnedDate) === (filter === 'earned')));
        if (!visible.length) root.append(element('p', 'muted', 'No achievements match this filter.'));
        visible.forEach(row => root.append(card(row)));
        const history = element('details', 'achievement-essence-history');
        history.append(element('summary', '', 'Essence reward history'));
        if (!summary.essenceHistory.length) history.append(element('p', 'muted', 'Essence crystals are earned with achievements. Collection only; no shop or spending.'));
        summary.essenceHistory.forEach(item => {
            const name = rows.find(row => row.key === item.key)?.name || item.key;
            history.append(element('p', 'muted', `${item.earnedDate} · ${name} · +${item.amount} Essence`));
        });
        root.append(history);
    }

    return {
        render,
        dispose() {
            detail?.close();
            category = 'all';
            filter = 'all';
            actionError = '';
        }
    };
}
