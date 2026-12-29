// Relay between the page's provider and the extension. It deliberately knows
// nothing: it tags the origin (which the page cannot forge from here) and passes
// method and params through. Every decision is made in the background worker.
const TAG = 'blood-wallet'

window.addEventListener('message', ev => {
  if (ev.source !== window) return
  const msg = ev.data
  if (!msg || msg.tag !== TAG || msg.dir !== 'req') return

  chrome.runtime.sendMessage(
    { kind: 'rpc', method: msg.method, params: msg.params, origin: window.location.origin },
    reply => {
      const error = chrome.runtime.lastError
        ? { code: -32603, message: chrome.runtime.lastError.message }
        : reply?.error
      window.postMessage(
        { tag: TAG, dir: 'res', id: msg.id, result: reply?.result, error },
        window.location.origin,
      )
    },
  )
})

// Account and chain changes are pushed down from the worker.
chrome.runtime.onMessage.addListener(msg => {
  if (msg?.kind !== 'event') return
  window.postMessage({ tag: TAG, dir: 'event', event: msg.event, data: msg.data }, window.location.origin)
})
