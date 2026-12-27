"""Works out where checkers pieces stand in real games: python checkers_places.py <positions.npy>

Prints the `PLACES` of `src/shared/screenshot/checkers-position.ts`: how much likelier a black piece
stands on squares 1 to 16 than on the opposite one, in tenths of a natural logarithm. The numbers of
all pieces add up to how sure it is which side sits at the bottom, so they are fitted together. An
endgame has its own, since men that are still there have mostly come far.
"""

import sys

import numpy as np
import torch

ENDGAME_PIECES = 8
places = [row * 8 + 2 * i + (0 if row % 2 else 1) for row in range(8) for i in range(4)]
squares = np.load(sys.argv[1])[:, places]
count = (squares > 0).sum(1)

# 16 numbers for men and 16 for kings. White's pieces count from the other end of the board, and the
# second half of the board counts against the first.
features = np.zeros((len(squares), 32), np.float32)
for piece, first, turned in ((1, 0, False), (2, 16, False), (3, 0, True), (4, 16, True)):
    for i in range(32):
        place = 31 - i if turned else i
        stands = squares[:, i] == piece
        features[stands, first + min(place, 31 - place)] += 1 if place < 16 else -1


def fit(rows):
    x, weights = torch.tensor(rows), torch.zeros(32, requires_grad=True)
    optimizer = torch.optim.LBFGS([weights], max_iter=200)

    def loss():
        optimizer.zero_grad()
        value = torch.nn.functional.softplus(-(x @ weights)).mean() + 1e-3 * (weights**2).sum()
        value.backward()
        return value

    optimizer.step(loss)
    return np.round(weights.detach().numpy() * 10).astype(int).tolist()


for name, rows in (("middlegame", count > ENDGAME_PIECES), ("endgame", count <= ENDGAME_PIECES)):
    numbers = fit(features[rows])
    print(f"  {name}: {{\n    men: {numbers[:16]},\n    kings: {numbers[16:]}\n  }}")
