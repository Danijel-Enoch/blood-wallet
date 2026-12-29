// Effects only. Every rule, format and routing decision lives in wallet.wasm;
// every signature in triblood.wasm. This file opens windows, writes storage and
// makes HTTP requests when Blood says to, and decides nothing on its own.
//
// What cannot move into Wasm, and why: a service worker must have a JavaScript
// entry point, and `chrome.*` and `fetch` are JavaScript bindings a module with
// no imports cannot reach.
import { Triblood, toBytes } from './triblood.mjs'
import { seal, open as openVault } from './vault.js'

const LOCK_MINUTES = 15

const encoder = new TextEncoder()
const decoder = new TextDecoder()

// ------------------------------------------------------- the Blood module

/// One export, JSON in and JSON out. The reply grows the buffer rather than
/// truncating, because a silently cut approval screen is a safety bug.
class Wallet {
  #e
  constructor(exports) {
    this.#e = exports
    exports.__wasm_call_ctors?.()
  }

  static async load(source) {
    const bytes = await (await source).arrayBuffer()
    const { instance } = await WebAssembly.instantiate(bytes, {})
    return new Wallet(instance.exports)
  }

  call(op, input = {}) {
    const opBytes = encoder.encode(op)
    const inBytes = encoder.encode(JSON.stringify(input))
    let cap = 1 << 16
    for (;;) {
      const reply = this.#once(opBytes, inBytes, cap)
      if (reply !== null) {
        if (reply.error) {
          const err = new Error(reply.error.message)
          err.code = reply.error.code
          throw err
        }
        return reply
      }
      cap *= 8
      if (cap > 1 << 24) throw new Error(`wallet_call ${op}: reply too large`)
    }
  }

  // Returns null when the output buffer was too small.
  #once(opBytes, inBytes, cap) {
    const opPtr = this.#put(opBytes)
    const inPtr = this.#put(inBytes)
    const outPtr = this.#e.blood_alloc(cap, 16) >>> 0
    if (!opPtr || !inPtr || !outPtr) throw new Error('wallet_call: out of memory')
    try {
      const n = this.#e.wallet_call(opPtr, opBytes.length, inPtr, inBytes.length, outPtr, cap)
      if (n === -5) return null
      if (n < 0) throw new Error(`wallet_call failed (${n})`)
      // Read before any further allocation: growing memory detaches the buffer.
      return JSON.parse(decoder.decode(new Uint8Array(this.#e.memory.buffer, outPtr, n)))
    } finally {
      this.#e.blood_free(opPtr, opBytes.length)
      this.#e.blood_free(inPtr, inBytes.length)
      this.#e.blood_free(outPtr, cap)
    }
  }

  #put(bytes) {
    const ptr = this.#e.blood_alloc(bytes.length, 16) >>> 0
    if (ptr) new Uint8Array(this.#e.memory.buffer, ptr, bytes.length).set(bytes)
    return ptr
  }
}

let walletModule = null
let triModule = null

async function blood() {
  // The same module the popup renders with: host.js loads it under this fixed
  // name, and shipping one binary for both keeps the rules and the screens in step.
  if (!walletModule) walletModule = await Wallet.load(fetch(chrome.runtime.getURL('surface.wasm')))
  return walletModule
}

async function signer() {
  if (!triModule) triModule = await Triblood.load(fetch(chrome.runtime.getURL('triblood.wasm')))
  return triModule
}

// ---------------------------------------------------------------- storage

const local = {
  get: keys => chrome.storage.local.get(keys),
  set: obj => chrome.storage.local.set(obj),
}
// Cleared when the browser closes and unreadable by pages. The unlocked account
// lives here rather than in a variable because MV3 stops this worker after a few
// seconds idle, which would otherwise re-prompt for the password on every click.
const session = {
  get: keys => chrome.storage.session.get(keys),
  set: obj => chrome.storage.session.set(obj),
  clear: () => chrome.storage.session.clear(),
}

async function account() {
  const { account } = await session.get('account')
  return account ?? null
}

async function settings() {
  const w = await blood()
  const table = w.call('chains')
  const { chainId, connected } = await local.get(['chainId', 'connected'])
  return { chainId: chainId ?? table.default, connected: connected ?? {}, table }
}

// ------------------------------------------------------------------- rpc

function rpcError(code, message) {
  const err = new Error(message)
  err.code = code
  return err
}

async function rpcCall(chainId, method, params = []) {
  const { table } = await settings()
  const chain = table.chains.find(c => c.id === chainId)
  if (!chain) throw rpcError(4901, `Unknown chain ${chainId}`)
  const res = await fetch(chain.rpc, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method, params }),
  })
  if (!res.ok) throw rpcError(-32603, `RPC ${res.status}`)
  const body = await res.json()
  if (body.error) throw rpcError(body.error.code ?? -32603, body.error.message ?? 'RPC error')
  return body.result
}

