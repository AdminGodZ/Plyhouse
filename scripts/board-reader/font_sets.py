"""Makes piece sets from the chess figures of fonts: python font_sets.py <folder for sets> <font>...

The figures are outlines, so whatever they enclose is filled in: white for White, black for Black.
"""

import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

# In the order of Unicode, from U+2654 on.
FIGURES = [side + piece for side in "wb" for piece in "kqrbnp"]

folder, *fonts = sys.argv[1:]
for path in map(Path, fonts):
    font = ImageFont.truetype(str(path), 300)
    characters = [chr(0x2654 + index) for index in range(12)]
    boxes = [font.getbbox(character, anchor="ls") for character in characters]
    size = int(max(max(b[2] - b[0], b[3] - b[1]) for b in boxes) * 1.12)
    below = max(box[3] for box in boxes)
    target = Path(folder) / f"font-{path.stem.lower()}"
    target.mkdir(parents=True, exist_ok=True)
    for name, character, box in zip(FIGURES, characters, boxes):
        image = Image.new("L", (size, size), 0)
        corner = (size / 2 - (box[0] + box[2]) / 2, size * 0.95 - below)
        ImageDraw.Draw(image).text(corner, character, font=font, fill=255, anchor="ls")
        ink = np.asarray(image)
        # Everything that can't be reached from the corner lies inside the figure.
        empty = np.pad((ink < 110).astype(np.uint8), 1, constant_values=1)
        areas = cv2.connectedComponents(empty, connectivity=4)[1]
        inside = (areas != areas[0, 0])[1:-1, 1:-1].astype(np.uint8) * 255
        light = (1 - ink.astype(np.float32) / 255) * (1 if name[0] == "w" else 0.9)
        colors = [(light * 255).astype(np.uint8)] * 3
        piece = np.dstack([*colors, np.maximum(ink, inside)])
        piece = cv2.resize(piece, (192, 192), interpolation=cv2.INTER_AREA)
        cv2.imwrite(str(target / f"{name}.png"), piece)
