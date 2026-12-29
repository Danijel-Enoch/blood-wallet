# Blood Wallet

An Ethereum wallet browser extension written in [Blood](https://blood-lang.org/), drawn with
the Blood UI design-system kit (`pkg/ui`, `ui.kit`, `ui.tokens`).

**This is a user interface and nothing else.** No keys, no RPC, no chain, no `dApp`
connectivity — see [ROADMAP.md](ROADMAP.md) for the order those arrive in. Every balance,
address and token figure in the popup is placeholder copy.

Blood itself is early pre-alpha and its cryptography and TLS are unaudited. Do not put
real funds anywhere near this.

## What is here

| File | Holds |
|---|---|
| `theme.blood` | the palette, read out of `ui.tokens` — `Tone` for surfaces, `Ink` for text |
| `main.blood` | `State`, `Msg`, `draw`, `on`, and a native-window `main` for fast iteration |
| `main_tests.blood` | headless render and interaction tests — no window, no GPU |
| `web.blood` | the Wasm export layer binding the popup to `ui.web.Surface` |
| `extension/` | `MV3` manifest and the popup page `host.js` mounts into |
| `tools/build-extension.sh` | builds `dist/` — the loadable extension |

## Run it

Install Blood, then:

```sh
export PATH="$HOME/.blood/bin:$PATH"
blood test     # headless UI tests
blood run      # the popup in a native window, for iteration
```

`blood check` and `blood lint` are the finish gate.

## Build the extension

Needs `wasm-ld`, which Xcode does not ship:

```sh
brew install lld
tools/build-extension.sh
```

Then `chrome://extensions` → Developer mode → Load unpacked → `dist/`.

Known issue: in the browser the last glyph of a text run is clipped inside styled containers.
It is not a width problem — see "Known issue" in [ROADMAP.md](ROADMAP.md) for what has been
ruled out and what to try next.

The browser host JavaScript (`host.js`, `window.js`, `render.js`, `editor.js`, `abi.js`,
`trap.js`) is not vendored here. It ships inside the `ui.web` package and the build script
copies it out of the package cache, so it stays in step with the compiler.

## Design system

Nothing in this repository picks a colour. `theme.blood` resolves `ui.tokens.Tone` for
surfaces and `ui.tokens.Ink` for text, so one constant switches the whole popup between the
dark and light themes and the kit's WCAG contrast helpers keep applying. Controls come from
`ui.kit` — buttons, tabs, badges, dividers, avatars — rather than being hand-rolled.

## License

MIT
