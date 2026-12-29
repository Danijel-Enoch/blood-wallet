#!/bin/sh
# Builds the Blood popup to WebAssembly and assembles a loadable MV3 extension in dist/.
#
# Needs `wasm-ld` on PATH (Homebrew: `brew install lld`). Everything else comes from
# the Blood toolchain and the `ui.web` package cache.
set -eu

root=$(cd -- "$(dirname -- "$0")/.." && pwd)
out="$root/dist"

command -v blood >/dev/null || { echo 'blood not on PATH: export PATH="$HOME/.blood/bin:$PATH"' >&2; exit 1; }
command -v wasm-ld >/dev/null || { echo 'wasm-ld not on PATH: brew install lld' >&2; exit 1; }

# The browser host JS ships inside the ui.web package, not this repo.
js=$(blood pkg info ui.web | sed -n 's/^  cached: //p')/js
[ -d "$js" ] || { echo "ui.web js not found at $js (run: blood pkg fetch)" >&2; exit 1; }

rm -rf "$out"
mkdir -p "$out"
blood build wallet --emit cdylib --target wasm32-unknown-unknown -o "$out/surface.wasm"
cp "$root/extension/manifest.json" "$root/extension/popup.html" "$out/"
cp "$js/abi.js" "$js/trap.js" "$js/host.js" "$js/window.js" "$js/render.js" "$js/editor.js" "$out/"
# The package cache is read-only, so the copies arrive unwritable.
chmod -R u+w "$out"

echo "built $out — load it with chrome://extensions → Developer mode → Load unpacked"
