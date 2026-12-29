# Blood Wallet

An Ethereum wallet browser extension written in [Blood](https://blood-lang.org/). The
interface is the Blood UI design-system kit (`pkg/ui`, `ui.kit`, `ui.tokens`); the signing,
ABI and EIP-712 work is [triblood](https://danijel-enoch.github.io/triblood/).

It connects to dApps over EIP-1193 and announces itself over EIP-6963, which is how
[Uniswap](https://app.uniswap.org/) finds a wallet.

> **Not for funds you cannot lose.** Blood is early pre-alpha, and triblood states that its
> cryptography is unaudited and its u256 and secp256k1 code is not constant-time. The
> default network is Sepolia for that reason.

## Everything is Blood

The wallet's rules, formats and screens are all in Wasm compiled from Blood. The JavaScript
holds no policy at all — it opens windows, writes storage and makes HTTP requests when
Blood tells it to.

```
 page  ──EIP-1193──▶  inpage.js  ──▶  content.js  ──▶  background.js
                       (transport)     (transport)      (effects only)
                                                              │
                                     ┌────────────────────────┴───────────┐
                                     ▼                                    ▼
                              surface.wasm  (Blood)              triblood.wasm (Blood)
                              route · describe · plan            keys · signing · ABI
                              apply · sign_tx · home             EIP-712 · EIP-1559
                              chains · the whole UI
```

Two Wasm exports are the entire boundary. `wallet_call(op, input, out)` takes JSON and
returns JSON for the seven policy operations; `host_push` / `host_take` hand the UI its
state and collect the user's decision.

**What stays JavaScript, and why.** `window.ethereum` must be a JavaScript object — EIP-1193
is defined as a JavaScript interface, and a page calls it from JavaScript. An MV3 service
worker must have a JavaScript entry point. `chrome.*` and `fetch` are JavaScript bindings
that a Wasm module with no imports cannot reach. Blood's own browser UI host
(`host.js`, `window.js`, `render.js`) ships with `pkg/ui` for the same reason.

One deliberate exception: `vault.js` encrypts the recovery phrase with WebCrypto
(PBKDF2-SHA-256, AES-GCM). Doing that in Blood would mean putting the one secret that
cannot be rotated behind unaudited, non-constant-time code, which would be worse than the
dependency.

## What is here

| File | Holds |
|---|---|
| `theme.blood` | the palette, read out of `ui.tokens` — `Tone` for surfaces, `Ink` for text |
| `state.blood` | the UI state the shell pushes in and the decision it reads back |
| `main.blood` | `draw` and `on` for the home and approval screens, plus a native-window `main` |
| `policy.blood` | the routing table — which methods are local, read, approved or refused |
| `describe.blood` | what a user is shown before approving, and all parsing of page input |
| `chains.blood` | the networks this wallet will use |
| `num.blood` | integer quantity parsing and formatting; no float touches a balance |
| `fees.blood` | which node reads a transaction needs, and the EIP-1559 fee policy |
| `api.blood` | the `wallet_call` dispatcher |
| `web.blood` | the UI's Wasm surface and the `host_push` / `host_take` channel |
| `extension/` | the MV3 manifest, the provider, the relay, and the effects worker |

## Build and install

Needs `wasm-ld`, which Xcode does not ship:

```sh
brew install lld
export PATH="$HOME/.blood/bin:$PATH"
tools/build-extension.sh
```

Then `chrome://extensions` → Developer mode → Load unpacked → `dist/`.

The script clones [triblood](https://github.com/Danijel-Enoch/triblood) into `.cache/` and
builds it; set `TRIBLOOD=/path/to/checkout` to build against your own copy. The browser host
JavaScript is copied out of the `ui.web` package cache so it stays in step with the compiler,
with two anchored patches that expose the Wasm instance to the popup.

## Develop

```sh
blood test     # 28 tests: routing, formatting, Permit2 parsing, fee policy, UI render
blood run      # the popup in a native window
blood check && blood lint
```

The UI tests run headless through `ui.Scene` and `ui.FakeShell` — no window, no GPU.

## Using it with Uniswap

Open `app.uniswap.org`, choose **Blood Wallet** in the wallet list, and approve the
connection. Supported: `eth_requestAccounts`, `eth_accounts`, `eth_chainId`,
`personal_sign`, `eth_signTypedData_v4` (including Permit2), `eth_sendTransaction`,
`wallet_switchEthereumChain`, `wallet_getPermissions`, and the read methods a dApp needs.

`wallet_addEthereumChain` is refused on purpose: letting a page name its own RPC endpoint
turns a wallet into a proxy for a chain the user never chose. Networks come from
`chains.blood`.

Approval screens name what is actually being granted. An unlimited allowance reads
`Unlimited` rather than as a 49-digit number, a Permit2 expiry reads as a duration, and an
`approve` call has its spender and allowance read out of the calldata.

## License

MIT
