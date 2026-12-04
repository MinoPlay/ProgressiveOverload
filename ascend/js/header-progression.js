// Compact level, rank and next-level XP summary shown in the signed-in header.

import { describeLevel } from './progression.js';
import { element } from './ui.js';

/**
 * Build the XP bar and current / required XP label for a described level.
 * @param {{level: number, xpIntoLevel: number, xpForLevel: number}} current
 * @returns {Array<HTMLElement>}
 */
export function levelProgress(current) {
    const bar = element('div', 'level-bar');
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('aria-label', `Progress to level ${current.level + 1}`);
    bar.setAttribute('aria-valuemin', '0');
    bar.setAttribute('aria-valuemax', String(current.xpForLevel));
    bar.setAttribute('aria-valuenow', String(current.xpIntoLevel));
    const fill = element('span');
    fill.style.width = `${(current.xpIntoLevel / current.xpForLevel) * 100}%`;
    bar.append(fill);
    const xp = element('small', '', `${current.xpIntoLevel.toLocaleString()} / ${current.xpForLevel.toLocaleString()} XP`);
    return [bar, xp];
}

/**
 * Render confirmed progression into the header; never shows projected XP.
 * @param {HTMLElement} container
 * @param {string} status - 'not-loaded' | 'loading' | 'ready' | 'error'
 * @param {{activeXp: number}|null} summary
 */
export function renderHeaderProgression(container, status, summary) {
    if (status === 'error') {
        container.replaceChildren(element('small', 'header-progression-note', 'Progression unavailable'));
        return;
    }
    if (status !== 'ready' || !summary) {
        container.replaceChildren(element('small', 'header-progression-note', 'Loading progression…'));
        return;
    }
    const current = describeLevel(summary.activeXp);
    const line = element('div', 'header-progression-line');
    line.append(element('strong', '', `LV ${current.level}`), element('span', '', `${current.rank.toUpperCase()} RANK`));
    container.replaceChildren(line, ...levelProgress(current));
}
