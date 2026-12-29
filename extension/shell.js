// Drives the popup. The Blood module owns every pixel of the wallet screens; this
// file only moves JSON between it and the background worker, and falls back to
// native HTML for the two screens that take a password.
//
// `host.js` is imported before the surface exists on purpose: it self-starts on
// import when it finds `#surface`, and we need to pass it `onWindow`.
import { start } from './host.js'

const params = new URLSearchParams(location.search)
const req = params.get('req')

const app = document.getElementById('app')
const form = document.getElementById('form')
const encoder = new TextEncoder()
const decoder = new TextDecoder()

let win = null
let pushed = ''
let note = ''

function ask(op, payload) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ kind: 'ui', op, payload }, reply => {
      if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message))
      if (reply?.error) return reject(new Error(reply.error.message))
      resolve(reply?.result)
    })
  })
}

// ------------------------------------------------------- the Blood surface

const SURFACE = `
  <div id="surface" data-height="600" role="group" aria-label="Blood Wallet">
    <canvas id="back" aria-hidden="true"></canvas>
    <canvas id="labels" aria-hidden="true"></canvas>
    <div id="access"></div>
  </div>`

async function mountSurface() {
  if (win) return
  app.innerHTML = SURFACE
  app.hidden = false
  form.hidden = true
  await start({ onWindow: w => { win = w } })
  if (!win) throw new Error('host.js did not report its window — check the build patch')
  setInterval(drain, 120)
}

function push(state) {
  const json = JSON.stringify(state)
  if (json === pushed || !win) return
  pushed = json
  const bytes = encoder.encode(json)
  const ptr = win.exports.blood_alloc(bytes.length, 16) >>> 0
  if (!ptr) return
  try {
    new Uint8Array(win.exports.memory.buffer, ptr, bytes.length).set(bytes)
    win.exports.host_push(win.handle, ptr, bytes.length)
  } finally {
    win.exports.blood_free(ptr, bytes.length)
  }
  nudge()
}

// `host_push` invalidates the scene, but host.js owns the frame loop and is asleep
// with no way to be told. `pointerleave` is its one listener that steps without
// changing anything: it reports the pointer as nowhere, which is true right after a
// state change the user did not make with the mouse.
function nudge() {
  document.getElementById('surface')?.dispatchEvent(new PointerEvent('pointerleave', { bubbles: false }))
}

// One word at a time is all the UI ever reports back.
function drain() {
  if (!win) return
  const cap = 32
  const ptr = win.exports.blood_alloc(cap, 16) >>> 0
  if (!ptr) return
  let word = ''
  try {
    const n = win.exports.host_take(win.handle, ptr, cap) >>> 0
    if (n > 0 && n <= cap) {
      word = decoder.decode(new Uint8Array(win.exports.memory.buffer, ptr, n))
    }
  } finally {
    win.exports.blood_free(ptr, cap)
  }
  if (word) act(word)
}

async function act(word) {
  switch (word) {
    case 'approve':
    case 'reject':
      if (!req) return
      await ask('decide', { req, approved: word === 'approve' })
      window.close()
      return
    case 'copy':
    case 'receive': {
      const { address } = await ask('address')
      if (!address) return
      await navigator.clipboard.writeText(address).catch(() => {})
      note = word === 'copy' ? 'copied' : address
      refresh()
      return
    }
    case 'swap':
      chrome.tabs.create({ url: 'https://app.uniswap.org/' })
      window.close()
      return
    case 'send':
      note = 'Send screen is not built yet'
      refresh()
      return
    default:
      return
  }
}

// ------------------------------------------------------- password screens

function html(strings, ...values) {
  // Values are escaped: the only dynamic text here is a recovery phrase and an
  // error message, and neither may ever become markup.
  return strings.reduce((out, part, i) => {
    const v = values[i - 1]
    const safe = v === undefined ? '' : String(v).replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]))
    return out + safe + part
  })
}

function showForm(markup) {
  app.hidden = true
  form.hidden = false
  form.innerHTML = markup
}

function onboarding(error = '') {
  showForm(html`
    <h1>Blood Wallet</h1>
    <p class="lead">Create a new recovery phrase, or paste one you already have.</p>
    ${error ? html`<p class="error">${error}</p>` : ''}
    <label for="phrase">Recovery phrase</label>
    <textarea id="phrase" rows="3" spellcheck="false" autocomplete="off"
      placeholder="twelve words, separated by spaces"></textarea>
    <button id="generate" class="ghost" type="button">Generate a new phrase</button>
    <label for="password">Password</label>
    <input id="password" type="password" autocomplete="new-password" placeholder="At least 8 characters">
    <button id="save" class="primary" type="button">Create wallet</button>
    <p class="fine">The phrase is encrypted with this password and stored in this browser
      profile. Nobody can recover it for you. This build uses unaudited cryptography —
      use a testnet account.</p>`)

  form.querySelector('#generate').addEventListener('click', async () => {
    const { phrase } = await ask('create')
    form.querySelector('#phrase').value = phrase
  })
  form.querySelector('#save').addEventListener('click', async () => {
    const phrase = form.querySelector('#phrase').value
    const password = form.querySelector('#password').value
    if (password.length < 8) return onboarding('Use a password of at least 8 characters.')
    try {
      await ask('save', { phrase, password })
      await refresh()
    } catch (err) {
      onboarding(err.message)
    }
  })
}

function locked(error = '') {
  showForm(html`
    <h1>Unlocked by you</h1>
    <p class="lead">Enter your password to use this wallet.</p>
    ${error ? html`<p class="error">${error}</p>` : ''}
    <label for="password">Password</label>
    <input id="password" type="password" autocomplete="current-password" autofocus>
    <button id="unlock" class="primary" type="button">Unlock</button>`)

  const submit = async () => {
    try {
      await ask('unlock', { password: form.querySelector('#password').value })
      await refresh()
    } catch (err) {
      locked(err.message)
    }
  }
  form.querySelector('#unlock').addEventListener('click', submit)
  form.querySelector('#password').addEventListener('keydown', ev => {
    if (ev.key === 'Enter') submit()
  })
}

// ------------------------------------------------------------------- loop

async function refresh() {
  let state
  try {
    state = await ask('state', { req, note })
    note = ''
  } catch (err) {
    showForm(html`<h1>Blood Wallet</h1><p class="error">${err.message}</p>`)
    return
  }
  if (state.screen === 'onboard') return onboarding()
  if (state.screen === 'locked') return locked()

  await mountSurface()
  push(state)
}

refresh()
// The balance is the only thing that moves on its own.
// `push` de-duplicates, so an unchanged balance costs one message and no redraw.
setInterval(() => { if (!req && win) refresh() }, 15_000)
