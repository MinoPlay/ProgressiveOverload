// Shared category buttons using Ascend's illustrated equipment and muscle tiles.

import { CONFIG } from '../../js/config.js';
import { MUSCLE_OPTIONS } from '../../js/exercise-options.js';
import { button } from './ui.js';

const categories = new Set([...Object.keys(CONFIG.equipmentTypes), ...MUSCLE_OPTIONS]);

/** Create a labelled image button; uncatalogued muscle names remain readable. */
export function createExerciseChip(value, label, onSelect) {
    if (!categories.has(value)) return button(label, 'filter-chip', onSelect);
    const chip = button('', 'filter-chip exercise-chip', onSelect, label);
    const image = document.createElement('img');
    image.className = 'exercise-glyph';
    image.src = new URL(`../assets/exercises/${value.replace('+', '-plus')}.png`, import.meta.url).href;
    image.alt = '';
    image.width = 192;
    image.height = 224;
    image.setAttribute('aria-hidden', 'true');
    chip.append(image);
    return chip;
}
