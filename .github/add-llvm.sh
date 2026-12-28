#!/bin/bash
# Lets apt install Clang 20 on GitHub's Ubuntu machines. LLVM's own script would fetch its key from the
# same place as the packages, so the key is in this repository.
set -euo pipefail
release=$(lsb_release -cs)
key=/etc/apt/keyrings/apt.llvm.org.asc
sudo install -D -m 644 "$(dirname "$0")/keys/apt.llvm.org.asc" "$key"
echo "deb [signed-by=$key] https://apt.llvm.org/$release/ llvm-toolchain-$release-20 main" |
  sudo tee /etc/apt/sources.list.d/llvm.list
sudo apt-get update
