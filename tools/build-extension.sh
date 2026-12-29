#!/bin/sh
# Builds both Wasm modules and assembles a loadable MV3 extension in dist/.
#
#   surface.wasm   the Blood UI (this repository)
#   triblood.wasm  signing, ABI and EIP-712 (github.com/Danijel-Enoch/triblood)
#
# Needs `wasm-ld` on PATH (Homebrew: `brew install lld`). Point TRIBLOOD at a
# checkout to build against your own working copy instead of a fresh clone.
set -eu

root=$(cd -- "$(dirname -- "$0")/.." && pwd)
out="$root/dist"
tri="${TRIBLOOD:-$root/.cache/triblood}"

command -v blood >/dev/null || { echo 'blood not on PATH: export PATH="$HOME/.blood/bin:$PATH"' >&2; exit 1; }
command -v wasm-ld >/dev/null || { echo 'wasm-ld not on PATH: brew install lld' >&2; exit 1; }

# The browser host JS ships inside the ui.web package, not this repository.
js=$(blood pkg info ui.web | sed -n 's/^  cached: //p')/js
[ -d "$js" ] || { echo "ui.web js not found at $js (run: blood pkg fetch)" >&2; exit 1; }

if [ ! -d "$tri" ]; then
    echo "cloning triblood into $tri"
    mkdir -p "$(dirname "$tri")"
    git clone --depth 1 https://github.com/Danijel-Enoch/triblood.git "$tri"
fi
[ -f "$tri/packages/wasm/js/triblood.mjs" ] || { echo "not a triblood checkout: $tri" >&2; exit 1; }

rm -rf "$out"
mkdir -p "$out"

blood build wallet --emit cdylib --target wasm32-unknown-unknown -o "$out/surface.wasm"
( cd "$tri" && blood build triblood.wasm --emit cdylib --target wasm32-unknown-unknown -o "$out/triblood.wasm" )

cp "$root/extension/"*.json "$root/extension/"*.html "$root/extension/"*.js "$out/"
cp "$tri/packages/wasm/js/triblood.mjs" "$out/"
cp "$js/abi.js" "$js/trap.js" "$js/host.js" "$js/window.js" "$js/render.js" "$js/editor.js" "$out/"
# The package cache is read-only, so the copies arrive unwritable.
chmod -R u+w "$out"

# Two anchored edits let the popup reach the Wasm instance that host.js creates,
# so the Blood module can be handed state and asked for the user's decision.
# They fail loudly rather than silently skipping if upstream moves.
python3 - "$out" <<'PATCH'
import sys, pathlib

out = pathlib.Path(sys.argv[1])

def patch(name, anchor, replacement, marker):
    path = out / name
    text = path.read_text()
    if marker in text:
        return
    if text.count(anchor) != 1:
        raise SystemExit(f"{name}: anchor not found exactly once; ui.web changed, re-check the patch")
    path.write_text(text.replace(anchor, replacement, 1))

patch(
    "window.js",
    "  return {\n    get dead() { return dead },",
    "  return {\n    exports: e,\n    handle,\n    get dead() { return dead },",
    "exports: e,",
)
open_call = "    ui = await openWindow(bytes, posFinite(surface.clientWidth), height, matchMedia('(prefers-reduced-motion: reduce)').matches)"
patch("host.js", open_call, open_call + "\n    opts?.onWindow?.(ui)", "opts?.onWindow?.(ui)")
PATCH

echo "built $out — load it with chrome://extensions → Developer mode → Load unpacked"
