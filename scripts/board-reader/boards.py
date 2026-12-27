"""Draws chess boards as they look in screenshots of streams, together with the right answer.

Every board mixes piece sets, colours, marks, arrows, blur and compression at random, so that the
network has to learn what makes a knight a knight and not how one site draws it.
"""

import os

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

cv2.setNumThreads(1)

# Classes 1 to 12. Class 0 is an empty square.
PIECES = [side + piece for side in "wb" for piece in "pnbrqk"]
PIECE_SIZE = 96
BOARD_SIZE = 256
GREY = np.array([0.299, 0.587, 0.114], np.float32)

# Light and dark squares that chess sites use.
THEMES = [
    ("ebecd0", "739552"), ("f0d9b5", "b58863"), ("dee3e6", "8ca2ad"), ("ececd7", "4d6d92"),
    ("eeeed2", "769656"), ("f0f1f0", "8476ba"), ("dcdcdc", "aaaaaa"), ("ffffdd", "86a666"),
    ("e9edf0", "4b7399"), ("f0d8bf", "ba5546"), ("f5dbc3", "bb5746"), ("ede8de", "b98761"),
    ("c3c6be", "727b74"), ("d6d5d1", "4a4946"),
]  # fmt: skip
ARROW_COLORS = [(0.1, 0.95, 1), (0.28, 0.8, 0.6), (0, 0.8, 0.8), (0.6, 0.8, 0.8)]
# For the coordinates, from the folders of macOS and Windows.
FONT_FOLDERS = ["/System/Library/Fonts/Supplemental", "/System/Library/Fonts", "C:/Windows/Fonts"]
LABEL_FONTS = [
    "Arial.ttf", "Arial Bold.ttf", "Verdana.ttf", "Verdana Bold.ttf", "Georgia.ttf",
    "Times New Roman.ttf", "Trebuchet MS.ttf", "Tahoma.ttf", "Courier New Bold.ttf",
    "Helvetica.ttc", "Avenir.ttc", "arialbd.ttf", "verdanab.ttf", "times.ttf", "trebuc.ttf",
    "courbd.ttf", "segoeui.ttf", "seguisb.ttf", "calibri.ttf",
]  # fmt: skip


def load_sets(root):
    """Every folder in `root` that holds the twelve pieces as wp.png to bk.png."""
    sets = {}
    for name in sorted(os.listdir(root)):
        files = [f"{root}/{name}/{piece}.png" for piece in PIECES]
        if not all(map(os.path.isfile, files)):
            continue
        pieces = []
        for file in files:
            image = cv2.imread(file, cv2.IMREAD_UNCHANGED)
            if image.shape[2] == 3:
                image = np.dstack([image, np.full(image.shape[:2], 255, np.uint8)])
            image = cv2.cvtColor(image, cv2.COLOR_BGRA2RGBA)
            size = (PIECE_SIZE, PIECE_SIZE)
            image = cv2.resize(image, size, interpolation=cv2.INTER_AREA)
            pieces.append(image.astype(np.float32) / 255)
        sets[name] = pieces
    return sets


def load_labels():
    """Digits for coordinates and square numbers, a to h and the letters that mark a king, in fonts
    that come with the system."""
    paths = [f"{folder}/{name}" for name in LABEL_FONTS for folder in FONT_FOLDERS]
    files = [path for path in paths if os.path.isfile(path)]
    if not files:
        raise SystemExit("No fonts for the coordinates found: adapt load_labels to this system.")
    fonts = []
    for file in files:
        font = ImageFont.truetype(file, 48)
        labels = {}
        for character in "0123456789abcdefghKDQ":
            image = Image.new("L", (56, 64), 0)
            ImageDraw.Draw(image).text((28, 48), character, font=font, fill=255, anchor="ms")
            labels[character] = np.asarray(image, np.float32) / 255
        fonts.append(labels)
    return fonts