// ------------------------------------------------------- approval windows

const waiting = new Map()
let nextId = 1

function ask(screen) {
  const id = String(nextId++)
  return new Promise((resolve, reject) => {
    waiting.set(id, { screen, resolve, reject })
    chrome.windows.create({
      url: chrome.runtime.getURL(`popup.html?req=${id}`),
      type: 'popup', width: 376, height: 640,
    }).then(win => {
      const entry = waiting.get(id)
      if (entry) entry.windowId = win.id
    })
  })
}

// A popup closed without a decision is a rejection, which is what a page expects
// when a user dismisses a prompt.
chrome.windows.onRemoved.addListener(windowId => {
  for (const [id, entry] of waiting) {
    if (entry.windowId === windowId) {
      waiting.delete(id)
      entry.reject(rpcError(4001, 'User rejected the request'))
    }
  }
})

function settle(id, approved) {
  const entry = waiting.get(id)
  if (!entry) return
  waiting.delete(id)
  if (entry.windowId !== undefined) chrome.windows.remove(entry.windowId).catch(() => {})
  if (approved) entry.resolve(true)
  else entry.reject(rpcError(4001, 'User rejected the request'))
}

// ----------------------------------------------------------- page methods

async function handle(method, params, origin) {
  const w = await blood()
  const { chainId, connected } = await settings()
  const acct = await account()
  const raw = JSON.stringify(params ?? [])

  const decided = w.call('route', {
    method, chain_id: chainId, address: acct?.address ?? '',
    allowed: !!connected[origin], unlocked: !!acct, params: raw,
  })
  if (decided.route === 'local') return decided.result
  if (decided.route === 'read') return rpcCall(chainId, method, params)

  const kind = decided.kind
  const tx = kind === 'tx' ? await fill(w, raw, acct, chainId) : {}
  await ask(w.call('describe', {
    kind, origin, chain_id: chainId, address: acct?.address ?? '',
    now: Math.floor(Date.now() / 1000), params: raw, tx,
  }))
  return CARRY_OUT[kind]({ w, raw, tx, acct, chainId, connected, origin })
}

/// Blood says which reads a transaction is missing; this runs them.
async function fill(w, raw, acct, chainId) {
  const { calls } = w.call('plan', { params: raw, address: acct.address })
  const got = {}
  for (const call of calls) {
    // A failing gas estimate means the transaction would revert. That is the
    // user's business, so it surfaces rather than being papered over with a
    // guess; a missing tip quote is cosmetic and Blood has a default for it.
    const result = call.need === 'tip'
      ? await rpcCall(chainId, call.method, JSON.parse(call.params)).catch(() => null)
      : await rpcCall(chainId, call.method, JSON.parse(call.params))
    got[call.need] = call.need === 'block'
      ? (result ? JSON.stringify(result) : '')
      : (result ?? '')
  }
  return w.call('apply', { params: raw, got }).tx
}

