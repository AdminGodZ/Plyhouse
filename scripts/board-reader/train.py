"""Trains a network, for chess or for checkers, on boards that are drawn while it learns. See README.md."""

import argparse
import threading
import time
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F
from boards import Boards, load_labels, load_sets
from checkers import CheckersBoards, load_checkers_sets, load_emblems
from network import Network

CHUNK = 64
# How many of the boards for the checkers network show chess, so that it learns to tell the two apart.
CHESS_SHARE = 0.2


def chess_boards(folder):
    positions = np.load(folder / "positions.npy", mmap_mode="r")
    return Boards(load_sets(folder / "pieces"), positions, load_labels())


def checkers_boards(folder, **options):
    positions = np.load(folder / "checkers-positions.npy", mmap_mode="r")
    return CheckersBoards(positions, load_labels(), load_emblems(folder / "pieces"), **options)


class Drawn(torch.utils.data.IterableDataset):
    """New boards without end, in chunks."""

    def __init__(self, game, folder, seed):
        self.game, self.folder, self.seed = game, Path(folder), seed

    def __iter__(self):
        worker = torch.utils.data.get_worker_info().id
        torch.set_num_threads(1)
        random = np.random.default_rng([self.seed, worker])
        chess = chess_boards(self.folder)
        checkers = checkers_boards(self.folder) if self.game == "checkers" else None
        while True:
            samples = []
            for _ in range(CHUNK):
                is_checkers = checkers is not None and random.random() > CHESS_SHARE
                board = (checkers if is_checkers else chess).sample(random)
                samples.append((*board, np.uint8(is_checkers)))
            yield [torch.from_numpy(np.stack(part)) for part in zip(*samples)]


class Pool:
    """The latest boards, kept where the network runs. Drawing is slow, so each is used often."""

    def __init__(self, loader, size, device):
        self.size, self.device, self.drawn = size, device, 0
        self.parts, self.error = None, None
        self.loader, self.lock = loader, threading.Lock()
        threading.Thread(target=self.fill, daemon=True).start()

    def fill(self):
        try:
            for chunk in self.loader:
                chunk = [part.to(self.device) for part in chunk]
                if self.parts is None:
                    self.parts = [
                        torch.zeros((self.size, *part.shape[1:]), dtype=part.dtype, device=self.device)
                        for part in chunk
                    ]
                at = self.drawn % self.size
                with self.lock:  # a board never gets the answers of another
                    for pool, part in zip(self.parts, chunk):
                        pool[at : at + CHUNK] = part
                self.drawn += CHUNK
        except BaseException as error:
            self.error = error

    def wait_for(self, boards):
        while self.drawn < boards:
            if self.error:
                raise self.error
            time.sleep(0.01)

    def batch(self, size):
        picks = torch.randint(min(self.drawn, self.size), (size,), device=self.device)
        with self.lock:
            return [part[picks] for part in self.parts]


def prepare(images):
    return (images.permute(0, 3, 1, 2).float() / 255 - 0.5) * 4


def vary(x):
    """Other light and a slightly different cut each time a board comes back."""
    count, device = len(x), x.device

    def spread(*shape):
        return torch.rand(count, *shape, device=device) - 0.5

    zoom = 1 + 0.012 * spread(2)
    shift = 0.012 * spread(2)
    zero = torch.zeros(count, device=device)
    rows = [zoom[:, 0], zero, shift[:, 0], zero, zoom[:, 1], shift[:, 1]]
    grid = F.affine_grid(torch.stack(rows, 1).view(-1, 2, 3), x.shape, align_corners=False)
    x = F.grid_sample(x, grid, padding_mode="border", align_corners=False)
    return x * (1 + 0.3 * spread(1, 1, 1)) + 0.5 * spread(1, 1, 1) + 0.2 * spread(3, 1, 1)


def loss_of(outputs, squares, moved, hidden, black_below, labelled, is_checkers):
    pieces, move, hide, whole = [output.float() for output in outputs]
    # Without coordinates nothing shows which side is below, and the network should say so.
    below = torch.where(labelled > 0, black_below.float(), 0.5)
    loss = 0.2 * F.binary_cross_entropy_with_logits(whole[:, 0], below)
    if whole.shape[1] > 1:
        # What stands on a chess board is not for the checkers network to say.
        loss = loss + 0.5 * F.binary_cross_entropy_with_logits(whole[:, 1], is_checkers.float())
        keep = is_checkers > 0
        pieces, move, hide, squares, moved, hidden = [
            part[keep] for part in (pieces, move, hide, squares, moved, hidden)
        ]
    return (
        loss
        + F.cross_entropy(pieces.transpose(1, 2), squares.long(), label_smoothing=0.02)
        + 0.5 * F.binary_cross_entropy_with_logits(move, moved.float())
        + 0.5 * F.binary_cross_entropy_with_logits(hide, hidden.float())
    )


def draw_test(game, folder, data, count=480):
    """Boards with sets that the network never trains on, drawn as their sites draw them. For
    checkers, every second one has something solid on top."""
    random = np.random.default_rng(7)
    if game == "chess":
        positions = np.load(data / "positions.npy", mmap_mode="r")
        kinds = [Boards(load_sets(folder), positions, load_labels(), augment=False)]
    else:
        sets = load_checkers_sets(folder)
        kinds = [checkers_boards(data, sets=sets, covers=covers) for covers in (0, 1)]
    samples = zip(*[kinds[i % len(kinds)].sample(random) for i in range(count)])
    return [torch.from_numpy(np.stack(part)) for part in samples]


