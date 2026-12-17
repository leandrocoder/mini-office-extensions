const test = require('node:test');
const assert = require('node:assert');
const { createDesktopHub } = require('../remote/desktop');
const { newToken, newId, proof } = require('../remote/hub');
const rtc = require('../remote/host/rtc');

const FPS = { phoneFp: 'sha-256 AA', macFp: 'sha-256 BB' };

function setup() {
  let saved = [];
  const sent = [];
  const dropped = [];
  const windows = [];
  const asked = [];
  const hub = createDesktopHub({
    open(link, browser) {
      const w = { link, browser, got: [], log: [], message: (t) => w.got.push(t), pressure: (h) => w.log.push(h), down: () => w.log.push('down'), resume: (l, seen) => (w.log.push(['resume', seen]), (w.link = l), !w.dead), close: () => w.log.push('close'), isClosed: () => false };
      windows.push(w);
      return w;
    },
    send: (key, text) => sent.push([key, text]),
    drop: (key) => dropped.push(key),
    browsers: () => structuredClone(saved),
    save: (list) => (saved = structuredClone(list)),
    asked: (a) => asked.push(a),
    log: () => {},
  });
  const token = newToken();
  hub.setToken(token);
  const last = (key) => JSON.parse(sent.filter(([k, x]) => k === key && x[0] !== 'w').at(-1)[1]);
  const say = (key, m) => hub.message(key, JSON.stringify(m));
  function auth(key, withToken = token, role = 'browser') {
    hub.connect(key, FPS);
    const nonce = newId(20);
    const parts = [last(key).nonce, nonce, FPS.phoneFp, FPS.macFp];
    say(key, { t: 'auth', nonce, proof: proof(withToken, role, ...parts) });
    return { reply: last(key), expected: proof(withToken, 'computer', ...parts) };
  }
  const me = { id: newId(24), key: newToken() + newToken() };
  const hello = (key, who = me, resume) => say(key, { t: 'hello', ...who, name: 'Chrome, Windows', resume });
  return { hub, token, sent, dropped, windows, asked, last, say, auth, hello, me, saved: () => saved };
}

test('the token alone does not open a window: the browser waits for an approval', () => {
  const s = setup();
  const { reply, expected } = s.auth('k1');
  assert.equal(reply.proof, expected);
  s.hello('k1');
  assert.equal(s.last('k1').t, 'ask');
  assert.equal(s.last('k1').code, s.hub.pending()[0].code);
  assert.equal(s.asked[0].name, 'Chrome, Windows');
  assert.equal(s.windows.length, 0);
  s.hub.answer(s.me.id, true);
  assert.equal(s.last('k1').t, 'in');
  assert.equal(s.windows.length, 1);
  assert.equal(JSON.stringify(s.saved()).includes(s.me.key), false);
  s.hub.message('k1', 'w{"i":1}');
  assert.deepEqual(s.windows[0].got, ['{"i":1}']);
});

test('denied, or with another key, it stays out', () => {
  const s = setup();
  s.auth('k1');
  s.hello('k1');
  s.hub.answer(s.me.id, false);
  assert.equal(s.last('k1').t, 'refused');
  s.hub.message('k1', 'w{"i":1}');
  s.auth('k2');
  s.hello('k2');
  s.hub.answer(s.me.id, true);
  s.auth('k3');
  s.hello('k3', { ...s.me, key: newToken() + newToken() });
  assert.equal(s.last('k3').t, 'refused');
  assert.equal(s.windows.length, 1);
});

test('a wrong token, the proof of a phone, or messages before the approval', () => {
  const s = setup();
  assert.equal(s.auth('k1', newToken()).reply.t, 'denied');
  assert.equal(s.auth('k2', s.token, 'phone').reply.t, 'denied');
  s.auth('k3');
  s.hub.message('k3', 'w{"i":1}');
  assert.ok(s.dropped.includes('k3'));
  s.auth('k4');
  s.hello('k4');
  s.hub.message('k4', 'w{"i":1}');
  assert.ok(s.dropped.includes('k4'));
  assert.equal(s.windows.length, 0);
});

