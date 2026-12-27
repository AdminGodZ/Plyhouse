"""Draws checkers boards as they look in screenshots of streams, together with the right answer.

Checkers sites agree on much less than chess sites: pieces are flat, ringed, grooved or wooden, and
a king wears a crown, a letter, a star or a second piece. So every look is made up here, and the
network has to learn what sets a king apart from the men around it.
"""

import os

import cv2
import numpy as np
from boards import Boards, blend, box, brightness, circle, grey, hsv

# Classes 1 to 4. Class 0 is an empty square.
PIECES = ["bm", "bk", "wm", "wk"]
PIECE_SIZE = 96
# A drawn piece spans more than its square, so that a second piece and a shadow fit.
SPAN = 1.3
FINE = 2 * PIECE_SIZE  # drawn at twice the size, then shrunk
UNIT = FINE / SPAN  # a square's width in the fine drawing

# Dark and light pieces as sites pair them. The darker ones play Black.
PAIRS = [
    ("1c1c1c", "f2f2f2"), ("202020", "c8201f"), ("111111", "e23b2e"), ("b3201c", "f4f0e6"),
    ("d02a2a", "fafafa"), ("4a2c1a", "ecd9b0"), ("5b3420", "e2b77c"), ("2b2b2b", "f0e3c4"),
    ("7c2d12", "f3d9a4"), ("1f1f24", "f0c860"), ("1d3f8f", "f2f2f2"), ("9c1c1c", "f1c232"),
    ("2d2d2d", "9a9a9a"), ("14532d", "f3f3e8"), ("3a2314", "c98d4f"), ("8b1a1a", "e8a33d"),
    ("b8892f", "c8ccd0"), ("d9463f", "5aa9e6"), ("e07a2f", "f3e3c3"), ("a23bd0", "f39a34"),
    ("c8281f", "3f86d8"), ("3f7fae", "f07068"), ("e0559a", "58c0f0"), ("a8763a", "d8b880"),
]  # fmt: skip
# Gold plays Black against silver: about as bright, but the one with more color.
METALS = [
    ("c9a040", "c9ccd0"), ("d2aa4a", "d8d8d8"), ("b98a3a", "e2e4e6"), ("c65f22", "ead98c"),
    ("b87333", "d6d6d6"), ("a8752e", "d9bd6a"), ("6f7378", "d4b04c"), ("caa85a", "f1ead2"),
]  # fmt: skip
# Light and dark squares of checkers boards, beside the random ones.
THEMES = [
    ("e8d0a0", "8a5a2b"), ("f3ead2", "2f7d4f"), ("d42020", "101010"), ("ffffff", "9a9a9a"),
    ("e0c080", "5c2e12"), ("f2f2f2", "151515"), ("eeeed2", "769656"), ("f0d9b5", "b58863"),
    ("ffffff", "aac8ea"), ("d9c7a0", "4a4a4a"), ("f0c890", "c87830"), ("e8e8e8", "2c4a63"),
    ("c89058", "7a4a22"), ("f5e6c8", "b03a2e"),
]  # fmt: skip


def color_of(text):
    return np.array([int(text[i : i + 2], 16) for i in (0, 2, 4)], np.float32) / 255


def load_piece(file):
    image = cv2.imread(file, cv2.IMREAD_UNCHANGED)
    if image.shape[2] == 3:
        image = np.dstack([image, np.full(image.shape[:2], 255, np.uint8)])
    image = cv2.cvtColor(image, cv2.COLOR_BGRA2RGBA)
    image = cv2.resize(image, (PIECE_SIZE, PIECE_SIZE), interpolation=cv2.INTER_AREA)
    return image.astype(np.float32) / 255


def load_checkers_sets(root):
    """Every folder in `root` that holds bm.png, bk.png, wm.png and wk.png, each a square wide."""
    names = sorted(name for name in os.listdir(root) if os.path.isfile(f"{root}/{name}/bk.png"))
    return {name: [load_piece(f"{root}/{name}/{piece}.png") for piece in PIECES] for name in names}


def load_emblems(root):
    """The outlines of kings and queens from chess sets: many sites put one on a disc as a crown."""
    emblems = []
    for name in sorted(os.listdir(root)):
        for piece in ("wk", "wq", "bk", "bq"):
            file = f"{root}/{name}/{piece}.png"
            if os.path.isfile(file):
                piece = load_piece(file)
                rows, columns = np.nonzero(piece[..., 3] > 0.3)
                cut = piece[rows.min() : rows.max() + 1, columns.min() : columns.max() + 1]
                lines = cut[..., 3] * np.clip(cut[..., :3].mean(2) * 1.2, 0, 1)
                emblems.append((cut[..., 3], lines))
    return emblems


# Drawing on a fine canvas. Coordinates and sizes are in squares, from the middle of the piece.
def points_of(points):
    return np.round((np.array(points) * UNIT + FINE / 2) * 16).astype(np.int32)


def ellipse(x, y, width, height):
    mask = np.zeros((FINE, FINE), np.uint8)
    middle = tuple(int(v) for v in points_of([x, y]))
    axes = (max(1, int(width * UNIT * 16)), max(1, int(height * UNIT * 16)))
    cv2.ellipse(mask, middle, axes, 0, 0, 360, 255, -1, cv2.LINE_AA, 4)
    return mask.astype(np.float32) / 255