def hsv(hue, saturation, value):
    color = np.array([[[hue * 360, saturation, value]]], np.float32)
    return cv2.cvtColor(color, cv2.COLOR_HSV2RGB)[0, 0]


def brightness(color):
    return float(color @ GREY)


def grey(value):
    return np.full(3, value, np.float32)


def box(size):
    return np.ones((size, size), np.uint8)


def blend(image, mask, color, x=0, y=0):
    """Paints one colour, or a picture of the mask's size, wherever the mask says so."""
    height, width = mask.shape[:2]
    x0, y0 = max(x, 0), max(y, 0)
    x1, y1 = min(x + width, image.shape[1]), min(y + height, image.shape[0])
    if x1 <= x0 or y1 <= y0:
        return
    part = (slice(y0 - y, y1 - y), slice(x0 - x, x1 - x))
    target = image[y0:y1, x0:x1]
    target += ((color if np.ndim(color) == 1 else color[part]) - target) * mask[part][..., None]


def polygon(image, points, color, alpha):
    points = np.array(points, np.float32)
    x0, y0 = np.floor(points.min(0)).astype(int) - 1
    x1, y1 = np.ceil(points.max(0)).astype(int) + 2
    mask = np.zeros((y1 - y0, x1 - x0), np.uint8)
    corners = np.round((points - (x0, y0)) * 16).astype(np.int32)
    cv2.fillPoly(mask, [corners], 255, cv2.LINE_AA, 4)
    blend(image, mask.astype(np.float32) / 255 * alpha, color, x0, y0)


def circle(image, x, y, radius, line, color, alpha):
    """`line` is the width of the outline, or -1 for a filled circle."""
    half = int(radius + abs(line) + 3)
    mask = np.zeros((2 * half, 2 * half), np.uint8)
    cv2.circle(mask, (half * 16, half * 16), int(radius * 16), 255, int(line), cv2.LINE_AA, 4)
    blend(image, mask.astype(np.float32) / 255 * alpha, color, int(x) - half, int(y) - half)


