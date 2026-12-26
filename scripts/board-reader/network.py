"""The network that names the piece on every square. `src/shared/screenshot/network.ts` runs it."""

import torch
from torch import nn

STEM, EDGE = 24, 8
COMPARE, HEADS, KEY, HIDDEN = 2, 4, 32, 256
# Channels and stride of each block, in the same order as in network.ts.
BLOCKS = [
    (40, 1), (72, 2), (72, 1), (112, 2), (112, 1), (112, 1),
    (176, 2), (176, 1), (176, 1), (224, 2), (224, 1), (224, 1),
]  # fmt: skip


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

    def __init__(self, channels):
        super().__init__()
        self.look_norm = nn.LayerNorm(channels)
        self.look = nn.Linear(channels, 3 * HEADS * KEY)
        self.found = nn.Linear(HEADS * KEY, channels)
        self.think_norm = nn.LayerNorm(channels)
        self.think = nn.Linear(channels, HIDDEN)
        self.thought = nn.Linear(HIDDEN, channels)
        # At first a layer changes nothing.
        for last in (self.found, self.thought):
            nn.init.zeros_(last.weight)
            nn.init.zeros_(last.bias)

    def forward(self, x):
        count = len(x)
        look = self.look(self.look_norm(x)).view(count, 64, 3, HEADS, KEY)
        query, key, value = look.permute(2, 0, 3, 1, 4)
        near = torch.softmax(query @ key.transpose(2, 3) / KEY**0.5, 3)
        x = x + self.found((near @ value).transpose(1, 2).reshape(count, 64, -1))
        return x + self.thought(torch.relu(self.think(self.think_norm(x))))


class Network(nn.Module):
    """Takes boards of 256 x 256 pixels, from -2 to 2. Returns, from the top left square on, 13
    scores a square for what stands on it, one for belonging to the last move and one for being
    hidden behind something. The last score is for the whole board, above 0 when the coordinates say
    that Black sits at the bottom.
    """

    def __init__(self):
        super().__init__()
        self.stem = nn.Conv2d(3, STEM, 3, 2, 1, bias=False)
        self.stem_norm = nn.BatchNorm2d(STEM)
        inputs = [STEM, *(channels for channels, _ in BLOCKS)]
        self.blocks = nn.Sequential(*[Block(i, *block) for i, block in zip(inputs, BLOCKS)])
        self.compare = nn.Sequential(*[Compare(inputs[-1]) for _ in range(COMPARE)])
        self.squares = nn.Linear(inputs[-1], 15)
        self.edge = nn.Conv2d(inputs[-1], EDGE, 1)
        self.side = nn.Linear(EDGE * 64, 1)

    def forward(self, x):
        x = self.blocks(torch.relu(self.stem_norm(self.stem(x))))
        side = self.side(torch.relu(self.edge(x)).flatten(1))
        squares = self.squares(self.compare(x.flatten(2).transpose(1, 2)))
        return squares[..., :13], squares[..., 13], squares[..., 14], side[:, 0]
