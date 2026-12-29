// The EIP-1193 provider a page sees. Runs in the page's own world, so it must
// assume the page is hostile: it holds no keys, makes no network calls, and only
// forwards method names and parameters to the extension for a decision.
;(() => {
  const TAG = 'blood-wallet'
  const pending = new Map()
  let seq = 0

  window.addEventListener('message', ev => {
    if (ev.source !== window) return
    const msg = ev.data
    if (!msg || msg.tag !== TAG || msg.dir !== 'res') return
    const entry = pending.get(msg.id)
    if (!entry) return
    pending.delete(msg.id)
    if (msg.error) entry.reject(rpcError(msg.error))
    else entry.resolve(msg.result)
  })

  window.addEventListener('message', ev => {
    if (ev.source !== window) return
    const msg = ev.data
    if (!msg || msg.tag !== TAG || msg.dir !== 'event') return
    emit(msg.event, msg.data)
  })

  function rpcError({ code, message, data }) {
    const err = new Error(message || 'Request failed')
    err.code = code ?? -32603
    if (data !== undefined) err.data = data
    return err
  }

  function send(method, params) {
    const id = ++seq
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject })
      window.postMessage({ tag: TAG, dir: 'req', id, method, params }, window.location.origin)
    })
  }

  const listeners = new Map()
  function emit(event, data) {
    for (const fn of listeners.get(event) ?? []) {
      try { fn(data) } catch { /* a page listener must not break the provider */ }
    }
  }

  class BloodProvider {
    isBloodWallet = true
    // Many dApps still gate on this. We are MetaMask-compatible at the RPC level,
    // not MetaMask, and EIP-6963 is how a well-behaved page should find us.
    isMetaMask = false
    chainId = null
    selectedAddress = null

    async request({ method, params } = {}) {
      if (typeof method !== 'string' || !method) {
        throw rpcError({ code: -32600, message: 'method must be a string' })
      }
      const result = await send(method, params ?? [])
      if (method === 'eth_chainId') this.chainId = result
      if (method === 'eth_requestAccounts' || method === 'eth_accounts') {
        this.selectedAddress = result?.[0] ?? null
      }
      return result
    }

    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, new Set())
      listeners.get(event).add(fn)
      return this
    }

    removeListener(event, fn) {
      listeners.get(event)?.delete(fn)
      return this
    }

    addListener(event, fn) { return this.on(event, fn) }
    once(event, fn) {
      const wrap = data => { this.removeListener(event, wrap); fn(data) }
      return this.on(event, wrap)
    }
    removeAllListeners(event) {
      if (event) listeners.delete(event)
      else listeners.clear()
      return this
    }

    // Legacy shims. Some older dApp code paths still reach for these.
    async enable() { return this.request({ method: 'eth_requestAccounts' }) }
    isConnected() { return true }
    async send(method, params) {
      if (typeof method === 'string') return this.request({ method, params })
      return this.request(method)
    }
    sendAsync(payload, callback) {
      this.request(payload).then(
        result => callback(null, { id: payload.id, jsonrpc: '2.0', result }),
        error => callback(error),
      )
    }
  }

  const provider = new BloodProvider()

  provider.on('chainChanged', id => { provider.chainId = id })
  provider.on('accountsChanged', accounts => { provider.selectedAddress = accounts?.[0] ?? null })

  // EIP-6963: the way a page should discover us, and the way Uniswap does.
  const info = Object.freeze({
    uuid: 'b1000d00-0000-4000-8000-626c6f6f6477',
    name: 'Blood Wallet',
    rdns: 'org.bloodlang.wallet',
    icon: 'data:image/svg+xml;base64,' + btoa(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect width="96" height="96" rx="22" fill="#0e0e10"/><path d="M48 18c12 16 20 26 20 36a20 20 0 0 1-40 0c0-10 8-20 20-36z" fill="#dc1f3a"/></svg>',
    ),
  })

  function announce() {
    window.dispatchEvent(new CustomEvent('eip6963:announceProvider', {
      detail: Object.freeze({ info, provider }),
    }))
  }

  window.addEventListener('eip6963:requestProvider', announce)
  announce()

  // The legacy global, only if nothing else claimed it. Overwriting another wallet
  // breaks the user's actual choice; EIP-6963 above is how we are meant to be found.
  if (!window.ethereum) {
    try {
      Object.defineProperty(window, 'ethereum', {
        value: provider, writable: false, configurable: false,
      })
    } catch { window.ethereum = provider }
  }
  window.bloodWallet = provider
})()
