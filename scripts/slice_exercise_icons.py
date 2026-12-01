"""Slice the illustrated exercise atlases into Ascend movement icons.

Usage: python scripts/slice_exercise_icons.py <exercises.png> <exercises_2.png> [--sheet <contact-sheet.png>]

Each icon is the artwork of one atlas tile (the baked-in label is dropped), centre-cropped to 4:3 and
written to ascend/assets/exercise-icons/<key>.webp. The atlases are 1536x1024 with an irregular grid,
so the tile geometry is listed explicitly below.
"""

import argparse
from pathlib import Path

from PIL import Image, ImageDraw

OUTPUT_DIR = Path(__file__).resolve().parent.parent / 'ascend' / 'assets' / 'exercise-icons'
OUTPUT_SIZE = (96, 72)

# Artwork y-range (tile top to label top) per row, and tile x-ranges per column.
ATLAS_1_ROWS = [(82, 172), (215, 304), (357, 440), (492, 575), (617, 700), (737, 797), (834, 890), (922, 980)]
ATLAS_1_COLUMNS = [(28, 177), (180, 327), (336, 474), (485, 618), (630, 766), (775, 910), (922, 1056), (1068, 1204), (1215, 1353), (1363, 1507)]
ATLAS_2_ROWS = [(26, 148), (206, 314), (365, 470), (519, 612), (661, 748), (795, 862), (908, 980)]
ATLAS_2_COLUMNS = [(14, 183), (196, 360), (375, 533), (547, 707), (721, 882), (897, 1050), (1066, 1216), (1231, 1372), (1386, 1521)]
ATLAS_2_FIRST_ROW_COLUMNS = [None, (296, 448), (459, 604), (620, 763), (775, 917), (929, 1072), (1088, 1226), (1242, 1375), (1391, 1521)]

# icon key -> (atlas number, row, column)
ICONS = {
    'squat': (2, 0, 1),
    'lunge': (2, 0, 2),
    'split-squat': (2, 0, 3),
    'deadlift': (2, 0, 4),
    'hip-thrust': (2, 0, 5),
    'bench-press': (2, 0, 6),
    'shoulder-press': (2, 0, 7),
    'pull-up': (2, 0, 8),
    'row': (2, 1, 0),
    'pulldown': (2, 1, 1),
    'dips': (2, 1, 2),
    'push-up': (2, 1, 3),
    'incline-press': (2, 1, 4),
    'curl': (2, 1, 6),
    'triceps-extension': (2, 1, 7),
    'shrug': (2, 1, 8),
    'lateral-raise': (2, 2, 0),
    'front-raise': (2, 2, 1),
    'face-pull': (2, 2, 2),
    'upright-row': (2, 2, 3),
    'calf-raise': (2, 2, 4),
    'leg-press': (2, 2, 5),
    'leg-extension': (2, 2, 6),
    'leg-curl': (2, 2, 7),
    'nordic-curl': (2, 2, 8),
    'banded-walk': (2, 3, 0),
    'cable-fly': (2, 3, 1),
    'cable-inverted-fly': (2, 3, 3),
    'chest-press': (2, 3, 4),
    'low-row': (2, 3, 5),
    't-bar-row': (2, 3, 7),
    'clean-press': (2, 4, 0),
    'kettlebell-swing': (2, 4, 1),
    'dumbbell-press': (2, 4, 2),
    'dumbbell-fly': (2, 4, 3),
    'dumbbell-row': (2, 4, 4),
    'shoulder-rotation': (2, 4, 6),
    'plate-press': (2, 4, 7),
    'suitcase-carry': (2, 4, 8),
    'suitcase-deadlift': (2, 5, 0),
    'curtsy-lunge': (2, 5, 2),
    'bulgarian-split-squat': (2, 5, 3),
    'step-up': (2, 5, 4),
    'patrick-step-up': (2, 5, 5),
    'goblet-squat': (2, 5, 7),
    'front-squat': (2, 5, 8),
    'zercher-squat': (2, 6, 0),
    'single-leg-deadlift': (2, 6, 3),
    'rope-curl': (2, 6, 4),
    'rope-extension': (2, 6, 5),
    'wrist-roller': (2, 6, 6),
    'obliques': (2, 6, 7),
    'side-crunch': (2, 6, 8),
    'chest-supported-row': (1, 1, 6),
    'neck-harness': (1, 4, 4),
    'neck-turns': (1, 4, 6),
    'plank': (1, 5, 1),
}


def art_box(atlas, row, column):
    """Return the 4:3 artwork crop box for one tile, centred in its artwork area."""
    if atlas == 1:
        top, bottom = ATLAS_1_ROWS[row]
        left, right = ATLAS_1_COLUMNS[column]
    else:
        top, bottom = ATLAS_2_ROWS[row]
        left, right = (ATLAS_2_FIRST_ROW_COLUMNS if row == 0 else ATLAS_2_COLUMNS)[column]
    left, right = left + 4, right - 4
    width = min(right - left, round((bottom - top) * 4 / 3))
    height = round(width * 3 / 4)
    crop_left = (left + right) // 2 - width // 2
    crop_top = (top + bottom) // 2 - height // 2
    return crop_left, crop_top, crop_left + width, crop_top + height


def write_contact_sheet(icons, path):
    columns = 8
    cell_width, cell_height = OUTPUT_SIZE[0] * 2, OUTPUT_SIZE[1] * 2 + 14
    rows = (len(icons) + columns - 1) // columns
    sheet = Image.new('RGB', (columns * cell_width, rows * cell_height), 'white')
    draw = ImageDraw.Draw(sheet)
    for index, (key, icon) in enumerate(icons.items()):
        x, y = index % columns * cell_width, index // columns * cell_height
        sheet.paste(icon.resize((cell_width, cell_height - 14)), (x, y))
        draw.text((x + 2, y + cell_height - 13), key, fill='black')
    sheet.save(path)


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('atlas_1', type=Path, help='exercises.png')
    parser.add_argument('atlas_2', type=Path, help='exercises_2.png')
    parser.add_argument('--sheet', type=Path, help='optional contact sheet output for checking crops')
    args = parser.parse_args()

    with Image.open(args.atlas_1) as atlas_1, Image.open(args.atlas_2) as atlas_2:
        atlases = {1: atlas_1.convert('RGB'), 2: atlas_2.convert('RGB')}
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    icons = {}
    for key, (atlas, row, column) in ICONS.items():
        icon = atlases[atlas].crop(art_box(atlas, row, column)).resize(OUTPUT_SIZE, Image.LANCZOS)
        icon.save(OUTPUT_DIR / f'{key}.webp', quality=85, method=6)
        icons[key] = icon
    if args.sheet:
        write_contact_sheet(icons, args.sheet)
    print(f'Wrote {len(icons)} icons to {OUTPUT_DIR}')


if __name__ == '__main__':
    main()
