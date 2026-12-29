# Blood Wallet — roadmap

An Ethereum wallet browser extension written in [Blood](https://blood-lang.org/), drawn
with the Blood UI design-system kit (`pkg/ui`, `ui.kit`, `ui.tokens`).

Current state: **phase 1 done, phase 2 blocked on one tool.** There is no chain code, no
RPC, no key material and no `dApp` surface anywhere in this repository yet. Every figure
in the popup is placeholder copy.

## Why these phases are in this order

Blood is early pre-alpha, and its own documentation says the cryptography and TLS are
unaudited and must not be used in production. That single fact sets the shape of this
plan: all the UI, layout, accessibility and interaction work happens first, against
static data, where being pre-alpha costs nothing. Key material arrives last, and only
behind an explicit decision about whose crypto signs (phase 5).

---

## Phase 0 — Toolchain *(done)*

- `blood 0.0.26` installed under `~/.blood`; `export PATH="$HOME/.blood/bin:$PATH"`.
- `blood new` package, with `ui`, `ui.app`, `ui.tokens` and `ui.web` as dependencies.
- The agent skill for Blood ships with the toolchain at
  `~/.blood/toolchains/v0.0.26/share/skill/SKILL.md`; read it before editing `.blood`.

Inner loop: `blood test`. Finish gate: `blood check` + `blood lint` + `blood build`.

## Phase 1 — The popup, drawn *(done)*

| File | Holds |
|---|---|
| `theme.blood` | the palette, read out of `ui.tokens` — `Tone` for surfaces, `Ink` for text |
| `main.blood` | `State`, `Msg`, `draw`, `on`, and a native-window `main` for fast iteration |
| `main_tests.blood` | headless render and interaction tests, no window and no GPU |

What is on screen: account chip with a copyable address, network badge, total balance,
Send / Receive / Swap, a Tokens / Activity tab pair, and a holdings list.

Two things to keep doing from here:

- **No colour is invented.** `tone(.Raised)` and `ink(.Quiet)` resolve through
  `ui.tokens.Theme`, so one line switches the whole popup to the light theme, and the
  kit's WCAG contrast helpers keep applying.
- **Every screen gets a headless test.** `ui.Scene.open` + `ui.FakeShell` + `ui.OutlineText`
  run `draw` and `on` with no window, so the UI is testable in CI from day one.

## Phase 2 — Running in Chrome *(next)*

The popup is a WebAssembly module in an `MV3` extension. The Blood side is written
(`web.blood` exports `open_surface`, `step_surface`, `edit_surface` and the
`read_surface_*` planes, adapted from `tools/ui-preview/frame.blood` upstream); the
browser host (`host.js`, `window.js`, `render.js`, `editor.js`, `abi.js`, `trap.js`) ships
inside the `ui.web` package and is copied in by `tools/build-extension.sh`.

- [x] Wasm export layer bound to `ui.web.Surface<Msg>`
- [x] `MV3` manifest with `'wasm-unsafe-eval'` in `extension_pages` — without it Chrome
      refuses to instantiate the module
- [x] 360×600 popup shell carrying the `#surface` / `#back` / `#labels` / `#access` nodes
      `host.js` requires
- [x] **`wasm-ld` on `PATH`** (`brew install lld`) — Blood's wasm target links with it and
      Xcode does not ship it
- [x] `tools/build-extension.sh` runs end to end; `dist/surface.wasm` is ~830 KB and the
      popup paints in Chrome
- [ ] **Text is clipped by a few pixels at the end of every run** inside styled containers —
      see "Known issue" below. Fix before phase 3 adds more text.
- [ ] A size budget for `surface.wasm`, recorded per release
- [ ] Measure first paint on the Canvas 2D fallback path, not only on WebGPU; a popup is a
      short-lived page and the renderer prefers WebGPU

### Known issue: clipped text in the web host

In the browser the last glyph of a text run is cut off inside the token rows and the address
chip (`Ethereum` renders as `Ethereun`, `0x71C7…976F` loses the `F`). Text directly under the
root column renders whole.

What has been ruled out: it is not available width. Making the inner columns `.Fill`, hugging
them, and adding trailing padding to both the text style and the containing box all leave the
clipping pixel-identical. The upstream `ui.web` notes say the browser host maps Canvas fonts
across the `FACE_*` slots with *approximate* `OutlineText` measurement, so the likely cause is
a measured run width a few percent short of what Canvas paints, with the overflow clipped by
the nearest rounded container.

Next things to try: render the same view through `blood run` to confirm the native window is
correct and isolate this to the web host; compare `read_surface_runs` widths against
`ctx.measureText` in `render.js`; then raise it upstream with a minimal reproduction.

## Phase 3 — The rest of the UI, still with no chain

Each screen lands with its headless test, using the same placeholder data.

- Onboarding: create / import, the seed-phrase screens, confirmation
- Lock screen and an idle auto-lock timer (the timer is real; the unlock is not)
- Send: recipient field, amount with a max button, asset picker, fee tier, review
- Receive: address and a QR code
- Swap: pair picker, quote panel, slippage, review
- Activity: a populated list, per-transaction detail, pending and failed states
- Settings: networks, tokens, address book, theme, connected sites
- Empty, loading and error states for all of the above (`ui.kit` has skeletons, spinners,
  toasts and dialogs; use them rather than inventing any)
- Keyboard order and screen-reader names checked on every screen — `pkg/ui` projects an
  accessibility tree into real HTML buttons and inputs, so this is testable, not aspirational

Exit criterion: a reviewer can walk every screen in the popup and never reach a dead end.

## Phase 4 — Storage and state

- Persist settings, the address book and the token list through `chrome.storage` behind one
  narrow Blood-side interface, so phase 5 can move the secrets elsewhere without touching
  the UI
- Service worker for anything that must outlive the popup; the popup is torn down on close
- Session state: which account, which network, lock state

Still no key material. A wallet that forgets its *preferences* is annoying; one that
mishandles a seed phrase is a loss event, which is why they are separated by a phase.

## Phase 5 — Keys *(the decision point)*

**Read this before writing any of it.** Blood's `std.crypto`, `std.hash`, `pkg/secp256k1`,
`pkg/bls` and the TLS packages are explicitly unaudited pre-alpha, and the ownership
checker has known gaps. Shipping a seed phrase through them to real users is not a defensible
choice today. So this phase begins with a written decision, not with code:

1. **Audited crypto, Blood UI.** Keygen, `BIP-39`/`BIP-32` derivation and signing run in
   an audited JS/Wasm library in the extension; Blood owns only the interface. Recommended.
2. **Blood crypto, testnet only.** `pkg/secp256k1` behind a build flag that refuses mainnet
   chain IDs, as a contribution to Blood rather than a product.
3. **Wait.** Ship phases 1–4 as an interface shell until Blood's crypto is audited.

Whichever is chosen: keys never enter `draw`, never enter a `Msg`, and never cross the
Wasm boundary as a plain string. Use `std.crypto.Secret` and `std.Redacted` for anything
that must be held, and zero it on exit.

## Phase 6 — Reading the chain

- `eth_getBalance`, `eth_call` for `ERC-20` balances, `eth_getLogs` for history
- Network list with chain IDs, decimals from the token contracts, not from a hardcoded map
- Price lookups kept strictly cosmetic, so a dead price feed never blocks a send
- Fee estimation: `EIP-1559` base fee plus tip
- The request layer behind Blood's effects (`needs { ... }`), so every screen's tests keep
  running against a fake provider with no network

A note from the standard library that matters here: token amounts are integers in a token's
own decimals. Keep them as integers end to end and format only in `draw`. Floats in a balance
are how wallets lose money.

## Phase 7 — Transactions

- Build, sign and broadcast; nonce management; replacement and cancellation
- A review screen that shows the real decoded call, not a hex blob
- Pending → mined → confirmed, surviving a popup close (phase 4's worker earns itself here)

## Phase 8 — dApp connectivity

- `EIP-1193` provider injected by a content script, `EIP-6963` announcement so other
  wallets coexist
- The connect prompt, the per-site permission list, `eth_requestAccounts`,
  `wallet_switchEthereumChain`
- `personal_sign` and `eth_signTypedData_v4`, each with a review screen that renders the
  message a human can actually read

Treat every byte from a page as hostile input. The same applies to token names and symbols
read from chain: they are attacker-controlled strings, and a popup that renders them
unescaped next to an amount is a phishing surface.

## Phase 9 — Release

- Icons, store listing, a privacy policy that is true
- Reproducible build from a tagged commit, with the `surface.wasm` hash published
- An external review of phases 5, 7 and 8 before any mainnet default

---

## Out of scope for now

Hardware wallets, multi-chain beyond Ethereum and its L2s, `ERC-4337` account abstraction,
`NFT`s, and Firefox/Safari packaging. Each is a phase of its own once phase 8 holds.
