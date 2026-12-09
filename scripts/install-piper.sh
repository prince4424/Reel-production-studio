#!/usr/bin/env bash
# Optional: installs Piper (free offline text-to-speech) with one Hindi and one English voice.
# After running, open AI providers > Piper and set:
#   Piper program path: <DATA_DIR>/piper/piper
#   Folder with .onnx voices: <DATA_DIR>/piper-voices
set -e
DATA="${DATA_DIR:-$(cd "$(dirname "$0")/.." && pwd)/server/data}"
ARCH="$(uname -m)"; case "$ARCH" in x86_64) PKG=piper_linux_x86_64.tar.gz;; aarch64|arm64) PKG=piper_linux_aarch64.tar.gz;; *) echo "Unsupported CPU $ARCH"; exit 1;; esac
mkdir -p "$DATA/piper-voices"
curl -L -o /tmp/piper.tgz "https://github.com/rhasspy/piper/releases/download/2023.11.14-2/$PKG"
tar xzf /tmp/piper.tgz -C "$DATA"
VOICES="https://huggingface.co/rhasspy/piper-voices/resolve/main"
for v in hi/hi_IN/rohan/medium/hi_IN-rohan-medium en/en_US/lessac/medium/en_US-lessac-medium; do
  curl -L -o "$DATA/piper-voices/$(basename $v).onnx" "$VOICES/$v.onnx"
  curl -L -o "$DATA/piper-voices/$(basename $v).onnx.json" "$VOICES/$v.onnx.json"
done
echo "Piper installed."
echo "  Program: $DATA/piper/piper"
echo "  Voices:  $DATA/piper-voices"
echo "Check each voice's licence in its model card on huggingface.co/rhasspy/piper-voices before commercial use."
