"""Packs a trained network for the app: python export.py <chess or checkers> <net.pt> <weights.ts>

Weights become signed bytes with one scale for each output, and the normalisation is folded into
them. `src/shared/screenshot/network.ts` reads them in the same order. A fourth argument saves
one random board together with PyTorch's answer for it, to compare the app's arithmetic with.
"""

import base64
import sys

import numpy as np
import torch
from network import Network

packed = bytearray()


def floats(values):
    packed.extend(values.detach().numpy().reshape(-1).astype("<f4").tobytes())


def layer(convolution, norm=None):
    weights = convolution.weight.detach()
    bias = torch.zeros(len(weights)) if convolution.bias is None else convolution.bias.detach()
    if norm:
        gain = (norm.weight / torch.sqrt(norm.running_var + norm.eps)).detach()
        weights = weights * gain[:, None, None, None]
        bias = bias * gain + norm.bias.detach() - norm.running_mean * gain
    scale = weights.abs().flatten(1).max(1).values / 127
    scale[scale == 0] = 1
    floats(scale)
    floats(bias)
    whole = torch.round(weights.flatten(1) / scale[:, None]).clamp(-127, 127)
    packed.extend(whole.numpy().astype(np.int8).tobytes())


game, trained, target, *probe = sys.argv[1:]
network = Network(game)
network.load_state_dict(torch.load(trained, map_location="cpu"))
network.eval()
layer(network.stem, network.stem_norm)
for block in network.blocks:
    layer(block.filter, block.filter_norm)
    layer(block.mix, block.mix_norm)
for block in network.compare:
    floats(block.look_norm.weight)
    floats(block.look_norm.bias)
    layer(block.look)
    layer(block.found)
    floats(block.think_norm.weight)
    floats(block.think_norm.bias)
    layer(block.think)
    layer(block.thought)
layer(network.squares)
layer(network.edge)
floats(network.side.weight)
floats(network.side.bias)
text = base64.b64encode(packed).decode()
with open(target, "w", encoding="utf-8") as file:
    file.write("/** Trained by scripts/board-reader; see its README. */\n")
    file.write(f"export const WEIGHTS =\n  '{text}'\n")
print(len(packed), "bytes,", len(text), "as text")

if probe:
    board = torch.rand(1, 3, 256, 256)
    with torch.no_grad():
        answer = [board, *network((board - 0.5) * 4)]
    np.concatenate([part.numpy().reshape(-1) for part in answer]).astype("<f4").tofile(probe[0])