test('only a few can ask at the same time', () => {
  const s = setup();
  for (let i = 0; i < 4; i++) {
    s.auth(`k${i}`);
    s.hello(`k${i}`, { id: newId(24), key: newToken() + newToken() });
  }
  assert.equal(s.hub.pending().length, 3);
  assert.equal(s.last('k3').t, 'busy');
});

test('a known browser comes back to its window, and another one cannot take it', () => {
  const s = setup();
  s.auth('k1');
  s.hello('k1');
  s.hub.answer(s.me.id, true);
  const { session } = s.last('k1');
  s.auth('k2');
  s.hello('k2', s.me, { id: session, seen: 7 });
  assert.deepEqual(s.last('k2'), { t: 'in', session, resumed: true });
  assert.deepEqual(s.windows[0].log, ['down', ['resume', 7]]);
  assert.ok(s.dropped.includes('k1'));
  const other = { id: newId(24), key: newToken() + newToken() };
  s.auth('k3');
  s.hello('k3', other, { id: session, seen: 0 });
  s.hub.answer(other.id, true);
  assert.equal(s.last('k3').resumed, false);
  assert.equal(s.windows.length, 2);
});

test('a window that cannot be resumed is replaced by a new one', () => {
  const s = setup();
  s.auth('k1');
  s.hello('k1');
  s.hub.answer(s.me.id, true);
  s.windows[0].dead = true;
  const { session } = s.last('k1');
  s.auth('k2');
  s.hello('k2', s.me, { id: session, seen: 0 });
  assert.equal(s.last('k2').resumed, false);
  assert.notEqual(s.last('k2').session, session);
  assert.equal(s.windows.length, 2);
});

test('removing a browser, turning off and a new link cut the access at once', () => {
  const s = setup();
  s.auth('k1');
  s.hello('k1');
  s.hub.answer(s.me.id, true);
  s.hub.revoke(s.me.id);
  assert.equal(s.last('k1').t, 'refused');
  assert.equal(s.windows[0].log.at(-1), 'close');
  assert.equal(s.hub.clients(), 0);
  s.auth('k2');
  s.hello('k2');
  assert.equal(s.last('k2').t, 'ask');
  s.hub.answer(s.me.id, true);
  s.hub.setToken(null);
  assert.equal(s.last('k2').t, 'off');
  assert.equal(s.windows[1].log.at(-1), 'close');
  s.hub.connect('k9', FPS);
  assert.ok(s.dropped.includes('k9'));
});

test('a browser that forgets the computer leaves the list', () => {
  const s = setup();
  s.auth('k1');
  s.hello('k1');
  s.hub.answer(s.me.id, true);
  s.say('k1', { t: 'forget' });
  assert.deepEqual(s.saved(), []);
  assert.equal(s.windows[0].log.at(-1), 'close');
});

// A data channel that only lets `room` characters in until drained.
function pipe() {
  const on = {};
  const ch = { readyState: 'open', bufferedAmount: 0, wire: [], addEventListener: (e, fn) => (on[e] = fn), send: (t) => (ch.wire.push(t), (ch.bufferedAmount += t.length)) };
  ch.drain = () => ((ch.bufferedAmount = 0), on.bufferedamountlow());
  ch.receive = (data) => on.message({ data });
  return ch;
}

test('typing goes before a file that is on its way, and both arrive whole', () => {
  const ch = pipe();
  const pressure = [];
  const out = rtc.lanes(ch, () => {}, { onPressure: (h) => pressure.push(h) });
  const file = 'f'.repeat(500000);
  out.send(file, true);
  const before = ch.wire.length;
  out.send('key');
  ch.drain();
  assert.ok(ch.wire.indexOf('key') <= before);
  out.send('u'.repeat(900000));
  assert.deepEqual(pressure, [true]);
  for (let i = 0; i < 60; i++) ch.drain();
  assert.deepEqual(pressure, [true, false]);
  const got = [];
  const other = pipe();
  rtc.lanes(other, (t) => got.push(t));
  ch.wire.forEach(other.receive);
  assert.deepEqual(got.map((t) => t.length).sort((a, b) => a - b), [3, 500000, 900000]);
  assert.ok(got.includes(file));
});
