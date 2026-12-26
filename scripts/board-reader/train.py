"""Trains the network on boards that are drawn while it learns. See README.md."""

import argparse
import threading
import time
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F
from boards import Boards, load_labels, load_sets
from network import Network

CHUNK = 64


class Drawn(torch.utils.data.IterableDataset):
    """New boards without end, in chunks."""

    def __init__(self, folder, seed):
        self.folder, self.seed = Path(folder), seed

    def __iter__(self):
        worker = torch.utils.data.get_worker_info().id
        torch.set_num_threads(1)
        random = np.random.default_rng([self.seed, worker])
        positions = np.load(self.folder / "positions.npy", mmap_mode="r")
        boards = Boards(load_sets(self.folder / "pieces"), positions, load_labels())
        while True:
            samples = zip(*[boards.sample(random) for _ in range(CHUNK)])
            yield [torch.from_numpy(np.stack(part)) for part in samples]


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


def loss_of(outputs, squares, moved, hidden, black_below, labelled):
    pieces, move, hide, side = [output.float() for output in outputs]
    # Without coordinates nothing shows which side is below, and the network should say so.
    below = torch.where(labelled > 0, black_below.float(), 0.5)
    return (
        F.cross_entropy(pieces.transpose(1, 2), squares.long(), label_smoothing=0.02)
        + 0.5 * F.binary_cross_entropy_with_logits(move, moved.float())
        + 0.5 * F.binary_cross_entropy_with_logits(hide, hidden.float())
        + 0.2 * F.binary_cross_entropy_with_logits(side, below)
    )


def draw_test(folder, positions, count=480):
    """Boards with sets that the network never trains on, drawn as their sites draw them."""
    boards = Boards(load_sets(folder), positions, load_labels(), augment=False)
    random = np.random.default_rng(7)
    samples = zip(*[boards.sample(random) for _ in range(count)])
    return [torch.from_numpy(np.stack(part)) for part in samples]


@torch.no_grad()
def report(network, test, device):
    network.eval()
    right, boards, moves, sides = [], [], [], []
    for start in range(0, len(test[0]), CHUNK):
        chunk = [part[start : start + CHUNK].to(device) for part in test]
        images, squares, moved, _, black_below, labelled = chunk
        pieces, move, _, side = network(prepare(images))
        correct = pieces.argmax(2) == squares
        right.append(correct.float().mean(1))
        boards.append(correct.all(1).float())
        moves.append(((move > 0) == (moved > 0)).all(1).float())
        sides.append(((side > 0) == (black_below > 0))[labelled > 0].float())
    network.train()
    parts = [torch.cat(part).mean().item() * 100 for part in (right, boards, moves, sides)]
    text = "squares {:.2f}%, whole boards {:.1f}%, last moves {:.1f}%, coordinates {:.1f}%"
    return text.format(*parts)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", help="holds pieces/ and positions.npy")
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
    network, average = Network().to(device), Network().to(device)
    if options.start:
        own = network.state_dict()
        for name, value in torch.load(options.start, map_location=device).items():
            # A network with fewer answers for each square still knows most of what it needs.
            part = own[name][: len(value)] if value.dim() else own[name]
            part.copy_(value)
    average.load_state_dict(network.state_dict())
    positions = np.load(Path(options.folder) / "positions.npy", mmap_mode="r")
    test = draw_test(options.test, positions) if options.test else None
    loader = torch.utils.data.DataLoader(
        Drawn(options.folder, time.time_ns()),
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