def restyle(random, pieces):
    """A new look for a known set: other colours, outlines and weights, slightly bent shapes."""
    recolor, warp = random.random() < 0.6, random.random() < 0.7
    weight = random.choice([0, 0, 0, 1, -1])
    for _ in range(30):
        white = hsv(
            random.random(),
            random.random() ** 2 * 0.6,
            random.uniform(0.55, 1) if random.random() < 0.4 else random.uniform(0.8, 1),
        )
        black = hsv(
            random.random(),
            random.random() ** 2 * 0.9,
            random.uniform(0.02, 0.7) if random.random() < 0.4 else random.uniform(0.02, 0.4),
        )
        white, black = np.clip(white, 0, 1), np.clip(black, 0, 1)
        if brightness(white) - brightness(black) > 0.27:
            break
    white_lines = white * random.uniform(0, 0.75)
    black_lines = black + (np.ones(3, np.float32) * random.uniform(0.5, 1) - black) * (
        random.random() ** 0.8
    )
    # How black pieces show their details: as drawn, as a light line inside, not at all, or as the
    # white piece with its lines turned light.
    details = random.choice(["lines", "inner", "plain", "swapped"], p=[0.4, 0.3, 0.15, 0.15])
    outline, inner_line = int(random.integers(1, 4)), int(random.integers(2, 5))
    heavy = random.random() < 0.4
    widths = random.uniform(0.8, 1.22, (6, 5)) if random.random() < 0.6 else None
    heights = random.uniform(-0.09, 0.09, (6, 3)) if random.random() < 0.5 else None
    collars = {}
    if random.random() < 0.3:
        for kind in random.choice(6, random.integers(1, 4), replace=False):
            collars[int(kind)] = (
                random.uniform(0.3, 0.72),
                random.uniform(0.2, 0.42),
                random.uniform(0.03, 0.075),
            )
    plinth = None
    if random.random() < 0.2:
        plinth = (random.uniform(0.24, 0.42), random.uniform(0.04, 0.12))
    shade = random.uniform(0, 0.3) if random.random() < 0.5 else 0
    shade_direction = random.integers(0, 3)
    contrast = random.uniform(0.6, 1.7)
    rim = random.random() < 0.3
    rim_colors = [white * random.uniform(0, 0.6), black_lines]
    scale_x, scale_y = random.uniform(0.88, 1.1), random.uniform(0.88, 1.08)
    slant = random.normal(0, 0.03)
    phase, wave = random.uniform(0, 6.28, 4), random.uniform(0, 2.6, 2)
    rows, columns = np.mgrid[0:PIECE_SIZE, 0:PIECE_SIZE].astype(np.float32)
    middle = (PIECE_SIZE - 1) / 2
    u, v = (columns - middle) / middle, (rows - middle) / middle
    mirror_knight = random.random() < 0.2

    def add_bars(piece, index):
        """A collar around the neck, or a slab to stand on."""
        kind = index % 6
        bars = [collars[kind]] if kind in collars else []
        if plinth:
            bars.append((0.93 - plinth[1], plinth[0], plinth[1]))
        for top, half_width, height in bars:
            outer = np.zeros((PIECE_SIZE, PIECE_SIZE), np.uint8)
            start = (int((0.5 - half_width) * PIECE_SIZE), int(top * PIECE_SIZE))
            end = (int((0.5 + half_width) * PIECE_SIZE), int((top + height) * PIECE_SIZE))
            cv2.rectangle(outer, start, end, 255, -1)
            inner = np.zeros_like(outer)
            cv2.rectangle(inner, (start[0] + 3, start[1] + 2), (end[0] - 3, end[1] - 2), 255, -1)
            outer = (outer / 255.0).astype(np.float32)[..., None]
            inner = (inner / 255.0).astype(np.float32)[..., None]
            body = 1.0 if index < 6 else 0.05
            piece[..., :3] = piece[..., :3] * (1 - outer) + outer * (inner * body)
            piece[..., 3] = np.maximum(piece[..., 3], outer[..., 0])

    def paint(piece, index):
        """Redraws a piece in two colours, by how bright it was."""
        light = np.clip(piece[..., :3] @ GREY, 0, 1)
        alpha = piece[..., 3]
        solid = alpha > 0.5
        low, high = np.percentile(light[solid], [4, 96]) if solid.any() else (0, 1)
        light = np.clip((light - low) / max(high - low, 0.15), 0, 1) ** contrast
        if details != "lines":
            inside = cv2.erode(alpha, box(2 * outline + 1))
            deeper = cv2.erode(inside, box(2 * inner_line + 1))
            if details == "plain":
                light = light * 0 + (inside if index < 6 else 0)
            elif details == "inner" and index >= 6:
                kept = deeper if random.random() < 0.7 else 0
                light = np.maximum(np.clip(inside - deeper, 0, 1), light * kept)
            elif details == "swapped" and index >= 6:
                other = pieces[index - 6]
                piece[..., 3] = other[..., 3]
                other_light = np.clip(other[..., :3] @ GREY, 0, 1)
                light = (1 - other_light) * cv2.erode(piece[..., 3], box(3))
        if heavy and index >= 6:
            light = cv2.dilate(light.astype(np.float32), box(3))
        dark_end, light_end = (white_lines, white) if index < 6 else (black, black_lines)
        piece[..., :3] = dark_end + (light_end - dark_end) * light[..., None]

    def bend(piece, index):
        kind = index % 6
        down = v + 0
        if heights is not None:
            for k in range(3):
                down = down + heights[kind][k] * np.sin((k + 1) * np.pi * (v + 1) / 2)
        across = u
        if widths is not None:
            by_row = np.interp(v[:, 0], np.linspace(-1, 1, 5), widths[kind]).astype(np.float32)
            across = u / by_row[:, None]
        wave_x = wave[0] / middle * np.sin(v * 3.1 + phase[0] + index)
        wave_y = wave[1] / middle * np.sin(u * 3.1 + phase[1] + index)
        map_x = middle + middle * (across / scale_x + slant * v + wave_x)
        map_y = middle + middle * (down / scale_y + wave_y)
        if mirror_knight and kind == 1:
            map_x = PIECE_SIZE - 1 - map_x
        return cv2.remap(
            piece,
            map_x.astype(np.float32),
            map_y.astype(np.float32),
            cv2.INTER_LINEAR,
            borderValue=0,
        )

    result = []
    for index, piece in enumerate(pieces):
        piece = piece.copy()
        if weight < 0:
            piece = cv2.erode(piece, box(3))
        elif weight > 0:
            piece = np.dstack([piece[..., :3], cv2.dilate(piece[..., 3], box(3))])
        add_bars(piece, index)
        if recolor:
            paint(piece, index)
        if rim:
            edge = np.clip(piece[..., 3] - cv2.erode(piece[..., 3], box(5)), 0, 1)
            piece[..., :3] += (rim_colors[index // 6] - piece[..., :3]) * edge[..., None]
        if shade:
            slope = [u, v, (u + v) / 1.4][shade_direction]
            piece[..., :3] = np.clip(piece[..., :3] * (1 - shade * slope[..., None]), 0, 1)
        if warp or mirror_knight or widths is not None or heights is not None:
            piece = bend(piece, index)
        result.append(piece)
    return result


class Boards:
    """Draws from piece sets and positions. `augment` is off for sets that serve as a test."""

    LOOKS = 24

    def __init__(self, sets, positions, labels, augment=True):
        self.sets, self.names = sets, list(sets)
        self.positions, self.labels, self.augment = positions, labels, augment
        self.looks = []

    def any_set(self, random):
        return self.sets[self.names[random.integers(len(self.names))]]

    def new_look(self, random):
        pieces = self.any_set(random)
        if random.random() < 0.25:  # some kinds of pieces from another set
            other, swap = self.any_set(random), random.random(6) < 0.5
            pieces = [other[i] if swap[i % 6] else pieces[i] for i in range(12)]
        if random.random() < 0.35:  # tops on the bases of another set
            other, cuts = self.any_set(random), random.integers(34, 72, 6)
            rows = np.arange(PIECE_SIZE, dtype=np.float32)
            base = [np.clip((rows - cut) / 3 + 0.5, 0, 1)[:, None, None] for cut in cuts]
            pieces = [pieces[i] * (1 - base[i % 6]) + other[i] * base[i % 6] for i in range(12)]
        return restyle(random, pieces) if random.random() < 0.8 else pieces

    def look(self, random):
        """The pieces for one board. Making new looks is slow, so each one serves a few boards."""
        if not self.augment:
            return self.any_set(random)
        if len(self.looks) < self.LOOKS or random.random() < 0.34:
            if len(self.looks) >= self.LOOKS:
                self.looks.pop(int(random.integers(len(self.looks))))
            self.looks.append(self.new_look(random))
        return self.looks[random.integers(len(self.looks))]

    @staticmethod
    def surface(random, size, square):
        """An empty board, and its two colours."""
        if random.random() < 0.45:
            theme = THEMES[random.integers(len(THEMES))]
            light, dark = [
                np.array([int(color[i : i + 2], 16) for i in (0, 2, 4)], np.float32) / 255
                for color in theme
            ]
            light = np.clip(light + random.normal(0, 0.02, 3), 0, 1)
            dark = np.clip(dark + random.normal(0, 0.02, 3), 0, 1)
        else:
            hue = random.random()
            dark = hsv(hue, random.uniform(0, 0.75), random.uniform(0.15, 0.8))
            for _ in range(20):
                light = hsv(
                    hue if random.random() < 0.6 else random.random(),
                    random.random() ** 1.5 * 0.6,
                    random.uniform(0.4, 1),
                )
                if brightness(light) - brightness(dark) > 0.1:
                    break
            else:
                light = np.clip(dark + 0.3, 0, 1)
        steps = np.arange(size) // square
        is_dark = (np.add.outer(steps, steps) % 2).astype(np.float32)[..., None]
        image = (light * (1 - is_dark) + dark * is_dark).astype(np.float32)
        if random.random() < 0.35:  # wood, marble or felt
            stretch = random.choice([1, 1, 6, 14])
            height = max(2, size // int(random.integers(2, 9)))
            width = max(2, size // (int(random.integers(2, 9)) * int(stretch)))
            grain = random.normal(0, 1, (height, width)).astype(np.float32)
            if random.random() < 0.3:
                grain = grain.T
            grain = cv2.resize(grain, (size, size), interpolation=cv2.INTER_CUBIC)
            strength = random.uniform(0.02, 0.12) if random.random() < 0.7 else random.uniform(0.1, 0.3)
            image = image * (1 + strength * grain[..., None])
        if random.random() < 0.15:  # light from above or below
            slope = np.linspace(-1, 1, size, dtype=np.float32)[:, None, None]
            image = image * (1 + random.uniform(-0.25, 0.25) * slope)
        if random.random() < 0.08:  # lines between the squares
            line = np.arange(size) % square < max(1, square // 24)
            image[line] *= 0.6
            image[:, line] *= 0.6
        return np.clip(image, 0, 1), (light, dark)

    def position(self, random):
        """What stands on each square, and the two squares of the last move."""
        row = self.positions[random.integers(len(self.positions))]
        squares, start, end = row[:64].copy(), int(row[64]), int(row[65])
        if random.random() >= 0.6:  # any piece anywhere, so that no square suggests its piece
            filled = random.random(64) < random.uniform(0.05, 0.75)
            squares = np.where(filled, random.integers(1, 13, 64), 0).astype(np.uint8)
            start, end = random.integers(0, 64, 2)
        return squares, start, end

    def draw(self, random):
        """One sharp board with a margin of a square all around."""
        square = int(np.exp(random.uniform(np.log(18), np.log(72))))
        size, margin = 8 * square, square
        squares, start, end = self.position(random)
        black_below = random.random() < 0.5
        if black_below:
            squares, start, end = squares[::-1], 63 - start, 63 - end
        whole = np.empty((size + 2 * margin, size + 2 * margin, 3), np.float32)
        whole[:] = hsv(random.random(), random.random() * 0.3, random.random())
        image, colors = self.surface(random, size, square)

        def corner(index):
            return index % 8 * square, index // 8 * square

        def middle(index):
            x, y = index % 8 + 0.5, index // 8 + 0.5
            return np.array([margin + x * square, margin + y * square])

        moved = np.zeros(64, np.float32)
        if random.random() < 0.75 and start != end:
            self.mark_last_move(random, image, square, [start, end], corner, moved)
        self.mark_squares(random, image, square, corner, moved)
        labelled = random.random() < 0.75
        if labelled:
            self.write_coordinates(random, image, square, colors, black_below)
        pieces = self.look(random)
        whole[margin : margin + size, margin : margin + size] = image
        self.place_pieces(random, whole, square, squares, pieces, corner, margin)
        self.draw_over(random, whole, square, squares, middle, margin)
        hidden = np.zeros(64, np.float32)
        if self.augment and random.random() < 0.35:
            covered = self.cover(random, whole, square, margin)[margin:-margin, margin:-margin]
            share = covered.reshape(8, square, 8, square).mean((1, 3)).reshape(64)
            hidden = (share > 0.5).astype(np.float32)
        return whole, squares, moved, hidden, black_below, labelled, square, margin

    @staticmethod
    def mark_last_move(random, image, square, move, corner, moved):
        color = [
            hsv(random.uniform(0.12, 0.2), random.uniform(0.6, 1), 1),
            hsv(random.uniform(0.2, 0.34), 1, random.uniform(0.6, 0.85)),
            hsv(random.uniform(0.5, 0.64), random.uniform(0.4, 1), 1),
            hsv(random.uniform(0.1, 0.85), random.uniform(0.4, 1), random.uniform(0.5, 1)),
        ][random.choice(4, p=[0.42, 0.22, 0.2, 0.16])]
        alpha, only_outline = random.uniform(0.33, 0.8), random.random() < 0.1
        alike = random.random() < 0.85
        for step, index in enumerate(move):
            moved[index] = 1
            mask = np.ones((square, square), np.float32)
            if only_outline:
                line = max(1, square // 12)
                mask[line:-line, line:-line] = random.uniform(0, 0.35)
            blend(image, mask * (alpha if alike or step else alpha * 0.7), color, *corner(index))

    @staticmethod
    def mark_squares(random, image, square, corner, moved):
        """Marked squares and checks, which are not the last move."""
        for _ in range(random.choice([0, 0, 0, 1, 2, 5])):
            index = int(random.integers(64))
            if moved[index]:
                continue
            red = hsv(
                random.choice([0, 0.02, 0.97, 0.08]),
                random.uniform(0.6, 0.9),
                random.uniform(0.75, 1),
            )
            if random.random() < 0.5:
                mask = np.full((square, square), random.uniform(0.4, 0.85), np.float32)
            else:
                rows, columns = np.mgrid[0:square, 0:square]
                distance = np.hypot(columns - square / 2, rows - square / 2) / (square / 2)
                mask = np.clip(1.25 - distance, 0, 1).astype(np.float32)
            blend(image, mask, red, *corner(index))

    def write_coordinates(self, random, image, square, colors, black_below):
        size = 8 * square
        labels = self.labels[random.integers(len(self.labels))]
        height = max(5, int(square * random.uniform(0.18, 0.32)))
        width = max(4, int(height * 0.875))
        left, letters = random.random() < 0.7, random.random() < 0.93
        square_colors = random.random() < 0.85
        tint = grey(random.choice([0.0, 1.0]))
        pad = int(square * random.uniform(0.0, 0.06))

        def write(character, x, y, on_dark):
            color = colors[0 if on_dark else 1] if square_colors else tint
            mask = cv2.resize(labels[character], (width, height), interpolation=cv2.INTER_AREA)
            blend(image, mask * 0.95, color, x, y)

        for k in range(8):
            rank = str(k + 1 if black_below else 8 - k)
            file = "abcdefgh"[7 - k if black_below else k]
            odd = k % 2 == 1
            write(rank, pad if left else size - width - pad, k * square + pad, odd == left)
            if letters:
                x = k * square + (square - width - pad if left else pad)
                write(file, x, size - height - pad // 2, not odd)

    def place_pieces(self, random, image, square, squares, pieces, corner, margin):
        if self.augment:
            scale = random.uniform(0.78, 1.06)
        else:
            scale = random.choice([1, 1, 0.95, 0.9])
        size = max(6, round(square * scale))
        shift_x = shift_y = 0
        if self.augment:
            shift_x = random.normal(0, 0.02) * square
            shift_y = random.normal(0, 0.025) * square
        small = [cv2.resize(p, (size, size), interpolation=cv2.INTER_AREA) for p in pieces]
        offset = (square - size) / 2
        shadow = random.uniform(0.15, 0.5) if self.augment and random.random() < 0.2 else 0
        dragged = int(random.integers(64)) if random.random() < 0.06 else -1
        for index in range(64):
            if not squares[index]:
                continue
            x, y = corner(index)
            x = round(margin + x + offset + shift_x)
            y = round(margin + y + offset + shift_y)
            piece = small[squares[index] - 1]
            if index == dragged:
                x += int(random.normal(0, 0.15) * square)
                y += int(random.normal(0, 0.15) * square)
            if shadow:
                away = max(1, square // 25)
                blend(image, cv2.blur(piece[..., 3], (3, 3)) * shadow, grey(0), x + away, y + away)
            blend(image, piece[..., 3], piece[..., :3], x, y)

    @staticmethod
    def draw_over(random, image, square, squares, middle, margin):
        """Whatever sites and viewers put on top of the pieces."""
        if random.random() < 0.15:  # where a picked-up piece may go
            color = grey(random.choice([0.0, 0.2, 0.4]))
            alpha = random.uniform(0.12, 0.5)
            for index in random.choice(64, random.integers(1, 12), replace=False):
                if squares[index]:
                    line = max(1, square * 0.08)
                    circle(image, *middle(index), square * 0.45, line, color, alpha)
                else:
                    radius = square * random.uniform(0.13, 0.19)
                    circle(image, *middle(index), radius, -1, color, alpha)
        if random.random() < 0.4:  # arrows and circles
            for _ in range(random.choice([1, 1, 2, 3, 5])):
                start, end = random.integers(0, 64, 2)
                tail, tip = middle(start), middle(end)
                any_color = (random.random(), 0.8, 0.9)
                color = hsv(*[*ARROW_COLORS, any_color][random.integers(5)])
                alpha = random.uniform(0.4, 0.95)
                if start == end or random.random() < 0.15:
                    circle(image, *tail, square * 0.46, max(1, square * 0.06), color, alpha)
                    continue
                along = (tip - tail) / np.linalg.norm(tip - tail)
                side = np.array([-along[1], along[0]])
                shaft = square * random.uniform(0.07, 0.14)
                head = square * random.uniform(0.3, 0.45)
                wide = square * random.uniform(0.2, 0.3)
                tail = tail + along * square * random.uniform(0, 0.4)
                neck = tip - along * head
                points = [
                    tail + side * shaft, neck + side * shaft, neck + side * wide, tip,
                    neck - side * wide, neck - side * shaft, tail - side * shaft,
                ]  # fmt: skip
                polygon(image, points, color, alpha)
        if random.random() < 0.2:  # badges for a good or bad move, or the result
            for index in random.choice(64, random.integers(1, 3), replace=False):
                x, y = middle(index)
                radius = square * random.uniform(0.14, 0.24)
                x += square * 0.5 - radius * random.uniform(0, 1)
                y -= square * 0.5 - radius * random.uniform(0, 1)
                color = hsv(random.random(), random.uniform(0, 0.9), random.uniform(0.4, 1))
                circle(image, x, y, radius, -1, color, 1)
                mark = [(-0.2, -0.6), (0.2, -0.6), (0.15, 0.5), (-0.15, 0.5)]
                points = [(x + dx * radius, y + dy * radius) for dx, dy in mark]
                polygon(image, points, grey(1), 1)
        if random.random() < 0.12:  # the mouse pointer
            x, y = margin + random.uniform(0, 8 * square, 2)
            size = square * random.uniform(0.25, 0.55)
            pointer = np.array(
                [(0, 0), (0, 1), (0.27, 0.75), (0.45, 1.15), (0.62, 1.07), (0.44, 0.69), (0.75, 0.69)]
            )
            border, fill = random.choice([0.0, 1.0]), random.choice([0.0, 1.0])
            edge = pointer * size * 1.12 + (x - size * 0.05, y - size * 0.07)
            polygon(image, edge, grey(border), 1)
            polygon(image, pointer * size + (x, y), grey(fill), 1)

    @staticmethod
    def cover(random, image, square, margin):
        """
        Something solid over the board: an emote, an alert, or a corner of the camera's picture.
        Returns how much it hides of every pixel.
        """
        hides = np.zeros(image.shape[:2], np.float32)
        for _ in range(random.choice([1, 1, 2, 3, 5])):
            width, height = square * np.exp(random.uniform(np.log(0.45), np.log(1.6), 2))
            if random.random() < 0.5:
                height = width
            if random.random() < 0.15:
                width, height = square * random.uniform(1.5, 3.5, 2)
            x, y = margin + random.uniform(0, 8 * square, 2)
            if random.random() < 0.6:  # over the middle of a square, where it hides the most
                x, y = [margin + ((v - margin) // square + 0.5) * square for v in (x, y)]
                x, y = np.array([x, y]) + random.normal(0, 0.08, 2) * square
            width, height = max(3, round(width)), max(3, round(height))
            mask = np.zeros((height, width), np.uint8)
            if random.random() < 0.5:
                middle, axes = (width * 8 - 8, height * 8 - 8), (width * 8 - 8, height * 8 - 8)
                cv2.ellipse(mask, middle, axes, 0, 0, 360, 255, -1, cv2.LINE_AA, 4)
            else:
                mask[:] = 255
            color = hsv(random.random(), random.random(), random.random())
            if random.random() < 0.6:  # a picture, not one colour
                rough = random.normal(0, random.uniform(0.05, 0.35), (*random.integers(2, 12, 2), 3))
                spots = cv2.resize(
                    rough.astype(np.float32), (width, height), interpolation=cv2.INTER_CUBIC
                )
                color = np.clip(color + spots, 0, 1)
            solid = mask.astype(np.float32) / 255 * random.choice([1, 1, 1, 0.9])
            left, top = int(x - width / 2), int(y - height / 2)
            blend(image, solid, color, left, top)
            blend(hides[..., None], solid, np.ones(1, np.float32), left, top)
        return hides

    def sample(self, random):
        """A board as a screenshot shows it, cut out as the app would, and the answers for it."""
        image, squares, moved, hidden, black_below, labelled, square, margin = self.draw(random)
        size = 8 * square
        if random.random() < 0.3:  # another screen, or a stream with its own colours
            image = (image - 0.5) * random.uniform(0.6, 1.2) + 0.5 + random.uniform(-0.15, 0.1)
            tint = random.uniform(0.8, 1.1, 3 if random.random() < 0.4 else 1)
            image = np.clip(image, 0, 1) * tint.astype(np.float32)
        if random.random() < 0.35:
            blur = random.uniform(0.3, max(0.35, square * 0.035))
            image = cv2.GaussianBlur(image, (0, 0), blur)
        if random.random() < 0.25:
            strength = random.uniform(0.005, 0.035)
            image = image + random.normal(0, strength, image.shape).astype(np.float32)
        image = (np.clip(image, 0, 1) * 255).astype(np.uint8)
        if random.random() < 0.75:  # compressed as a video, then perhaps again as a picture
            for _ in range(random.integers(1, 3)):
                quality = int(random.uniform(22, 95))
                data = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, quality])[1]
                image = cv2.imdecode(data, 1)
        if random.random() < 0.2:
            zoom = random.uniform(0.6, 1.5)
            image = cv2.resize(image, None, fx=zoom, fy=zoom, interpolation=cv2.INTER_LINEAR)
            square, margin, size = square * zoom, margin * zoom, size * zoom
        # The app finds a board's edges to within a few hundredths of a square.
        left, top, right, bottom = random.normal(0, 0.025, 4) * square
        if random.random() < 0.25:  # cut off a little inside the board
            x0, y0 = int(np.ceil(margin + abs(left))), int(np.ceil(margin + abs(top)))
            x1 = int(np.floor(margin + size - abs(right)))
            y1 = int(np.floor(margin + size - abs(bottom)))
            beyond = (y0, image.shape[0] - y1, x0, image.shape[1] - x1)
            image = cv2.copyMakeBorder(image[y0:y1, x0:x1], *beyond, cv2.BORDER_REPLICATE)
            left = top = right = bottom = 0
        x0, y0 = int(round(margin + left)), int(round(margin + top))
        x1, y1 = int(round(margin + size + right)), int(round(margin + size + bottom))
        smooth = cv2.INTER_AREA if x1 - x0 > BOARD_SIZE else cv2.INTER_LINEAR
        image = cv2.resize(image[y0:y1, x0:x1], (BOARD_SIZE, BOARD_SIZE), interpolation=smooth)
        marks = [part.astype(np.uint8) for part in (moved, hidden)]
        return image, squares, *marks, np.uint8(black_below), np.uint8(labelled)
