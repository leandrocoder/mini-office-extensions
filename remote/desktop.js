// Remote extension: the desktop mode's access. Who opens the link has the desktop token (not the
// phones' one) and proves it like a phone does (see hub.js). That is not enough to get in: each
// browser also has a key of its own, and a new one waits until it is approved on this computer's
// Remote screen, where the same code shows on both sides. Here only the hash of the key is kept.
//
// After that every message is the app's (ctx.remote.desktop.open, src/remote-window.js in the app):
// the texts that start with "w" go to the window and come from it. The connection can drop and come
// back: the browser says which window it had and the last event it got.
const crypto = require('crypto');
const { proof } = require('./hub');

const MAX_TEXT = 32 * 1024 * 1024; // a drawing with pictures being saved
const MAX_OUTSIDE = 4096; // before it is approved
const AUTH_TIMEOUT_MS = 20000;
const ASK_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_PEERS = 12;
const MAX_ASKING = 3;
const MAX_BROWSERS = 30;

const hash = (text) => crypto.createHash('sha256').update(String(text)).digest('hex');
const same = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
// eslint-disable-next-line no-control-regex
const cleanName = (name) => String(name || '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e]/g, '').trim().slice(0, 60) || '?';

// open(link, browserId) -> the app's window. browsers() / save(list): the approved ones. asked():
// a new browser waits for an answer. changed(): the list, or who is connected, is another.
function createDesktopHub({ open, send, drop, browsers, save, changed = () => {}, asked = () => {}, log = console.warn, now = () => Date.now() }) {
  let token = null;
  const peers = new Map(); // key -> { state: 'auth' | 'hello' | 'asking' | 'in', ... }
  const sessions = new Map(); // id -> { window, browser, key }

  const out = (key, data) => send(key, JSON.stringify(data));

  function release(key, p) {
    clearTimeout(p.timer);
    peers.delete(key);
    const s = p.session && sessions.get(p.session);
    if (s?.key === key) {
      s.key = null;
      s.window.down();
    }
  }

  function kick(key) {
    const p = peers.get(key);
    if (p) release(key, p);
    drop(key);
  }

  // Says why and closes, with time for the text to arrive.
  function refuse(key, p, why) {
    out(key, { t: why });
    clearTimeout(p.timer);
    p.state = 'out';
    p.timer = setTimeout(() => kick(key), 500);
  }

  function connect(key, { phoneFp, macFp } = {}) {
    if (!token || !phoneFp || !macFp || peers.size >= MAX_PEERS) return drop(key);
    for (const [id, s] of sessions) if (s.window.isClosed()) sessions.delete(id);
    const nonce = crypto.randomBytes(18).toString('base64url');
    const timer = setTimeout(() => kick(key), AUTH_TIMEOUT_MS);
    timer.unref?.();
    peers.set(key, { state: 'auth', nonce, fps: [String(phoneFp), String(macFp)], timer });
    out(key, { t: 'hi', nonce });
  }

  function enter(key, p) {
    clearTimeout(p.timer);
    p.state = 'in';
    const link = { send: (text, bulk) => send(key, `w${text}`, bulk) };
    const old = p.resume && sessions.get(p.resume.id);
    if (old && old.browser === p.browser) {
      // The same page came back: a connection that looks alive here is the one it lost.
      const before = old.key;
      if (before && before !== key) kick(before);
      old.key = key;
      p.session = p.resume.id;
      out(key, { t: 'in', session: p.session, resumed: true });
      if (old.window.resume(link, p.resume.seen)) return;
      sessions.delete(p.session);
      // It missed too much: the same as a new window (the page loads again).
    }
    const id = crypto.randomBytes(12).toString('hex');
    out(key, { t: 'in', session: id, resumed: false });
    const s = { browser: p.browser, key, window: null };
    s.window = open(link, p.browser);
    sessions.set(id, s);
    p.session = id;
  }

  function hello(key, p, m) {
    if (!/^[\w-]{16,64}$/.test(String(m.id)) || !/^[\w-]{32,128}$/.test(String(m.key))) return kick(key);
    p.browser = m.id;
    p.name = cleanName(m.name);
    p.hash = hash(m.key);
    if (typeof m.resume?.id === 'string' && Number.isInteger(m.resume.seen)) p.resume = { id: m.resume.id, seen: m.resume.seen };
    const list = browsers();
    const known = list.find((b) => b.id === p.browser);
    if (known && !same(known.hash, p.hash)) return refuse(key, p, 'refused');
    if (known) {
      known.lastAt = now();
      known.name = p.name;
      save(list);
      enter(key, p);
      return changed();
    }
    // The same browser in another tab, or trying again: one question is enough.
    for (const [other, q] of [...peers]) if (q !== p && q.state === 'asking' && q.browser === p.browser) kick(other);
    if ([...peers.values()].filter((q) => q.state === 'asking').length >= MAX_ASKING) return refuse(key, p, 'busy');
    clearTimeout(p.timer);
    p.state = 'asking';
    p.code = String(crypto.randomInt(10000)).padStart(4, '0');
    p.timer = setTimeout(() => refuse(key, p, 'refused') || changed(), ASK_TIMEOUT_MS);
    p.timer.unref?.();
    out(key, { t: 'ask', code: p.code });
    asked({ id: p.browser, name: p.name, code: p.code });
    changed();
  }

  function message(key, text) {
    const p = peers.get(key);
    if (!p || p.state === 'out') return;
    if (typeof text !== 'string' || text.length > (p.state === 'in' ? MAX_TEXT : MAX_OUTSIDE)) return kick(key);
    if (p.state === 'in' && text[0] === 'w') {
      try {
        sessions.get(p.session)?.window.message(text.slice(1));
      } catch (err) {
        log('[desktop] bad message', err.message);
        kick(key);
      }
      return;
    }
    let m;
    try {
      m = JSON.parse(text);
    } catch {
      return kick(key);
    }
    if (!m || typeof m !== 'object') return kick(key);
    if (m.t === 'ping' && p.state !== 'auth') return out(key, { t: 'pong' });
    if (p.state === 'auth') {
      if (m.t !== 'auth' || typeof m.nonce !== 'string' || m.nonce.length < 16 || m.nonce.length > 64) return kick(key);
      if (!same(proof(token, 'browser', p.nonce, m.nonce, ...p.fps), m.proof || '')) return refuse(key, p, 'denied');
      p.state = 'hello';
      return out(key, { t: 'ok', proof: proof(token, 'computer', p.nonce, m.nonce, ...p.fps) });
    }
    if (p.state === 'hello' && m.t === 'hello') return hello(key, p, m);
    if (p.state === 'in' && m.t === 'forget') return revoke(p.browser); // "Forget this computer" there
    if (p.state !== 'in' && p.state !== 'asking') kick(key);
  }

  function disconnect(key) {
    const p = peers.get(key);
    if (!p) return;
    release(key, p);
    if (p.state === 'asking') changed();
  }

  function endSessions(match) {
    for (const [id, s] of [...sessions]) {
      if (!match(s)) continue;
      sessions.delete(id);
      s.window.close();
    }
  }

  // The answer given on the computer to a browser that waits.
  function answer(browser, allow) {
    for (const [key, p] of [...peers]) {
      if (p.state !== 'asking' || p.browser !== browser) continue;
      if (allow) {
        const list = browsers().filter((b) => b.id !== browser);
        list.push({ id: browser, name: p.name, hash: p.hash, at: now(), lastAt: now() });
        save(list.sort((a, b) => a.lastAt - b.lastAt).slice(-MAX_BROWSERS));
        enter(key, p);
      } else refuse(key, p, 'refused');
    }
    changed();
  }

  function revoke(browser) {
    save(browsers().filter((b) => b.id !== browser));
    for (const [key, p] of [...peers]) if (p.browser === browser) refuse(key, p, 'refused');
    endSessions((s) => s.browser === browser);
    changed();
  }

  function forgetAll() {
    save([]);
    changed();
  }

  // null: turned off. Any change drops whoever is connected.
  function setToken(next) {
    token = next;
    for (const [key, p] of [...peers]) refuse(key, p, next ? 'denied' : 'off');
    endSessions(() => true);
  }

  function disconnectAll() {
    for (const [key, p] of [...peers]) release(key, p);
    endSessions(() => true);
  }

  const pressure = (key, high) => sessions.get(peers.get(key)?.session)?.window.pressure(high);
  const online = () => [...peers.values()].filter((p) => p.state === 'in');
  const clients = () => online().length;
  const pending = () => [...peers.values()].filter((p) => p.state === 'asking').map((p) => ({ id: p.browser, name: p.name, code: p.code }));
  const list = () => browsers().map(({ id, name, at, lastAt }) => ({ id, name, at, lastAt, online: online().some((p) => p.browser === id) }));

  return { connect, message, disconnect, disconnectAll, setToken, answer, revoke, forgetAll, pressure, clients, pending, list };
}

module.exports = { createDesktopHub };
