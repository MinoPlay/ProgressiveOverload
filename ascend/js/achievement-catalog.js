// Display identities for Ascend's server-authoritative achievement categories.

export const AchievementCategories = [
    { key: 'training', name: 'Training', icon: 'training', title: 'Iron resolve' },
    { key: 'progression', name: 'Progression', icon: 'progression', title: 'Limit breaker' },
    { key: 'consistency', name: 'Consistency', icon: 'consistency', title: 'Unbroken oath' },
    { key: 'strength', name: 'Strength', icon: 'strength', title: 'Record sovereign' },
    { key: 'milestones', name: 'Milestones', icon: 'milestones', title: 'Endless ascent' },
    { key: 'exploration', name: 'Exploration', icon: 'exploration', title: 'Gate explorer' }
];

/**
 * Resolve a cosmetic title granted by a completed achievement category.
 * @param {string} key
 * @returns {string}
 */
export function achievementTitle(key) {
    return AchievementCategories.find(category => category.key === key)?.title || key;
}
