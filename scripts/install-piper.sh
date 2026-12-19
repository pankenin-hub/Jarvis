#!/usr/bin/env bash
# Installiert die Offline-Stimme Piper und deutsche Stimmen nach ~/.local/share/jarvis/piper
# Aufruf: bash scripts/install-piper.sh
set -euo pipefail
DIR="$HOME/.local/share/jarvis/piper"
mkdir -p "$DIR/voices"
cd "$DIR"

if [ ! -x "$DIR/piper/piper" ]; then
  echo "Lade Piper …"
  curl -fL -o piper.tar.gz https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_linux_x86_64.tar.gz
  tar -xzf piper.tar.gz
  rm piper.tar.gz
fi

BASE=https://huggingface.co/rhasspy/piper-voices/resolve/main/de/de_DE
for v in thorsten/high/de_DE-thorsten-high thorsten_emotional/medium/de_DE-thorsten_emotional-medium karlsson/low/de_DE-karlsson-low; do
  name=$(basename "$v")
  if [ ! -f "voices/$name.onnx" ]; then
    echo "Lade Stimme $name …"
    curl -fL -o "voices/$name.onnx" "$BASE/$v.onnx"
    curl -fL -o "voices/$name.onnx.json" "$BASE/$v.onnx.json"
  fi
done
echo "Fertig. Piper liegt in $DIR"
