"""Takes positions from real games: python positions.py <games.pgn> <positions.npy>

Saves 64 squares (0 is empty, then white PNBRQK and black pnbrqk, from a8 to h1), the two squares of
the last move and whether White is to move. Also prints the table `PLACES` of
`src/shared/screenshot/position.ts`: how much likelier White's pieces stand on a square of ranks 8
to 5 than on the opposite one, in tenths of a natural logarithm.
"""

import io
import random
import re
import sys
from multiprocessing import Pool

import chess.pgn
import numpy as np

GAMES, PER_GAME, PARTS = 36_000, 6, 72
PIECES = " PNBRQKpnbrqk"


def index(square):
    """python-chess counts from a1, a FEN from a8."""
    return (7 - square // 8) * 8 + square % 8


def read(games):
    rows, counts = [], np.zeros((13, 64), np.int64)
    for text in games:
        game = chess.pgn.read_game(io.StringIO(text))
        moves = list(game.mainline_moves()) if game else []
        if len(moves) < PER_GAME:
            continue
        board = game.board()
        picks = set(random.sample(range(len(moves)), PER_GAME))
        for number, move in enumerate(moves):
            board.push(move)
            if number not in picks:
                continue
            squares = np.zeros(64, np.uint8)
            for square, piece in board.piece_map().items():
                squares[index(square)] = PIECES.index(piece.symbol())
            counts[squares, np.arange(64)] += 1
            row = [*squares, index(move.from_square), index(move.to_square), int(board.turn)]
            rows.append(np.array(row, np.uint8))
    return np.array(rows), counts


def print_places(counts):
    for piece in range(1, 7):
        # A black piece counts as a white one on the other side of the board.
        seen = counts[piece] + counts[piece + 6][np.arange(64) ^ 56] + 1
        table = np.clip(np.round(10 * np.log(seen[:32] / seen[::-1][:32])), -60, 60).astype(int)
        print(f"  {PIECES[piece]}: {table.tolist()},")


if __name__ == "__main__":
    with open(sys.argv[1], encoding="utf-8", errors="ignore") as file:
        games = re.split(r"\n\n(?=\[Event )", file.read())[:GAMES]
    with Pool() as pool:
        parts = pool.map(read, [games[part::PARTS] for part in range(PARTS)])
    positions = np.concatenate([rows for rows, _ in parts if len(rows)])
    np.random.default_rng(1).shuffle(positions)
    np.save(sys.argv[2], positions)
    print(len(positions), "positions")
    print_places(sum(counts for _, counts in parts))
