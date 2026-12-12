// Remote extension: authentication of the phones and the request/event protocol over the data
// channel. The hidden window (host/) carries the WebRTC and passes the texts here; the answers to
// the phone's requests come from dispatch (the app's API, ctx.remote.request, plus the routes
// this extension answers itself: the UI and the notifications).
//
// Authentication, without the token going over the channel: the computer sends a nonce, the
// phone answers with an HMAC of the token over both nonces and the DTLS fingerprints of both
// ends, and the computer answers with its own HMAC. Without the token nobody gets in, and a
// signaling server that swapped the SDPs to sit in the middle would see different fingerprints
// on each side.
const crypto = require('crypto');

const MAX_TEXT = 256 * 1024;
const AUTH_TIMEOUT_MS = 20000;
const MAX_PEERS = 12;

const newToken = () => crypto.randomBytes(24).toString('base64url');

// An id on the signaling server: letters and digits only (32 symbols, no modulo bias).
function newId(length = 24) {
  const chars = 'abcdefghijkmnpqrstuvwxyz23456789';
  return [...crypto.randomBytes(length)].map((b) => chars[b % 32]).join('');
}

function proof(token, role, macNonce, phoneNonce, phoneFp, macFp) {
  return crypto.createHmac('sha256', String(token)).update([role, macNonce, phoneNonce, phoneFp, macFp].join('|')).digest('base64url');
}

const sameText = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// dispatch(method, path, body) -> { status, data }. send(key, text) and drop(key) talk to the
// hidden window.
function createHub({ dispatch, send, drop, log = console.warn }) {
  let token = null;
  const peers = new Map(); // key -> { authed, nonce, phoneFp, macFp, timer }

  const out = (key, data) => send(key, JSON.stringify(data));

  function kick(key) {
    const p = peers.get(key);
    if (p) clearTimeout(p.timer);
    peers.delete(key);
    drop(key);
  }

  async function answer(method, path, body) {
    try {
      const res = await dispatch(String(method), String(path), body && typeof body === 'object' ? body : {});
      return res && Number.isInteger(res.status) ? res : { status: 500, data: { error: 'failed' } };
    } catch (err) {
      log('[remote] request failed', path, err.message);
      return { status: 500, data: { error: 'failed' } };
    }
  }

  // A data channel opened. fps: the DTLS fingerprints the hidden window read from the SDPs.
  function connect(key, { phoneFp, macFp } = {}) {
    if (!token || !phoneFp || !macFp || peers.size >= MAX_PEERS) return drop(key);
    const nonce = crypto.randomBytes(18).toString('base64url');
    const timer = setTimeout(() => kick(key), AUTH_TIMEOUT_MS);
    peers.set(key, { authed: false, nonce, phoneFp: String(phoneFp), macFp: String(macFp), timer });
    out(key, { t: 'hi', nonce });
  }

  function message(key, text) {
    const p = peers.get(key);
    if (!p) return;
    if (typeof text !== 'string' || text.length > MAX_TEXT) return kick(key);
    let m;
    try {
      m = JSON.parse(text);
    } catch {
      return kick(key);
    }
    if (!m || typeof m !== 'object') return kick(key);

    if (!p.authed) {
      if (m.t !== 'auth' || typeof m.nonce !== 'string' || m.nonce.length < 16 || m.nonce.length > 64) return kick(key);
      const want = proof(token, 'phone', p.nonce, m.nonce, p.phoneFp, p.macFp);
      if (!sameText(want, m.proof || '')) {
        out(key, { t: 'denied' });
        clearTimeout(p.timer);
        p.timer = setTimeout(() => kick(key), 500); // time for the answer to arrive
        p.denied = true;
        return;
      }
      clearTimeout(p.timer);
      p.authed = true;
      out(key, { t: 'ok', proof: proof(token, 'mac', p.nonce, m.nonce, p.phoneFp, p.macFp) });
      return;
    }

    if (m.t === 'req' && Number.isInteger(m.id)) {
      answer(m.method, m.path, m.body).then(({ status, data }) => {
        if (peers.get(key) === p) out(key, { t: 'res', id: m.id, status, data });
      });
    }
  }

  function disconnect(key) {
    const p = peers.get(key);
    if (p) clearTimeout(p.timer);
    peers.delete(key);
  }

  function disconnectAll() {
    for (const p of peers.values()) clearTimeout(p.timer);
    peers.clear();
  }

  // A new token: whoever was connected loses the access right away.
  function setToken(next) {
    token = next;
    for (const [key, p] of [...peers]) {
      if (p.authed) out(key, { t: 'denied' });
      kick(key);
    }
  }

  function broadcast(event, data) {
    for (const [key, p] of peers) if (p.authed) out(key, { t: 'event', event, data: data ?? null });
  }

  const clients = () => [...peers.values()].filter((p) => p.authed).length;

  return { connect, message, disconnect, disconnectAll, setToken, broadcast, clients };
}

module.exports = { createHub, newToken, newId, proof };