/// What to do once the user has approved. Each entry is an effect, not a choice:
/// the choice was made in `route` and shown by `describe`.
const CARRY_OUT = {
  async connect({ acct, connected, origin }) {
    connected[origin] = true
    await local.set({ connected })
    broadcast('accountsChanged', [acct.address])
    return [acct.address]
  },

  async sign({ w, raw, acct }) {
    const { message_hex } = w.call('inputs', { kind: 'sign', params: raw })
    return (await signer()).signMessage(acct.privateKey, toBytes(message_hex))
  },

  async typed({ w, raw, acct }) {
    const { typed_index } = w.call('inputs', { kind: 'typed', params: raw })
    const payload = JSON.parse(raw)[typed_index]
    if (payload === undefined) throw rpcError(-32602, 'No typed-data payload in params')
    return (await signer()).signTypedData(acct.privateKey, payload)
  },

  async tx({ w, tx, acct, chainId }) {
    const payload = w.call('sign_tx', { tx, chain_id: chainId }).tx
    const signed = (await signer()).signTransaction(acct.privateKey, payload)
    return rpcCall(chainId, 'eth_sendRawTransaction', [signed])
  },

  async chain({ w, raw }) {
    const { chain_id } = w.call('inputs', { kind: 'chain', params: raw })
    await local.set({ chainId: chain_id })
    broadcast('chainChanged', chain_id)
    return null
  },
}

function broadcast(event, data) {
  chrome.tabs.query({}, tabs => {
    for (const tab of tabs) {
      if (tab.id !== undefined) {
        chrome.tabs.sendMessage(tab.id, { kind: 'event', event, data }).catch(() => {})
      }
    }
  })
}

// --------------------------------------------------------------- UI methods

async function ui(op, payload) {
  const w = await blood()
  switch (op) {
    case 'state': {
      const { vault } = await local.get('vault')
      if (!vault) return { screen: 'onboard' }
      const acct = await account()
      if (!acct) return { screen: 'locked' }
      const { chainId } = await settings()
      const pending = payload?.req ? waiting.get(payload.req) : null
      if (pending) return pending.screen
      const balance = await rpcCall(chainId, 'eth_getBalance', [acct.address, 'latest']).catch(() => '')
      return w.call('home', {
        address: acct.address, chain_id: chainId, balance, note: payload?.note ?? '',
      })
    }

    case 'decide':
      settle(payload.req, payload.approved)
      return { ok: true }

    case 'create':
      return { phrase: (await signer()).createMnemonic(12) }

    case 'save': {
      const tb = await signer()
      const phrase = payload.phrase.trim().replace(/\s+/g, ' ')
      if (!tb.mnemonicIsValid(phrase)) throw new Error('That is not a valid recovery phrase')
      await local.set({ vault: await seal(phrase, payload.password), connected: {} })
      await unlock(payload.password)
      return { ok: true }
    }

    case 'unlock':
      await unlock(payload.password)
      return { ok: true }

    case 'lock':
      await session.clear()
      broadcast('accountsChanged', [])
      return { ok: true }

    case 'address': {
      const acct = await account()
      return { address: acct?.address ?? null }
    }

    default:
      throw new Error(`Unknown ui op ${op}`)
  }
}

async function unlock(password) {
  const { vault } = await local.get('vault')
  const phrase = await openVault(vault, password)
  const { address, privateKey } = (await signer()).accountFromPhrase(phrase, 0)
  await session.set({ account: { address, privateKey } })
  chrome.alarms.create('lock', { delayInMinutes: LOCK_MINUTES })
  broadcast('accountsChanged', [address])
}

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === 'lock') {
    session.clear()
    broadcast('accountsChanged', [])
  }
})

// ------------------------------------------------------------------ wiring

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.kind === 'rpc') {
    // The origin comes from the content script's own frame, not the page body.
    const origin = sender.origin ?? msg.origin
    handle(msg.method, msg.params ?? [], origin).then(
      result => reply({ result }),
      error => reply({ error: { code: error.code ?? -32603, message: error.message } }),
    )
    return true
  }
  if (msg?.kind === 'ui') {
    ui(msg.op, msg.payload).then(
      result => reply({ result }),
      error => reply({ error: { message: error.message } }),
    )
    return true
  }
  return false
})
