// Exercise thumbnails: shared movement-pattern icons resolved from names; equipment and variation stay as exercise metadata.

import { MUSCLE_OPTIONS } from '../../js/exercise-options.js';

const RULES = [
    ['neck-harness', /\bneck (harness|plate|curl|extension)/],
    ['neck-turns', /\bneck\b/],
    ['wrist-roller', /\bwrist roller/],
    ['leg-press', /\bleg press|\bhack squat/],
    ['leg-extension', /\b(leg|quad) extension/],
    ['nordic-curl', /\bnordic/],
    ['leg-curl', /\b(leg|hamstring) curl/],
    ['calf-raise', /\bcal(f|ves)\b/],
    ['banded-walk', /\b(lateral|band|banded|monster) walks?\b/],
    ['suitcase-carry', /\b(carry|carries|farmers? walks?)\b/],
    ['suitcase-deadlift', /\bsuitcase deadlift/],
    ['single-leg-deadlift', /\b(single|one) leg (romanian )?(deadlift|rdl)/],
    ['kettlebell-swing', /\bswings?\b/],
    ['clean-press', /\bclean/],
    ['hip-thrust', /\bhip thrust|\bglute bridge/],
    ['deadlift', /\bdeadlift|\brdl\b|\bgood mornings?\b/],
    ['bulgarian-split-squat', /\bbulgarian/],
    ['split-squat', /\bsplit squat/],
    ['curtsy-lunge', /\bcurtsy/],
    ['lunge', /\blunges?\b/],
    ['patrick-step-up', /\bpatrick/],
    ['step-up', /\bstep ?ups?\b/],
    ['goblet-squat', /\bgoblet/],
    ['zercher-squat', /\bzercher/],
    ['front-squat', /\bfront squat/],
    ['squat', /\bsquat/],
    ['face-pull', /\bface pulls?\b/],
    ['pull-up', /\b(pull|chin) ?ups?\b/],
    ['pulldown', /\bpull ?downs?\b|\blat pull/],
    ['upright-row', /\bupright rows?\b/],
    ['t-bar-row', /\bt bar\b/],
    ['chest-supported-row', /\bchest supported|\bseal rows?\b/],
    ['low-row', /\blow rows?\b|\bseated .*rows?\b|\bcable rows?\b/],
    ['dumbbell-row', /\b(single|one) arm .*rows?\b/],
    ['row', /\brows?\b/],
    ['cable-inverted-fly', /\brear delt|\breverse fl(y|ies|ys)\b|\binverted fl(y|ies|ys)\b|\bbent over .*(raise|fl(y|ies|ys))/],
    ['cable-fly', /\bfl(y|ies|ys)\b|\bcrossover|\bpec deck/, exercise => /\bcable/.test(exercise.normalizedName) || ['machines', 'bands'].includes(exercise.equipmentType)],
    ['dumbbell-fly', /\bfl(y|ies|ys)\b/],
    ['lateral-raise', /\b(lateral|side) raises?\b/],
    ['front-raise', /\bfront raises?\b/],
    ['shrug', /\bshrugs?\b/],
    ['shoulder-rotation', /\brotations?\b|\brotator/],
    ['plate-press', /\bplate press/],
    ['rope-extension', /\brope extensions?\b|\b(push|press) ?downs?\b/],
    ['triceps-extension', /\btriceps? extensions?\b|\bskull ?crushers?\b|\bfrench press/],
    ['rope-curl', /\brope curls?\b|\bcurls? .*rope\b|\bhammer curls?\b/],
    ['curl', /\bcurls?\b/],
    ['dips', /\bdips?\b/],
    ['push-up', /\b(push|press) ?ups?\b/],
    ['shoulder-press', /\bshoulder press|\boverhead press|\bmilitary press|\bohp\b|\barnold/],
    ['shoulder-press', /\bpress/, exercise => exercise.muscle === 'shoulders'],
    ['chest-press', /\bpress/, exercise => exercise.equipmentType === 'machines'],
    ['dumbbell-press', /\bpress/, exercise => exercise.equipmentType === 'dumbbell'],
    ['incline-press', /\b(in|de)clined? .*press/],
    ['bench-press', /\bbench|\bpress/, exercise => exercise.muscle === 'chest'],
    ['obliques', /\boblique|\brussian twist|\bwood ?chop/],
    ['side-crunch', /\bcrunch|\bsit ?ups?\b/],
    ['plank', /\bplanks?\b/]
];

/** Every icon key a rule can return, matching files in ascend/assets/exercise-icons. */
export const EXERCISE_ICON_KEYS = Object.freeze([...new Set(RULES.map(([key]) => key))]);

/**
 * Resolve the shared movement icon for an exercise from its name and metadata.
 * @param {{ name?: string, equipmentType?: string, muscle?: string }} exercise
 * @returns {string|null} Icon key, or null when no movement pattern matches.
 */
export function resolveExerciseIconKey(exercise) {
    const normalizedName = String(exercise.name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const context = { ...exercise, normalizedName };
    const rule = RULES.find(([, pattern, applies]) => pattern.test(normalizedName) && (!applies || applies(context)));
    return rule ? rule[0] : null;
}

/**
 * Create a decorative movement thumbnail, falling back to the exercise's muscle tile.
 * @param {{ name: string, equipmentType: string, muscle: string }} exercise
 * @returns {HTMLImageElement|null} Null when neither a movement nor a muscle tile exists.
 */
export function createExerciseThumb(exercise) {
    const key = resolveExerciseIconKey(exercise);
    if (!key && !MUSCLE_OPTIONS.includes(exercise.muscle)) return null;
    const image = document.createElement('img');
    image.className = 'exercise-thumb';
    image.src = new URL(key ? `../assets/exercise-icons/${key}.webp` : `../assets/exercises/${exercise.muscle}.png`, import.meta.url).href;
    image.alt = '';
    image.width = 48;
    image.height = 36;
    image.loading = 'lazy';
    image.setAttribute('aria-hidden', 'true');
    return image;
}
