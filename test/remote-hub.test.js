const test = require('node:test');
const assert = require('node:assert');
const { createHub, newToken, newId, proof } = require('../remote/hub');
const rtc = require('../remote/host/rtc');

const FPS = { phoneFp: 'sha-256 AA:BB', macFp: 'sha-256 CC:DD' };

function setup() {
  const calls = [];
  const sent = []; // [key, message]
  const dropped = [];
  // The app's API stands in for ctx.remote.request: { status, data }.
  const dispatch = async (method, path, body) => {
    calls.push([method, path, body]);
    if (path === '/api/state') return { status: 200, data: { agents: [] } };
    if (path === '/api/boom') throw new Error('boom');
    return { status: 404, data: { error: 'notFound' } };
  };
  const remote = createHub({ dispatch, send: (key, text) => sent.push([key, JSON.parse(text)]), drop: (key) => dropped.push(key), log: () => {} });
  const token = newToken();
  remote.setToken(token);
  const last = (key) => sent.filter(([k]) => k === key).at(-1)?.[1];

  // Opens a channel and does the handshake with the given token. Returns what the computer said.
  function pairPhone(key, withToken = token, fps = FPS) {
    remote.connect(key, FPS);
    const hi = last(key);
    const nonce = newId(20);
    const parts = [hi.nonce, nonce, fps.phoneFp, fps.macFp];
    remote.message(key, JSON.stringify({ t: 'auth', nonce, proof: proof(withToken, 'phone', ...parts) }));
    return { reply: last(key), macProof: proof(withToken, 'mac', ...parts) };
  }

  async function request(key, method, path, body) {
    const id = Math.floor(Math.random() * 1e9);
    remote.message(key, JSON.stringify({ t: 'req', id, method, path, body }));
    await new Promise((r) => setImmediate(r));
    return sent.find(([k, m]) => k === key && m.t === 'res' && m.id === id)?.[1];
  }

  return { remote, token, calls, sent, dropped, last, pairPhone, request };
}

test('the phone with the token gets in and the computer proves it knows the token too', () => {
  const { pairPhone, remote } = setup();
  const { reply, macProof } = pairPhone('p1');
  assert.equal(reply.t, 'ok');
  assert.equal(reply.proof, macProof);
  assert.equal(remote.clients(), 1);
});

test('a wrong token does not get in', async () => {
  const { pairPhone, remote, dropped, request } = setup();
  const { reply } = pairPhone('p1', newToken());
  assert.equal(reply.t, 'denied');
  assert.equal(remote.clients(), 0);
  assert.equal(await request('p1', 'GET', '/api/state'), undefined);
  await new Promise((r) => setTimeout(r, 600));
  assert.deepEqual(dropped, ['p1']);
});

test('different fingerprints (someone in the middle) do not get in', () => {
  const { pairPhone } = setup();
  const { reply } = pairPhone('p1', undefined, { phoneFp: 'sha-256 EE:FF', macFp: FPS.macFp });
  assert.equal(reply.t, 'denied');
});

test('before authenticating, any other message drops the channel', () => {
  const { remote, dropped } = setup();
  remote.connect('p1', FPS);
  remote.message('p1', JSON.stringify({ t: 'req', id: 1, method: 'GET', path: '/api/state' }));
  assert.deepEqual(dropped, ['p1']);
});

test('requests go to the app API and come back with its status', async () => {
  const { pairPhone, request, calls } = setup();
  pairPhone('p1');
  const state = await request('p1', 'GET', '/api/state', { x: 1 });
  assert.equal(state.status, 200);
  assert.deepEqual(state.data, { agents: [] });
  assert.deepEqual(calls, [['GET', '/api/state', { x: 1 }]]);
  assert.equal((await request('p1', 'GET', '/api/nope')).status, 404);
  assert.equal((await request('p1', 'GET', '/api/boom')).status, 500);
});

test('changing the token drops whoever was connected', () => {
  const { pairPhone, remote, last, dropped } = setup();
  pairPhone('p1');
  remote.setToken(newToken());
  assert.equal(last('p1').t, 'denied');
  assert.deepEqual(dropped, ['p1']);
  assert.equal(remote.clients(), 0);
});

test('events reach only who authenticated', () => {
  const { pairPhone, remote, last } = setup();
  pairPhone('p1');
  remote.connect('p2', FPS);
  remote.broadcast('screen', { id: 'a1' });
  assert.deepEqual(last('p1'), { t: 'event', event: 'screen', data: { id: 'a1' } });
  assert.equal(last('p2').t, 'hi');
});

test('the fingerprint comes out of the SDP', () => {
  const sdp = 'v=0\r\na=group:BUNDLE 0\r\na=fingerprint:SHA-256 ab:cd:ef\r\nm=application 9\r\n';
  assert.equal(rtc.fingerprint(sdp), 'sha-256 AB:CD:EF');
  assert.equal(rtc.fingerprint('v=0'), '');
});

test('big messages go in pieces and come back whole', () => {
  const listeners = [];
  const wire = [];
  const channel = { readyState: 'open', send: (s) => wire.push(s), addEventListener: (_e, fn) => listeners.push(fn) };
  const got = [];
  const f = rtc.framer(channel, (text) => got.push(text));
  const big = JSON.stringify({ screen: 'x'.repeat(50000) });
  f.send('{"t":"hi"}');
  f.send(big);
  assert.ok(wire.length > 2);
  for (const data of wire.reverse()) listeners[0]({ data }); // out of order too
  assert.deepEqual(got.sort(), [big, '{"t":"hi"}'].sort());
});
