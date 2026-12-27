"""The networks that name the piece on every square, one for chess and a smaller one for checkers.
`src/shared/screenshot/network.ts` runs them."""

from dataclasses import dataclass

import torch
from torch import nn

EDGE, HEADS = 8, 4


@dataclass(frozen=True)
class Shape:
    """Channels and stride of each block, in the same order as in network.ts."""

    stem: int
    blocks: tuple
    compare: int
    key: int
    hidden: int
    pieces: int  # what can stand on a square, nothing included
    whole: int  # answers for the whole board


SHAPES = {
    "chess": Shape(
        24,
        ((40, 1), (72, 2), (72, 1), (112, 2), (112, 1), (112, 1),
         (176, 2), (176, 1), (176, 1), (224, 2), (224, 1), (224, 1)),
        2, 32, 256, 13, 1,
    ),
    "checkers": Shape(
        16,
        ((24, 1), (48, 2), (48, 1), (80, 2), (80, 1), (80, 1), (128, 2), (128, 1), (160, 2), (160, 1)),
        2, 16, 128, 5, 2,
    ),
}  # fmt: skip


class Block(nn.Module):
    """A filter for each channel, then a mix of all channels. Cheap enough for plain JavaScript."""

    def __init__(self, inputs, outputs, stride):
        super().__init__()
        self.filter = nn.Conv2d(inputs, inputs, 3, stride, 1, groups=inputs, bias=False)
        self.filter_norm = nn.BatchNorm2d(inputs)
        self.mix = nn.Conv2d(inputs, outputs, 1, bias=False)
        self.mix_norm = nn.BatchNorm2d(outputs)
        self.adds = inputs == outputs and stride == 1

    def forward(self, x):
        y = torch.relu(self.filter_norm(self.filter(x)))
        y = torch.relu(self.mix_norm(self.mix(y)))
        return x + y if self.adds else y


class Compare(nn.Module):
    """Lets every square look at all others. The pieces of one set share a look, so an unusual one
    is easier to tell next to the rest, and a coloured square next to plain ones.
    """

    def __init__(self, channels, key, hidden):
        super().__init__()
        self.key = key
        self.look_norm = nn.LayerNorm(channels)
        self.look = nn.Linear(channels, 3 * HEADS * key)
        self.found = nn.Linear(HEADS * key, channels)
        self.think_norm = nn.LayerNorm(channels)
        self.think = nn.Linear(channels, hidden)
        self.thought = nn.Linear(hidden, channels)
        # At first a layer changes nothing.
        for last in (self.found, self.thought):
            nn.init.zeros_(last.weight)
            nn.init.zeros_(last.bias)

    def forward(self, x):
        count = len(x)
        look = self.look(self.look_norm(x)).view(count, 64, 3, HEADS, self.key)
        query, key, value = look.permute(2, 0, 3, 1, 4)
        near = torch.softmax(query @ key.transpose(2, 3) / self.key**0.5, 3)
        x = x + self.found((near @ value).transpose(1, 2).reshape(count, 64, -1))
        return x + self.thought(torch.relu(self.think(self.think_norm(x))))


class Network(nn.Module):
    """Takes boards of 256 x 256 pixels, from -2 to 2. Returns, from the top left square on, a score
    for everything that can stand on it, one for belonging to the last move (in checkers: for any
    colour on the square) and one for being hidden behind something. The last scores are for the
    whole board: above 0 when the coordinates say that Black sits at the bottom, and for the
    checkers network also when the game is checkers and not chess.
    """

    def __init__(self, game="chess"):
        super().__init__()
        shape = SHAPES[game]
        self.pieces = shape.pieces
        self.stem = nn.Conv2d(3, shape.stem, 3, 2, 1, bias=False)
        self.stem_norm = nn.BatchNorm2d(shape.stem)
        inputs = [shape.stem, *(channels for channels, _ in shape.blocks)]
        self.blocks = nn.Sequential(*[Block(i, *block) for i, block in zip(inputs, shape.blocks)])
        layers = [Compare(inputs[-1], shape.key, shape.hidden) for _ in range(shape.compare)]
        self.compare = nn.Sequential(*layers)
        self.squares = nn.Linear(inputs[-1], shape.pieces + 2)
        self.edge = nn.Conv2d(inputs[-1], EDGE, 1)
        self.side = nn.Linear(EDGE * 64, shape.whole)

    def forward(self, x):
        x = self.blocks(torch.relu(self.stem_norm(self.stem(x))))
        side = self.side(torch.relu(self.edge(x)).flatten(1))
        squares = self.squares(self.compare(x.flatten(2).transpose(1, 2)))
        return squares[..., : self.pieces], squares[..., -2], squares[..., -1], side
