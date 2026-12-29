# Blood Wallet — roadmap

An Ethereum wallet browser extension written in [Blood](https://blood-lang.org/), drawn with
the Blood UI design-system kit and signing through
[triblood](https://danijel-enoch.github.io/triblood/).

Current state: **connects to dApps and signs.** The provider, the approval screens, the
routing table, key storage and the Uniswap path all work. What remains is wallet-side
screens (send, activity, settings), ERC-20 discovery, and the audit that has to happen
before any of this touches mainnet.

## The rule the plan is built around

Blood is early pre-alpha, and triblood says plainly that its cryptography is unaudited and
its u256 and secp256k1 code is not constant-time. So the order of work was: everything that
is safe to get wrong first, keys last, and mainnet not at all until phase 9. The default
network is Sepolia and the transaction approval screen says so on every confirmation.

---

## Phase 0 — Toolchain *(done)*

`blood 0.0.26` under `~/.blood`; `wasm-ld` from `brew install lld` for the Wasm target. The
agent skill ships with the toolchain at `share/skill/SKILL.md`.

Inner loop `blood test`; finish gate `blood check` + `blood lint` + `blood build`.

## Phase 1 — The popup, drawn *(done)*

Home and approval screens in `pkg/ui`, with every colour resolved through `ui.tokens`
(`Tone` for surfaces, `Ink` for text) so one constant switches the whole popup between
themes. Controls are `ui.kit`. Headless tests through `ui.Scene` + `ui.FakeShell`.

## Phase 2 — Running in Chrome *(done)*

`surface.wasm` built for `wasm32-unknown-unknown`, loaded by the `ui.web` browser host in an
MV3 popup with `'wasm-unsafe-eval'` in the page CSP.

Two anchored patches, applied at build time, expose the Wasm instance so the popup can hand
the Blood module its state: `window.js` returns `exports` and `handle`, and `host.js` calls
an `onWindow` hook. They fail the build loudly if `ui.web` moves, rather than silently
skipping.

### Fixed along the way: clipped text

The browser host measures a text run a few pixels short of what Canvas paints, so the last
glyph of every label was cut off. Container width, hugging, `clip_children` and padding all
made no difference — the clip is the text node's own measured bounds. Measurement includes a
trailing space, so `fits()` in `main.blood` appends one and buys back the slack. It is
marked as a shortcut: drop it when `ui.web` measures Canvas runs exactly.

## Phase 3 — Everything in Blood *(done)*

The wallet's logic lives in Wasm compiled from Blood, not in the extension's JavaScript.

| Blood | Owns |
|---|---|
| `policy.blood` | the routing table: local, read, approve or refuse, and the gate before any approval |
| `describe.blood` | every approval screen, and all parsing of page-supplied params |
| `num.blood` | quantity parsing and formatting as integers end to end |
| `fees.blood` | which node reads a transaction needs, and the EIP-1559 fee ceiling |
| `chains.blood` | the network list |
| `api.blood` | `wallet_call`, one export, JSON in and JSON out |

The JavaScript that remains is transport and effects with no decisions in it. What cannot
move, and why, is in the README: EIP-1193 is a JavaScript interface, MV3 service workers
need a JavaScript entry point, and `chrome.*` and `fetch` are JavaScript bindings a module
with no imports cannot reach.

## Phase 4 — Storage and keys *(done, with a caveat)*

- The recovery phrase is encrypted with PBKDF2-SHA-256 (600k iterations) and AES-GCM
  through WebCrypto, and stored in `chrome.storage.local`.
- The unlocked account lives in `chrome.storage.session`, which is cleared when the browser
  closes and unreadable by pages. It is there rather than in a variable because MV3 stops
  the worker after seconds of idle, which would otherwise re-prompt on every click.
- Auto-lock after 15 minutes, via `chrome.alarms`.
- Onboarding and unlock are native HTML password fields on purpose: that is what a password
  manager, a screen reader and the browser's own autofill expect.

**The caveat:** key derivation and signing run through triblood's unaudited code. This is
fine on a testnet and is not fine with real funds.

## Phase 5 — dApp connectivity *(done)*

- EIP-1193 provider injected in the page's own world; EIP-6963 announcement, so it coexists
  with other installed wallets instead of fighting over `window.ethereum` — verified against
  five other wallets installed in the same browser.
- Connect, per-origin permission, `eth_accounts` revealing nothing until connected.
- `personal_sign`, `eth_signTypedData_v4`, `eth_sendTransaction`,
  `wallet_switchEthereumChain`.
- `wallet_addEthereumChain` and `wallet_watchAsset` refused: both let a page choose what the
  wallet shows or talks to.
- Anything not in the routing table is refused, so a method added to Ethereum later cannot
  reach a key by default.

## Phase 6 — Transactions *(done)*

Nonce, gas and fees are filled from the node following Blood's plan, folded back by Blood,
and signed by triblood as a type-2 transaction. The fee ceiling is two base fees plus the
tip, which covers the 12.5%-per-block rise for several blocks.

A failing gas estimate surfaces rather than being replaced with a guess: it means the
transaction would revert, and that is the user's business.

## Phase 7 — What a user is actually shown *(done)*

The approval screen is the whole security model, so it is where the care went.

- An unlimited allowance reads `Unlimited`, not as a 49-digit number — the difference
  between losing one trade and losing the balance.
- A Permit2 expiry reads as a duration, not as unix seconds.
- An `approve` call has its spender and allowance read out of the calldata.
- The origin is shown verbatim and never truncated.
- A hex `personal_sign` message is decoded so it can be read, and the bytes that get signed
  are chosen by Blood so the displayed message and the signed message cannot diverge.
- An unknown selector is shown as the selector. The wallet does not invent a name for a call
  it cannot read.

---

## Still to do

### Wallet-side screens
Send, activity, settings (network picker, address book, connected sites), and the
account list. Only Send has a stub today, and it says so.

### ERC-20 balances
The token list is empty. It needs `eth_call` against a balance-of multicall plus a token
list per chain, with decimals read from the contracts rather than a hardcoded map.
Token names and symbols are attacker-controlled strings and must be rendered as untrusted
text next to any amount.

### Known issues
- `execute(bytes,bytes[],uint256)` and other long values overflow the approval card's value
  column. Needs truncation with a middle ellipsis, not a clip.
- A popup closed mid-flow rejects the request correctly, but a service-worker restart
  during an approval drops the pending promise and the page sees a generic error.
- No test covers the JavaScript shell; the Blood side has 28.

### Before mainnet
- An external review of the routing table, the approval screens and the key handling.
- A decision on crypto: either triblood's code gets audited, or signing moves to an audited
  library and Blood keeps the policy and the interface.
- Reproducible builds with published hashes for both Wasm modules.
- Hardware wallet support, which removes the key-handling question entirely.

### Out of scope for now
Non-EVM chains, ERC-4337 account abstraction, NFTs, and Firefox or Safari packaging.