def shape(outlines):
    mask = np.zeros((FINE, FINE), np.uint8)
    for outline in outlines:
        cv2.fillPoly(mask, [points_of(outline)], 255, cv2.LINE_AA, 4)
    return mask.astype(np.float32) / 255


def star(tips, inner, turn=0.0):
    angles = np.arange(2 * tips) * np.pi / tips - np.pi / 2 + turn
    radii = np.where(np.arange(2 * tips) % 2, inner, 1.0)
    return np.stack([np.cos(angles) * radii, np.sin(angles) * radii], 1)


def crown(random, size):
    """One of endlessly many crowns, `size` squares from the middle to a side."""
    spikes = int(random.choice([3, 3, 3, 4, 5, 5, 5, 7]))
    foot = random.uniform(0.6, 1)
    outer, inner = -random.uniform(0.15, 0.75), -random.uniform(0.45, 0.95)
    valley, bottom = random.uniform(-0.25, 0.25), random.uniform(0.4, 0.75)
    if valley - max(outer, inner) < 0.25:
        valley = max(outer, inner) + 0.25
    tips = np.linspace(-1, 1, spikes)
    heights = outer + (inner - outer) * (1 - np.abs(tips) ** random.uniform(0.7, 2))
    points = []
    for i, (x, y) in enumerate(zip(tips, heights)):
        points.append((x, y))
        if i < spikes - 1:
            points.append(((x + tips[i + 1]) / 2 * random.uniform(0.85, 1), valley))
    parts = [np.array([*points, (foot, bottom), (-foot, bottom)])]
    if random.random() < 0.5:  # a band below, with or without a gap
        gap, height = random.choice([0, 0.07, 0.12]), random.uniform(0.08, 0.22)
        top = bottom + gap
        parts.append(np.array([(-foot, top), (foot, top), (foot, top + height), (-foot, top + height)]))
    stretch = np.array([size, size * random.uniform(0.7, 1.1)])
    mask = shape([part * stretch for part in parts])
    if random.random() < 0.45:  # balls on the tips
        ball = random.uniform(0.09, 0.18) * size
        for x, y in zip(tips, heights):
            mask = np.maximum(mask, ellipse(*(np.array([x, y]) * stretch), ball, ball))
    if random.random() < 0.2:  # only its outline
        width = max(3, int(size * UNIT * random.uniform(0.12, 0.22)) | 1)
        mask = np.clip(mask - cv2.erode(mask, box(width)), 0, 1)
    elif random.random() < 0.15:  # jewels
        for x in (-0.5, 0, 0.5):
            jewel = random.uniform(0.07, 0.12) * size
            mask = mask * (1 - ellipse(x * foot * size, bottom * 0.6 * stretch[1], jewel, jewel))
    return mask


def place_mask(small, size, stretch=True):
    """Centers a mask on the canvas, `size` squares from the middle to its longer side."""
    height, width = small.shape
    scale = 2 * size * UNIT / max(height, width)
    small = cv2.resize(small, None, fx=scale, fy=scale, interpolation=cv2.INTER_LINEAR)
    small = small[:FINE, :FINE]
    mask = np.zeros((FINE, FINE), np.float32)
    y, x = (FINE - small.shape[0]) // 2, (FINE - small.shape[1]) // 2
    mask[y : y + small.shape[0], x : x + small.shape[1]] = small
    return mask