@torch.no_grad()
def report(network, test, device):
    network.eval()
    parts = []
    for start in range(0, len(test[0]), CHUNK):
        images = test[0][start : start + CHUNK].to(device)
        parts.append([part.float().cpu() for part in network(prepare(images))])
    network.train()
    pieces, move, hide, whole = [torch.cat(part) for part in zip(*parts)]
    _, squares, moved, hidden, black_below, labelled = test
    shown, open_board = hidden == 0, (hidden == 0).all(1)
    correct = pieces.argmax(2) == squares
    results = {
        "squares": correct[shown],
        "whole boards": correct[open_board].all(1),
        "last moves": ((move > 0) == (moved > 0))[open_board].all(1),
        "coordinates": ((whole[:, 0] > 0) == (black_below > 0))[labelled > 0],
    }
    if whole.shape[1] > 1:
        kings = (squares == 2) | (squares == 4)
        results["men"] = correct[shown & (squares > 0) & ~kings]
        results["kings"] = correct[shown & kings]
        results["empty"] = correct[shown & (squares == 0)]
        covered = (hidden > 0) & (squares > 0)
        results["covered pieces named or right"] = ((hide > -2) | correct)[covered]
        results["checkers told"] = whole[:, 1] > 0
    return ", ".join(f"{name} {part.float().mean() * 100:.2f}%" for name, part in results.items())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("game", choices=["chess", "checkers"])
    parser.add_argument("folder", help="holds pieces/, positions.npy and checkers-positions.npy")
    parser.add_argument("output", help="where to save the network, for example net.pt")
    parser.add_argument("--minutes", type=float, default=30)
    parser.add_argument("--test", help="a folder with piece sets to measure on, never to train on")
    parser.add_argument("--start", help="a saved network to go on from")
    parser.add_argument("--batch", type=int, default=64)
    parser.add_argument("--workers", type=int, default=6)
    parser.add_argument("--pool", type=int, default=6400, help="boards to keep, 0.2 MB each")
    parser.add_argument("--reuse", type=float, default=4, help="how often a board is used at most")
    parser.add_argument("--rate", type=float, default=4e-3, help="the highest learning rate")
    options = parser.parse_args()

    cuda = torch.cuda.is_available()
    device = "cuda" if cuda else "mps" if torch.backends.mps.is_available() else "cpu"
    network, average = Network(options.game).to(device), Network(options.game).to(device)
    if options.start:
        own = network.state_dict()
        for name, value in torch.load(options.start, map_location=device).items():
            # A network with fewer answers for each square still knows most of what it needs.
            part = own[name][: len(value)] if value.dim() else own[name]
            part.copy_(value)
    average.load_state_dict(network.state_dict())
    test = draw_test(options.game, options.test, Path(options.folder)) if options.test else None
    loader = torch.utils.data.DataLoader(
        Drawn(options.game, options.folder, time.time_ns()),
        batch_size=None,
        num_workers=options.workers,
        prefetch_factor=4,
        pin_memory=cuda,
    )
    pool = Pool(loader, options.pool // CHUNK * CHUNK, device)
    optimizer = torch.optim.AdamW(network.parameters(), lr=options.rate, weight_decay=0.01)
    print(f"Training on {device}. Drawing the first boards.", flush=True)
    pool.wait_for(max(options.batch, min(options.pool // 4, 2048)))
    start = reported = time.time()
    first, step, waited = pool.drawn, 0, 0.0

    def save():
        torch.save(average.state_dict(), options.output)
        drawn, minutes = pool.drawn - first, (time.time() - start) / 60
        text = f"{minutes:.1f} min, {step} steps, {drawn / minutes / 60:.0f} new boards/s, "
        text += f"{step * options.batch / minutes / 60:.0f} used/s, waited {waited / minutes / 0.6:.0f}%, "
        text += f"loss {loss.item():.4f}"
        print(text + (f"\n    {report(average, test, device)}" if test else ""), flush=True)

    while (done := (time.time() - start) / 60 / options.minutes) < 1:
        rate = options.rate * min(1, step / 300) * (0.5 + 0.5 * np.cos(np.pi * done)) + 1e-5
        for group in optimizer.param_groups:
            group["lr"] = rate
        began = time.time()
        pool.wait_for(first + step * options.batch / options.reuse)
        waited += time.time() - began
        images, *answers = pool.batch(options.batch)
        with torch.autocast(device, torch.bfloat16, enabled=cuda):
            outputs = network(vary(prepare(images)))
        loss = loss_of(outputs, *answers)
        optimizer.zero_grad()
        loss.backward()
        torch.nn.utils.clip_grad_norm_(network.parameters(), 2.0)
        optimizer.step()
        step += 1
        with torch.no_grad():
            keep = min(0.999, step / (step + 20))
            for mean, value in zip(average.state_dict().values(), network.state_dict().values()):
                if value.dtype.is_floating_point:
                    mean.lerp_(value, 1 - keep)
                else:
                    mean.copy_(value)
        if time.time() - reported > 60:
            reported = time.time()
            save()
    save()


if __name__ == "__main__":
    main()
