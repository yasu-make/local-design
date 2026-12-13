#!/bin/bash
# Refresh the static fallback and previews from the editable Icon Composer document.
set -euo pipefail
cd "$(dirname "$0")/.."
tool="$(xcode-select -p)/../Applications/Icon Composer.app/Contents/Executables/ictool"
mkdir -p artifacts/icons
for appearance in Default Dark; do
  "$tool" "$PWD/desktop/Local Design.icon" --export-image \
    --output-file "$PWD/artifacts/icons/$appearance.png" --platform macOS \
    --rendition "$appearance" --width 1024 --height 1024 --scale 1
done
sips --matchTo "/System/Library/ColorSync/Profiles/sRGB Profile.icc" \
  artifacts/icons/Default.png --out desktop/icon.png
# Store a portable 8-bit RGBA image for builds without Xcode.
node --input-type=module <<'JS'
import { PNG } from "pngjs";
import { readFileSync, writeFileSync } from "node:fs";
const file = "desktop/icon.png";
const { width, height, data } = PNG.sync.read(readFileSync(file));
writeFileSync(file, PNG.sync.write({ width, height, data }));
JS
