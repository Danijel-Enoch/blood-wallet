// The seed phrase at rest. AES-GCM under a key stretched from the user's password
// with PBKDF2-SHA-256. The password is never stored and the plaintext phrase never
// leaves this module; the worker keeps only the derived account for the session.
const ITERATIONS = 600_000

const enc = new TextEncoder()
const dec = new TextDecoder()

function b64(bytes) { return btoa(String.fromCharCode(...bytes)) }
function unb64(text) { return Uint8Array.from(atob(text), c => c.charCodeAt(0)) }

async function keyFrom(password, salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

export async function seal(phrase, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await keyFrom(password, salt)
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(phrase)))
  return { v: 1, salt: b64(salt), iv: b64(iv), ct: b64(ct) }
}

export async function open(blob, password) {
  if (!blob || blob.v !== 1) throw new Error('No wallet stored')
  const key = await keyFrom(password, unb64(blob.salt))
  let plain
  try {
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(blob.iv) }, key, unb64(blob.ct))
  } catch {
    // AES-GCM authentication failure is the only signal we get, and it is the
    // right one: a wrong password and a tampered blob are equally unusable.
    throw new Error('Wrong password')
  }
  return dec.decode(plain)
}