class Look:
    """The four pieces of one made-up set."""

    def __init__(self, random, emblems, letters):
        self.random, self.emblems, self.letters = random, emblems, letters
        chance = random.random
        self.radius = random.uniform(0.32, 0.48)
        # Seen a little from the front, a piece is an oval with an edge below.
        self.flat = random.uniform(0.45, 0.8) if chance() < 0.14 else 1
        self.thick = random.uniform(0.03, 0.13) if chance() < 0.35 else 0
        if self.flat < 1:
            self.thick = random.uniform(0.08, 0.22)
        self.outline = random.uniform(0.01, 0.05) if chance() < 0.4 else 0
        self.outline_shade = random.uniform(0, 0.8) if chance() < 0.75 else random.uniform(1.3, 2)
        if chance() < 0.08:  # a disc set in a wide black ring
            self.radius = min(self.radius, 0.42)
            self.outline, self.outline_shade = random.uniform(0.05, 0.09), random.uniform(0, 0.2)
        self.outlined_side = chance() < 0.5
        self.lumps = None
        if chance() < 0.07:  # hearts, gears, animals: whatever is no circle
            corners = int(random.integers(5, 13))
            self.lumps = star(corners, random.uniform(0.75, 0.95))
            if chance() < 0.5:
                angles = np.linspace(0, 2 * np.pi, 48, endpoint=False)
                waves = [random.uniform(0, 0.24 / k) * np.cos(k * angles + random.uniform(0, 6.3))
                         for k in (1, 2, 3)]  # fmt: skip
                far = np.clip(0.85 + sum(waves), 0.35, 1.1)
                self.lumps = np.stack([np.cos(angles) * far, np.sin(angles) * far], 1)
        self.metal = random.uniform(0.15, 0.6) if chance() < 0.12 else 0
        self.metal_turns = int(random.integers(2, 5))
        self.pixels = int(random.integers(14, 28)) if chance() < 0.025 else 0
        self.rings = self.make_rings() if chance() < 0.62 else []
        self.ticks = int(random.integers(16, 60)) if chance() < 0.12 else 0
        self.gradient = random.uniform(-0.35, 0.35) if chance() < 0.45 else 0
        self.bulge = random.uniform(-0.3, 0.3) if chance() < 0.4 else 0
        self.gloss = random.uniform(0.1, 0.6) if chance() < 0.25 else 0
        self.gloss_at = (random.uniform(-0.15, 0.15), -random.uniform(0.1, 0.25))
        self.grain = random.uniform(0.03, 0.12) if chance() < 0.25 else 0
        self.shadow = random.uniform(0.15, 0.6) if chance() < 0.55 else 0
        self.shadow_at = (random.normal(0, 0.02), random.uniform(0, 0.07))
        self.shadow_blur = random.uniform(0.01, 0.06)
        self.pick_colors()
        self.pick_king()
        self.pick_men()

    def make_rings(self):
        random, rings = self.random, []
        at = random.uniform(0.75, 0.95)
        while at > 0.12 and len(rings) < random.choice([1, 2, 3, 5]):
            width = random.uniform(0.03, 0.16)
            # A groove is dark on one side and light on the other, as if it were cut in.
            rings.append((at, width, random.uniform(-0.45, 0.45), random.random() < 0.5))
            at -= width + random.uniform(0.04, 0.35)
        return rings

    def pick_colors(self):
        random = self.random
        metal = random.random() < (0.6 if self.metal else 0.04)
        pairs = METALS if metal else PAIRS
        apart = -0.05 if metal else 0.12 if random.random() < 0.8 else 0.04
        for _ in range(50):
            if metal or random.random() < 0.55:
                dark, light = [color_of(c) for c in pairs[random.integers(len(pairs))]]
                spread = 0.025 if metal else 0.05
                dark = np.clip(dark + random.normal(0, spread, 3), 0, 1)
                light = np.clip(light + random.normal(0, spread, 3), 0, 1)
            else:
                dark = hsv(random.random(), random.random(), random.uniform(0.05, 0.9))
                light = hsv(random.random(), random.random() ** 1.5, random.uniform(0.4, 1))
            if brightness(light) - brightness(dark) > apart:
                break
        self.faces = [dark.astype(np.float32), light.astype(np.float32)]
        # Some sets color only the rim, and all pieces share a face.
        self.shared = None
        if random.random() < 0.03:
            self.shared = hsv(random.random(), random.random() * 0.5, random.random())

    def pick_king(self):
        random = self.random
        kinds = ["crown", "emblem", "letter", "star", "stack", "center"]
        self.king = str(random.choice(kinds, p=[0.48, 0.17, 0.05, 0.1, 0.16, 0.04]))
        size = random.uniform(0.3, 0.85) if random.random() < 0.75 else random.uniform(0.5, 0.75)
        size = max(size, 0.4) if self.radius < 0.4 else size
        if self.flat < 1 and random.random() < 0.4:
            self.king = "stack"
        self.mark = None
        if self.king == "crown":
            self.mark = crown(random, size * self.radius)
        elif self.king == "emblem":
            silhouette, lines = self.emblems[random.integers(len(self.emblems))]
            self.mark = place_mask(silhouette if random.random() < 0.6 else lines, size * self.radius)
        elif self.king == "letter":
            font = self.letters[random.integers(len(self.letters))]
            self.mark = place_mask(font[str(random.choice(list("KKKDQ")))], size * self.radius * 1.2)
        elif self.king == "star":
            points = star(int(random.choice([5, 5, 5, 6, 8])), random.uniform(0.38, 0.6))
            self.mark = shape([points * size * self.radius])
        elif self.king == "center":
            middle = random.uniform(0.3, 0.6) * self.radius
            self.mark = ellipse(0, 0, middle, middle)
            if random.random() < 0.6:  # a ring, like a target
                hole = middle * random.uniform(0.25, 0.8)
                self.mark = self.mark * (1 - ellipse(0, 0, hole, hole))
        if self.king in ("star", "emblem") and random.random() < 0.3:
            width = max(3, int(size * self.radius * UNIT * random.uniform(0.1, 0.25)) | 1)
            self.mark = np.clip(cv2.dilate(self.mark, box(width)) - cv2.erode(self.mark, box(3)), 0, 1)
        self.stack = (random.normal(0, 0.02), -random.uniform(0.07, 0.2))
        if self.flat < 1:
            self.stack = (random.normal(0, 0.01), -self.thick * random.uniform(0.9, 1.4))
        if self.king != "stack" and random.random() < 0.1:
            self.king += " stack"  # a second piece, and a crown on top
        # The mark is painted in a color of its own, or cut into the piece.
        self.paint = str(random.choice(["gold", "contrast", "shade", "other", "white"],
                                       p=[0.3, 0.22, 0.28, 0.1, 0.1]))  # fmt: skip
        if self.king.startswith("center"):
            self.paint = str(random.choice(["gold", "other", "contrast"]))
        self.depth = random.uniform(0.16, 0.6)
        self.gold = hsv(random.uniform(0.1, 0.16), random.uniform(0.4, 1), random.uniform(0.75, 1))
        self.any_color = hsv(random.random(), random.random(), random.random())
        self.edge = random.uniform(0.01, 0.04) if random.random() < 0.3 else 0
        self.clear_face = random.random() < 0.35  # a king without the rings of a man
        self.gold_face = self.king.startswith("crown") and random.random() < 0.08
        # A man can be a pile of two already, or look like one. Then a king is higher or crowned.
        self.discs = 2 if random.random() < (0.12 if self.king == "stack" else 0.05) else 1

    def pick_men(self):
        """What the men wear, if anything: never the mark of a king, unless kings are golden."""
        random, self.badge, self.badge_depth = self.random, None, random_sign(self.random, 0.1, 0.45)
        kind, size = random.random(), random.uniform(0.25, 0.75) * self.radius
        # Some men wear theirs as boldly as others wear a crown.
        self.badge_color = None
        bold = random.random() < 0.45
        if self.gold_face and random.random() < 0.6:
            self.badge = crown(random, size)
        elif kind < 0.06 and "star" not in self.king:
            self.badge = shape([star(int(random.integers(4, 9)), random.uniform(0.35, 0.7)) * size])
        elif kind < 0.1:  # petals or sectors
            count, wide = int(random.integers(3, 9)), random.uniform(0.2, 0.8)
            angles = np.arange(count) * 2 * np.pi / count
            half = np.pi / count * wide
            wedge = [[(0, 0), *[(np.cos(a + t) * size, np.sin(a + t) * size) for t in (-half, 0, half)]]
                     for a in angles]  # fmt: skip
            self.badge = shape(wedge)
        elif kind < 0.16:  # a flower, a logo, crumbs
            spots = random.uniform(-0.6, 0.6, (int(random.integers(2, 6)), 2)) * size
            self.badge = np.zeros((FINE, FINE), np.float32)
            for x, y in spots:
                dot = random.uniform(0.1, 0.3) * size
                for side in (x, -x):
                    self.badge = np.maximum(self.badge, ellipse(side, y, dot, dot))
        elif kind < 0.2:  # a face, of a person or an animal
            size = max(size, 0.5 * self.radius)
            eye, apart, high = random.uniform(0.08, 0.2), random.uniform(0.25, 0.5), random.uniform(0, 0.35)
            self.badge = np.zeros((FINE, FINE), np.float32)
            for side in (-1, 1):
                at = side * apart * size, -high * size
                self.badge = np.maximum(self.badge, ellipse(*at, eye * size, eye * size * 1.3))
            wide, tall = random.uniform(0.2, 0.55) * size, random.uniform(0.1, 0.35) * size
            low = random.uniform(0.3, 0.55) * size
            mouth = ellipse(0, low, wide, tall)
            if random.random() < 0.6:  # a smile
                mouth = mouth * (1 - ellipse(0, low - tall * 0.8, wide * 1.2, tall))
            self.badge = np.maximum(self.badge, mouth)
        elif kind < 0.32 and not self.king.startswith("center"):  # rings, like a target
            self.badge, at, bold = np.zeros((FINE, FINE), np.float32), random.uniform(0.6, 0.95), True
            width = random.uniform(0.03, 0.15)
            while at > width:
                ring = [ellipse(0, 0, far * self.radius, far * self.radius) for far in (at, at - width)]
                self.badge = np.maximum(self.badge, ring[0] * (1 - ring[1]))
                at -= width * random.uniform(2, 4)
            if random.random() < 0.3:
                self.badge = np.maximum(self.badge, ellipse(0, 0, 0.08, 0.08))
        # Most of a man keeps the color of its side, or a black one would look like a white one.
        inside = ellipse(0, 0, self.radius, self.radius) > 0.5
        if self.badge is not None and self.badge[inside].mean() > 0.35:
            bold = False
        if bold and self.badge is not None:
            self.badge_color = str(random.choice(["contrast", "shade", "other", "white"]))
        often = 0.75 if self.badge_color else 0.3
        self.kings_keep_badge = random.random() < often and not self.gold_face
        if self.king != "stack" and random.random() < 0.6:
            self.kings_keep_badge = False

    def disc(self, x, y, grow=0.0):
        radius = self.radius + grow
        if self.lumps is None:
            return ellipse(x, y, radius, radius * self.flat)
        return shape([self.lumps * (radius, radius * self.flat) + (x, y)])

    def body(self, canvas, face, x, y, plain):
        """One disc, `face` colored, with its middle at x and y."""

        def paint(mask, color):
            blend(canvas, mask, np.append(np.clip(color, 0, 1), 1).astype(np.float32))

        random = self.random
        center = self.faces[0] * 0 + self.shared if self.shared is not None else face
        if self.thick:
            side = self.disc(x, y + self.thick)
            for part in (0.25, 0.5, 0.75):
                side = np.maximum(side, self.disc(x, y + self.thick * part))
            if self.outline and self.outlined_side:
                wide = cv2.dilate(side, box(2 * max(1, int(self.outline * UNIT)) + 1))
                paint(wide, face * self.outline_shade)
            paint(side, face * 0.6)
        if self.outline:
            paint(self.disc(x, y, self.outline), face * self.outline_shade)
        disc = self.disc(x, y)
        paint(disc, face)
        if self.shared is not None:
            paint(self.disc(x, y, -0.25 * self.radius), center)
        rows, columns = np.mgrid[0:FINE, 0:FINE].astype(np.float32)
        u, v = [(part - FINE / 2) / UNIT / self.radius for part in (columns, rows)]
        u, v = u - x / self.radius, (v - y / self.radius) / self.flat
        far = np.hypot(u, v)
        change = np.zeros_like(far)
        if self.gradient:
            change += self.gradient * v
        if self.bulge:
            change += self.bulge * (far**2 - 0.5)
        if self.grain:
            rough = random.normal(0, 1, (int(random.integers(6, 40)), 6)).astype(np.float32)
            change += self.grain * cv2.resize(rough, (FINE, FINE), interpolation=cv2.INTER_CUBIC)
        if self.ticks:
            teeth = np.sin(np.arctan2(v, u) * self.ticks) > 0
            change += -0.25 * teeth * (far > 0.8)
        if self.metal:
            change += self.metal * np.sin(np.arctan2(v, u) * self.metal_turns + 0.8)
        if not plain:
            for at, width, depth, groove in self.rings:
                ring = np.clip((width / 2 - np.abs(far - at)) * self.radius * UNIT + 0.5, 0, 1)
                change += ring * (depth * np.sign(v + 0.01) if groove else depth)
        self.tone(canvas, disc, change)
        if self.gloss:
            shine = ellipse(x + self.gloss_at[0], y + self.gloss_at[1] * self.flat,
                            self.radius * 0.45, self.radius * 0.25 * self.flat)  # fmt: skip
            blend(canvas, shine * disc * self.gloss, np.ones(4, np.float32))

    @staticmethod
    def tone(canvas, mask, change):
        """Lighter where `change` is above 0 and darker below, also on black and on white."""
        up, down = np.clip(change, 0, 1)[..., None], np.clip(-change, 0, 1)[..., None]
        color = canvas[..., :3]
        toned = color + (1 - color) * up * 0.8 - color * down
        canvas[..., :3] = color + (toned - color) * mask[..., None]

    def mark_color(self, face, paint):
        color = self.gold
        if paint == "white":
            color = grey(0.97)
        elif paint == "contrast":
            color = grey(0.97) if brightness(face) < 0.5 else grey(0.08)
        elif paint == "other":
            color = self.any_color
        elif paint == "shade":
            lighter = brightness(face) < 0.45
            color = face + (1 - face) * self.depth if lighter else face * (1 - self.depth)
        # A crown nobody could see teaches nothing.
        if abs(brightness(color) - brightness(face)) < 0.12 and np.abs(color - face).max() < 0.3:
            color = grey(0.95) if brightness(face) < 0.5 else grey(0.1)
        return color

    def piece(self, side, king):
        canvas = np.zeros((FINE, FINE, 4), np.float32)
        face = self.faces[side]
        plain = king and self.clear_face and not self.king == "stack"
        discs = self.discs + (1 if king and "stack" in self.king else 0)
        self.body(canvas, face, 0, 0, plain)
        x, y = 0, 0
        for above in range(1, discs):
            dim = self.disc(x + self.stack[0] * 0.5, y + self.stack[1] * 0.5, 0.01) * self.disc(x, y)
            self.tone(canvas, dim, np.full_like(dim, -0.35))
            x, y = [above * step * (0.7 if discs > 2 else 1) for step in self.stack]
            self.body(canvas, face, x, y, plain)
        down = y * UNIT + (1 - self.flat) * FINE / 2
        move = np.float32([[1, 0, x * UNIT], [0, self.flat, down]])
        if self.badge is not None and (not king or self.kings_keep_badge):
            badge = cv2.warpAffine(self.badge, move, (FINE, FINE))
            if self.badge_color:
                color = self.mark_color(face, self.badge_color)
                blend(canvas, badge, np.append(np.clip(color, 0, 1), 1).astype(np.float32))
            else:
                self.tone(canvas, badge, np.full_like(badge, self.badge_depth))
        if king and self.gold_face:
            face = self.gold
            inner = 0.72 * self.radius
            blend(canvas, ellipse(x, y, inner, inner * self.flat), np.append(face, 1))
        if king and self.mark is not None and self.mark.any():
            mark = cv2.warpAffine(self.mark, move, (FINE, FINE))
            color = self.mark_color(face, self.paint)
            if self.edge:
                wide = cv2.dilate(mark, box(2 * max(1, int(self.edge * UNIT)) + 1))
                blend(canvas, wide, np.append(grey(0 if brightness(color) > 0.4 else 1), 1))
            blend(canvas, mark, np.append(np.clip(color, 0, 1), 1).astype(np.float32))
        if self.shadow:
            shade = np.roll(canvas[..., 3], [int(v * UNIT) for v in self.shadow_at[::-1]], (0, 1))
            shade = cv2.GaussianBlur(shade, (0, 0), self.shadow_blur * UNIT) * self.shadow
            alpha = canvas[..., 3] + shade * (1 - canvas[..., 3])
            canvas[..., :3] *= (canvas[..., 3] / np.maximum(alpha, 1e-3))[..., None]
            canvas[..., 3] = alpha
        small = cv2.resize(canvas, (PIECE_SIZE, PIECE_SIZE), interpolation=cv2.INTER_AREA)
        if self.pixels:
            few = (self.pixels, self.pixels)
            small = cv2.resize(small, few, interpolation=cv2.INTER_AREA)
            small = cv2.resize(small, (PIECE_SIZE, PIECE_SIZE), interpolation=cv2.INTER_NEAREST)
        return small

    def pieces(self):
        return [self.piece(side, king) for side in (0, 1) for king in (False, True)]


def random_sign(random, low, high):
    return random.uniform(low, high) * random.choice([-1, 1])


class CheckersBoards(Boards):
    """Draws from positions and made-up looks, or from the sets in `sets`, which serve as a test."""

    def __init__(self, positions, labels, emblems, sets=None, covers=None):
        super().__init__(sets or {}, positions, labels, augment=sets is None)
        self.emblems = emblems
        self.covers = covers if covers is not None else (0.4 if sets is None else 0)

    def new_look(self, random):
        return Look(random, self.emblems, self.labels).pieces()

    def surface(self, random, size, square):
        """An empty board and its two colours. The top left square can be a dark one."""
        if random.random() < 0.5:
            light, dark = [color_of(c) for c in THEMES[random.integers(len(THEMES))]]
            light, dark = [np.clip(c + random.normal(0, 0.03, 3), 0, 1) for c in (light, dark)]
            steps = np.arange(size) // square
            is_dark = (np.add.outer(steps, steps) % 2).astype(np.float32)[..., None]
            image = (light * (1 - is_dark) + dark * is_dark).astype(np.float32)
        else:
            image, (light, dark) = super().surface(random, size, square)
        light, dark = light.astype(np.float32), dark.astype(np.float32)
        if random.random() < 0.3:  # every square a piece of wood or stone of its own
            strength = random.uniform(0.02, 0.15)
            stretch = int(random.choice([1, 5, 12]))
            tiles = random.normal(0, 1, (8 * 8, 8, max(2, 12 // stretch))).astype(np.float32)
            for index, tile in enumerate(tiles):
                y, x = index // 8 * square, index % 8 * square
                grain = cv2.resize(tile, (square, square), interpolation=cv2.INTER_CUBIC)
                shade = 1 + strength * (grain + random.normal(0, 0.5))
                image[y : y + square, x : x + square] *= shade[..., None]
        if random.random() < 0.12:  # all squares of a colour show the same stone or wooden tile
            self.tile(random, image, square)
        if random.random() < 0.05:  # hatched dark squares, as in printed diagrams
            rows, columns = np.mgrid[0:size, 0:size]
            lines = ((rows + columns) % max(3, square // 8)) < max(1, square // 20)
            is_dark = (rows // square + columns // square) % 2 == 1
            image[is_dark] = light
            image[is_dark & lines] = dark
            light, dark = light, light * 0.7 + dark * 0.3
        if random.random() < 0.12:  # lines between the squares, or squares with an edge
            width = max(1, int(square * random.uniform(0.01, 0.05)))
            at = np.arange(size) % square
            line, factor = at < width, random.uniform(0, 1.5)
            image[line] *= factor
            image[:, line] *= factor
        image = np.clip(image, 0, 1)
        if random.random() < 0.16:
            return image[:, ::-1].copy(), (dark, light)
        return image, (light, dark)

    @staticmethod
    def tile(random, image, square):
        """Veins, a grain or a raised middle, strong enough to be taken for something on a square."""
        strength, kind = random.uniform(0.15, 0.7), random.random()
        for color in range(2):
            pattern = np.zeros((square, square), np.float32)
            if kind < 0.5:
                for _ in range(random.integers(2, 9)):
                    steps = random.normal(0, 0.16, (6, 2)).cumsum(0) + random.random(2)
                    points = np.round(steps * square * 16).astype(np.int32)
                    line = np.zeros((square, square), np.uint8)
                    cv2.polylines(line, [points], False, 255, max(1, square // 24), cv2.LINE_AA, 4)
                    pattern += line.astype(np.float32) / 255 * random_sign(random, 0.3, 1)
                rough = random.normal(0, 0.35, (5, 5)).astype(np.float32)
                pattern += cv2.resize(rough, (square, square), interpolation=cv2.INTER_CUBIC)
            elif kind < 0.75:
                rough = random.normal(0, 0.6, (12, 2) if random.random() < 0.5 else (2, 12))
                rough = rough.astype(np.float32)
                pattern += cv2.resize(rough, (square, square), interpolation=cv2.INTER_CUBIC)
            else:
                across = np.abs(np.linspace(-1, 1, square, dtype=np.float32))
                far = np.maximum(across[None], across[:, None])
                if random.random() < 0.5:
                    far = np.hypot(across[None], across[:, None]) / 1.4
                pattern += (0.5 - far ** random.uniform(1, 8)) * random.choice([-1, 1])
            change = np.clip(pattern * strength, -1, 1)[..., None]
            turned = random.random() < 0.3
            for index in range(64):
                if (index // 8 + index) % 2 != color:
                    continue
                y, x = index // 8 * square, index % 8 * square
                cut = image[y : y + square, x : x + square]
                part = change[::-1, ::-1] if turned and random.random() < 0.5 else change
                cut += np.clip(part, 0, 1) * (1 - cut) * 0.8 + np.clip(part, -1, 0) * cut

    def position(self, random, mirrored):
        row = self.positions[random.integers(len(self.positions))]
        squares, start, end = row[:64].copy(), int(row[64]), int(row[65])
        if random.random() < 0.55:  # any piece anywhere, so that no square suggests its piece
            kinds = random.random(4) ** 1.5 + 0.05
            some = random.choice(4, 64, p=kinds / kinds.sum()) + 1
            filled = random.random(64) < random.uniform(0.08, 0.9)
            if random.random() < 0.94:  # nearly always on squares of one colour
                filled &= np.add.outer(np.arange(8), np.arange(8)).reshape(64) % 2 == 1
            squares = np.where(filled, some, 0).astype(np.uint8)
            start, end = random.integers(0, 64, 2)
        if mirrored:
            squares = squares.reshape(8, 8)[:, ::-1].reshape(64)
            start, end = start ^ 7, end ^ 7
        return squares, start, end

    def draw(self, random):
        square = int(np.exp(random.uniform(np.log(16), np.log(80))))
        size, margin = 8 * square, square
        mirrored = random.random() < 0.14
        squares, start, end = self.position(random, mirrored)
        black_below = random.random() < 0.5
        if black_below:
            squares, start, end = squares[::-1], 63 - start, 63 - end
        whole = np.empty((size + 2 * margin, size + 2 * margin, 3), np.float32)
        whole[:] = hsv(random.random(), random.random() * 0.5, random.random())
        image, colors = self.surface(random, size, square)

        def corner(index):
            return index % 8 * square, index // 8 * square

        def middle(index):
            x, y = index % 8 + 0.5, index // 8 + 0.5
            return np.array([margin + x * square, margin + y * square])

        moved = np.zeros(64, np.float32)
        if random.random() < 0.55 and start != end:
            self.mark_last_move(random, image, square, [start, end], corner, moved)
        if random.random() < 0.25:
            self.mark_choices(random, image, square, squares, corner, moved)
        labels = random.random()
        if labels < 0.3 and not mirrored:
            self.write_numbers(random, image, square, colors, black_below)
        elif labels < 0.5:
            self.write_coordinates(random, image, square, colors, black_below)
        labelled = labels < 0.5 and not (mirrored and labels < 0.3)
        whole[margin : margin + size, margin : margin + size] = image
        pieces = self.look(random)
        hidden = self.place_pieces(random, whole, square, squares, pieces, corner, margin)
        self.draw_over(random, whole, square, squares, middle, margin)
        if random.random() < self.covers:
            covered = self.cover(random, whole, square, margin)[margin:-margin, margin:-margin]
            share = covered.reshape(8, square, 8, square).mean((1, 3)).reshape(64)
            hidden = np.maximum(hidden, share > 0.5)
        return whole, squares, moved, hidden, black_below, labelled, square, margin

    @staticmethod
    def quiet_mark(random, square):
        """An outline, a darker or a lighter square: marks without a colour of their own."""
        color = grey(random.choice([0.0, 0.0, 0.0, 1.0]))
        if random.random() < 0.3:
            color = hsv(random.random(), random.uniform(0.5, 1), random.uniform(0.5, 1))
        if random.random() < 0.4:
            return np.full((square, square), random.uniform(0.25, 0.65), np.float32), color
        line = max(1, round(square * random.uniform(0.025, 0.09)))
        mask = np.full((square, square), random.uniform(0.6, 1), np.float32)
        mask[line:-line, line:-line] = random.uniform(0, 0.3) if random.random() < 0.3 else 0
        return mask, color

    @staticmethod
    def mark_last_move(random, image, square, move, corner, moved):
        if random.random() < 0.55:
            return Boards.mark_last_move(random, image, square, move, corner, moved)
        mask, color = CheckersBoards.quiet_mark(random, square)
        for index in move:
            moved[index] = 1
            blend(image, mask, color, *corner(index))

    @staticmethod
    def mark_choices(random, image, square, squares, corner, moved):
        """Marked squares under the pieces that can move, or where one can go."""
        color = hsv(random.random(), random.uniform(0.4, 1), random.uniform(0.5, 1))
        mask = np.full((square, square), random.uniform(0.35, 1), np.float32)
        if random.random() < 0.4:
            mask, color = CheckersBoards.quiet_mark(random, square)
        side = random.choice([1, 3])
        choices = np.nonzero((squares == side) | (squares == side + 1))[0]
        if random.random() < 0.5 or not len(choices):
            choices = np.nonzero(squares == 0)[0]
        if not len(choices):
            return
        for index in random.choice(choices, min(len(choices), random.integers(1, 6)), replace=False):
            moved[index] = 1
            blend(image, mask, color, *corner(index))

    def write_numbers(self, random, image, square, colors, black_below):
        """The numbers 1 to 32, in a corner or in the middle of the squares in play."""
        labels = self.labels[random.integers(len(self.labels))]
        centered = random.random() < 0.25
        height = max(5, int(square * (random.uniform(0.25, 0.55) if centered else random.uniform(0.15, 0.32))))
        width = max(3, int(height * 0.6))
        color = colors[0] if random.random() < 0.6 else grey(random.choice([0.0, 1.0]))
        alpha = random.uniform(0.3, 1)
        right, below = random.random() < 0.4, random.random() < 0.3
        pad = max(1, int(square * random.uniform(0.02, 0.08)))
        for number in range(1, 33):
            row = (number - 1) // 4
            index = row * 8 + 2 * ((number - 1) % 4) + (0 if row % 2 else 1)
            if black_below:
                index = 63 - index
            text = str(number)
            wide = width * len(text)
            x, y = index % 8 * square, index // 8 * square
            if centered:
                x, y = x + (square - wide) // 2, y + (square - height) // 2
            else:
                x += square - wide - pad if right else pad
                y += square - height - pad if below else pad
            for k, digit in enumerate(text):
                mask = labels[digit][10:52, 14:42]
                mask = cv2.resize(mask, (width, height), interpolation=cv2.INTER_AREA)
                blend(image, mask * alpha, color, x + k * width, y)

    def place_pieces(self, random, image, square, squares, pieces, corner, margin):
        """
        Returns the squares of pieces that are on their way: one in somebody's hand, or faded ones
        that were just taken. The app names them, just like hidden ones.
        """
        span = SPAN if self.augment else 1
        size = max(6, round(square * span * (random.uniform(0.9, 1.08) if self.augment else 1)))
        shift = random.normal(0, 0.02, 2) * square if self.augment else np.zeros(2)
        small = [cv2.resize(piece, (size, size), interpolation=cv2.INTER_AREA) for piece in pieces]
        offset = (square - size) / 2
        dragged = int(random.integers(64)) if random.random() < 0.05 else -1
        glow = random.random() < 0.12  # a ring around the pieces that can move
        glow_color = hsv(random.random(), random.random(), random.uniform(0.6, 1))
        faded = random.uniform(0.25, 0.65) if self.augment and random.random() < 0.08 else 1
        crossed = self.augment and random.random() < 0.05  # crosses on the pieces to be taken
        unsettled = np.zeros(64, np.float32)
        for index in np.nonzero(squares)[0]:
            x, y = corner(index)
            x, y = np.array([x, y]) + margin + offset + shift
            if index == dragged:
                x, y = np.array([x, y]) + random.normal(0, 0.15, 2) * square
            if glow and random.random() < 0.3:
                at = corner(index)[0] + margin + square / 2, corner(index)[1] + margin + square / 2
                circle(image, *at, square * 0.46, max(1, square * 0.07), glow_color, 0.9)
            piece = small[squares[index] - 1]
            alpha = 1
            if faded < 1 and random.random() < 0.2:
                alpha, unsettled[index] = faded, 1
            blend(image, piece[..., 3] * alpha, piece[..., :3], round(x), round(y))
            if crossed and random.random() < 0.3:
                self.cross_out(random, image, square, x + size / 2, y + size / 2)
        if self.augment and random.random() < 0.09:
            self.hold_piece(random, image, square, squares, small, margin, unsettled)
        return unsettled

    @staticmethod
    def cross_out(random, image, square, x, y):
        reach = random.uniform(0.08, 0.3) * square
        mask = np.zeros(image.shape[:2], np.uint8)
        for way in (-1, 1):
            ends = [(x - reach, y - way * reach), (x + reach, y + way * reach)]
            start, end = [tuple(int(v * 16) for v in point) for point in ends]
            width = max(1, round(square * random.uniform(0.03, 0.08)))
            cv2.line(mask, start, end, 255, width, cv2.LINE_AA, 4)
        color = hsv(random.choice([0, 0, random.random()]), random.uniform(0.7, 1), 0.9)
        blend(image, mask.astype(np.float32) / 255 * random.uniform(0.7, 1), color)

    @staticmethod
    def hold_piece(random, image, square, squares, small, margin, unsettled):
        """A piece in somebody's hand, anywhere on the board and often a little larger."""
        kind = int(random.integers(1, 5))
        x, y = random.uniform(0, 8, 2)
        index = int(y) * 8 + int(x)
        if squares[index]:
            return
        zoom = random.uniform(1, 1.3) if random.random() < 0.6 else 1
        size = round(len(small[0]) * zoom)
        piece = cv2.resize(small[kind - 1], (size, size), interpolation=cv2.INTER_LINEAR)
        alpha = piece[..., 3] * (random.uniform(0.6, 1) if random.random() < 0.3 else 1)
        left, top = [round(margin + at * square - size / 2) for at in (x, y)]
        blend(image, alpha, piece[..., :3], left, top)
        squares[index] = kind
        far = np.hypot(x % 1 - 0.5, y % 1 - 0.5)
        unsettled[index] = far > 0.2 or (index // 8 + index) % 2 == 0
