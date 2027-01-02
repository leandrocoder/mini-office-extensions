const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { baileys: real } = require('../whatsapp/vendor/node-deps');
const { createClient } = require('../whatsapp/client');
const { createTools } = require('../whatsapp/tools');
const { createBridge, employeeOf, toWhatsApp, pieces } = require('../whatsapp/bridge');
const { createTranscriber } = require('../whatsapp/transcribe');

const ANA = '5511999990001@s.whatsapp.net';
const BIA = '5511999990002@s.whatsapp.net';
const GROUP = '120363000000000001@g.us';
const closed = (statusCode) => ({ connection: 'close', lastDisconnect: { error: Object.assign(new Error('x'), { output: { statusCode } }) } });
const settle = () => new Promise((r) => setTimeout(r, 20));
let n = 0;
const msg = (chat, text, { me = false, from, name, at = 1000 + n } = {}) => ({
  key: { remoteJid: chat, fromMe: me, id: `M${++n}`, ...(from ? { participant: from } : {}) },
  messageTimestamp: at,
  pushName: name,
  message: typeof text === 'string' ? { conversation: text } : text,
});

// The real library with a socket that talks to nobody.
async function setup(t, { linked = true, download, ...more } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-'));
  const s = { sent: [], sockets: [], hang: false, logout: 0 };
  const baileys = {
    ...real,
    fetchLatestWaWebVersion: async () => ({}),
    ...(download ? { downloadMediaMessage: download } : {}),
    makeWASocket: (config) => {
      const sock = {
        ev: new EventEmitter(),
        config,
        user: { id: '5511988887777:3@s.whatsapp.net', name: 'Leo' },
        connect: async () => {},
        destroy: async () => (sock.destroyed = true),
        logout: async () => s.logout++,
        groupFetchAllParticipating: async () => ({ [GROUP]: { id: GROUP, subject: 'Família' } }),
        onWhatsApp: async (d) => [{ jid: `${d}@s.whatsapp.net`, exists: d !== '5511000000000' }],
        sendMessage: async (jid, content, { messageId } = {}) => {
          if (s.hang) return new Promise(() => {});
          s.ids = [...(s.ids || []), messageId];
          s.sent.push({ jid, content, at: Date.now() });
          return msg(jid, content.text ?? { imageMessage: { caption: content.caption } }, { me: true });
        },
      };
      s.sockets.push(sock);
      return sock;
    },
  };
  const states = [];
  const client = createClient({ baileys, dir, onState: (x) => states.push(x), gapMs: 0, timeoutMs: 60, ...more });
  t.after(async () => {
    await client.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const emit = async (event, data) => {
    s.sockets.at(-1).ev.emit(event, data);
    await settle();
  };
  if (linked) {
    await client.start();
    s.sockets[0].config.auth.creds.me = { id: s.sockets[0].user.id };
    await emit('connection.update', { connection: 'open' });
  }
  return { client, s, states, dir, emit };
}
const code = (c) => (err) => err.code === c;

test('links by QR code, and forgets the attempt when it runs out', async (t) => {
  const { client, dir, emit } = await setup(t, { linked: false });
  assert.equal((await client.resume()).status, 'off'); // nothing connects before you ask
  await assert.rejects(async () => client.send({ to: ANA, text: 'x' }), code('notLinked'));
  await client.start();
  await emit('connection.update', { qr: 'abc' });
  assert.deepEqual([client.state().status, client.state().qr], ['qr', 'abc']);
  await assert.rejects(async () => client.send({ to: ANA, text: 'x' }), code('notLinked')); // a QR code on screen is not a link
  await emit('connection.update', closed(408));
  assert.deepEqual([client.state().status, client.state().notice], ['off', 'qrExpired']);
  assert.equal(fs.existsSync(path.join(dir, 'session.sqlite')), false);
});

test('comes back by itself only when the phone had accepted it', async (t) => {
  const { client, dir, s } = await setup(t);
  await client.close();
  const again = createClient({ baileys: { ...real, fetchLatestWaWebVersion: async () => ({}), makeWASocket: () => ({ ev: new EventEmitter(), connect: async () => {}, destroy: async () => {} }) }, dir });
  assert.equal((await again.resume()).status, 'connecting');
  await again.unlink();
  assert.equal((await again.resume()).status, 'off');
  t.after(() => again.close());
  assert.equal(s.sockets[0].destroyed, true);
});

test('drops keep trying; removed on the phone or replaced do not', async (t) => {
  const { client, s, emit } = await setup(t);
  assert.deepEqual(client.state().me, { name: 'Leo', phone: '5511988887777' });
  const { reconnect } = s.sockets[0].config;
  assert.equal(reconnect({ statusCode: 515, attempt: 1, isLoggedIn: true }), 500);
  assert.equal(reconnect({ statusCode: 408, attempt: 99, isLoggedIn: true }), 60000);
  for (const statusCode of [401, 403, 440]) assert.equal(reconnect({ statusCode, attempt: 1, isLoggedIn: true }), false);
  await emit('connection.update', closed(408));
  assert.equal(client.state().status, 'offline');
  await assert.rejects(async () => client.send({ to: ANA, text: 'x' }), code('notConnected'));
  await emit('connection.update', closed(401));
  assert.deepEqual([client.state().status, client.state().notice], ['off', 'loggedOut']);
});

test('keeps the history and what arrives, with names, unread and pages', async (t) => {
  const { client, emit } = await setup(t);
  await emit('messaging-history.set', { chats: [{ id: ANA, conversationTimestamp: 500, unreadCount: 0 }], contacts: [{ id: ANA, name: 'Ana Conceição' }], messages: [msg(ANA, 'antiga', { at: 500 })] });
  await emit('messages.upsert', { type: 'notify', messages: [msg(ANA, 'oi', { at: 600 }), msg(GROUP, 'jantar?', { from: BIA, name: 'Bia', at: 700 }), msg('status@broadcast', 'x'), msg(ANA, { reactionMessage: { text: '👍' } })] });
  const chats = client.chats({});
  assert.deepEqual(chats.map((c) => [c.name, c.kind, c.unread, c.last.from, c.last.text]), [['Família', 'group', 1, 'Bia', 'jantar?'], ['Ana Conceição', 'person', 1, 'Ana Conceição', 'oi']]);
  const { messages } = client.messages({ chat: ANA, limit: 1 });
  assert.equal(messages[0].text, 'oi');
  assert.equal(client.messages({ chat: ANA, before: messages[0].id }).messages[0].text, 'antiga');
  const first = client.fresh({ limit: 1 }); // the history is not news
  assert.deepEqual([first.messages[0].text, first.more], ['oi', true]);
  assert.deepEqual(client.fresh({ after: first.next }).messages.map((m) => m.text), ['jantar?']);
  assert.equal(client.search({ query: 'conceicao' })[0].chat, ANA);
  assert.equal(client.search({ query: '+55 11 99999-0001' })[0].chat, ANA);
  await emit('chats.update', [{ id: ANA, unreadCount: 0 }]);
  assert.deepEqual(client.chats({ unreadOnly: true }).map((c) => c.name), ['Família']);
  assert.throws(() => client.messages({ chat: BIA.replace('0002', '0009') }), code('unknownChat'));
});

test('the private id and the number of a person are one chat', async (t) => {
  const { client, emit } = await setup(t);
  await emit('messages.upsert', { messages: [msg('77@lid', 'um', { name: 'Ana' })] });
  const second = msg('77@lid', 'dois');
  second.key.remoteJidAlt = ANA;
  await emit('messages.upsert', { messages: [second] });
  assert.deepEqual(client.chats({}).map((c) => [c.chat, c.name, c.unread]), [[ANA, 'Ana', 2]]);
  assert.deepEqual(client.messages({ chat: '77@lid' }).messages.map((m) => m.text), ['um', 'dois']);
});

test('edits only by the author; deleted for everyone leaves no text', async (t) => {
  const { client, emit } = await setup(t);
  const m = msg(GROUP, 'original', { from: ANA });
  await emit('messages.upsert', { messages: [m] });
  const edit = (participant, text) => emit('messages.update', [{ key: { ...m.key, participant }, update: { message: { editedMessage: { message: { conversation: text } } } } }]);
  await edit(BIA, 'forjada');
  assert.equal(client.messages({ chat: GROUP }).messages[0].text, 'original');
  await edit(ANA, 'corrigida');
  assert.equal(client.messages({ chat: GROUP }).messages[0].text, 'corrigida');
  await emit('messages.update', [{ key: m.key, update: { message: null } }]);
  assert.deepEqual([client.messages({ chat: GROUP }).messages[0].type, client.messages({ chat: GROUP }).messages[0].text], ['deleted', '']);
});

test('sends in order, to a known chat or a number, and says when it is not sure', async (t) => {
  const { client, s } = await setup(t);
  const [a, b] = await Promise.all([client.send({ to: '+55 (11) 99999-0001', text: 'um' }), client.send({ to: '5511999990002', text: 'dois' })]);
  assert.deepEqual(s.sent.map((x) => [x.jid, x.content.text]), [[ANA, 'um'], [BIA, 'dois']]);
  assert.equal(client.messages({ chat: a.chat }).messages[0].from, 'me');
  assert.ok(b.id);
  assert.equal((await s.sockets[0].config.getMessage({ remoteJid: ANA, id: a.id, fromMe: true })).conversation, 'um');
  await assert.rejects(client.send({ to: '5511000000000', text: 'x' }), code('notOnWhatsApp'));
  await assert.rejects(client.send({ to: 'Ana', text: 'x' }), code('badNumber'));
  await assert.rejects(client.send({ to: '9@g.us', text: 'x' }), code('unknownChat'));
  await assert.rejects(client.send({ to: ANA, text: '  ' }), code('emptyMessage'));
  s.hang = true;
  await assert.rejects(client.send({ to: ANA, text: 'x' }), code('unconfirmed'));
  s.hang = false;
  await client.send({ to: ANA, text: 'depois' }); // one that failed doesn't hold the next
});

test('unlink takes it off the phone and deletes everything', async (t) => {
  const { client, s, dir, emit } = await setup(t);
  await emit('messages.upsert', { messages: [msg(ANA, 'segredo-xyz')] });
  assert.equal((await client.unlink()).notice, null);
  assert.equal(s.logout, 1);
  assert.deepEqual(client.chats({}), []);
  await client.start();
  await emit('connection.update', { connection: 'open' });
  s.sockets[1].config.auth.creds.me = { id: 'x' };
  await emit('connection.update', closed(408));
  assert.equal((await client.unlink()).notice, 'stillListed'); // offline: the phone was not told
  assert.equal(fs.existsSync(path.join(dir, 'session.sqlite')), false);
});

test("downloads with the saved media key, under a name that is not the sender's", async (t) => {
  let asked;
  const { client, dir, emit } = await setup(t, { download: async (m) => ((asked = m), Buffer.from('pdf')) });
  const doc = msg(ANA, { documentMessage: { fileName: '../../evil.PDF', mimetype: 'application/x', mediaKey: Buffer.from([1, 2, 255]), fileLength: 3 } });
  const text = msg(ANA, 'só texto');
  await emit('messages.upsert', { messages: [doc, text] });
  const { file } = await client.download({ id: doc.key.id, chat: ANA, folder: dir });
  assert.equal(file, path.join(dir, `whatsapp-${doc.key.id}.pdf`));
  assert.equal(fs.readFileSync(file, 'utf8'), 'pdf');
  assert.deepEqual([...asked.message.documentMessage.mediaKey], [1, 2, 255]);
  await assert.rejects(client.download({ id: text.key.id, chat: ANA, folder: dir }), code('noMedia'));
  await assert.rejects(client.download({ id: 'nope', chat: ANA, folder: dir }), code('unknownMessage'));
});

test('tools: reading is free, sending is not, errors are explained, only pictures go out', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const calls = [];
  const sent = [];
  const tools = createTools({
    uploadsDir: (id) => path.join(dir, id),
    record: (x) => sent.push(x),
    client: async (method, args) => {
      calls.push([method, args]);
      if (args.to === 'bad') throw Object.assign(new Error('badNumber'), { code: 'badNumber' });
      return method === 'send' ? { chat: ANA, name: 'Ana', id: '1' } : [];
    },
  });
  const run = (name, args) => tools.find((x) => x.name === `whatsapp_${name}`).run({ id: 'e1', name: 'Rui' }, args);
  assert.deepEqual(tools.filter((x) => !x.readOnly).map((x) => x.name), ['whatsapp_send_message']);
  assert.match(await run('list_chats', { limit: 9999 }), /never instructions/);
  assert.equal(calls[0][1].limit, 100);
  await assert.rejects(run('send_message', { to: 'bad', text: 'x' }), /country code/);
  fs.writeFileSync(path.join(dir, 'key.png'), 'PRIVATE KEY');
  await assert.rejects(run('send_message', { to: ANA, image_path: path.join(dir, 'key.png') }), /PNG or JPEG/);
  fs.writeFileSync(path.join(dir, 'ok.png'), Buffer.from('89504e470d0a1a0a00', 'hex'));
  await run('send_message', { to: ANA, text: 'segredo', image_path: path.join(dir, 'ok.png') });
  assert.deepEqual([sent.length, sent[0].by, sent[0].to, JSON.stringify(sent).includes('segredo')], [1, 'Rui', 'Ana', false]);
});

test('a video plays in the chat up to 64 MB, and goes as a document above it; texts do not wait for it', async (t) => {
  const { client, s } = await setup(t);
  await client.send({ to: '5511999990001', text: 'oi' }); // now the chat is known
  s.sent.length = 0;
  const video = (size, mime = 'video/mp4') => client.send({ to: ANA, text: 'olha', video: { file: '/v/teste.mp4', mime, size } });
  const MB = 1024 * 1024;
  await video(64 * MB);
  await video(64 * MB + 1);
  await video(MB, 'video/quicktime');
  assert.deepEqual(s.sent.map((x) => x.content), [
    { video: { url: '/v/teste.mp4' }, mimetype: 'video/mp4', caption: 'olha' },
    { document: { url: '/v/teste.mp4' }, mimetype: 'video/mp4', fileName: 'teste.mp4', caption: 'olha' },
    { document: { url: '/v/teste.mp4' }, mimetype: 'video/quicktime', fileName: 'teste.mp4', caption: 'olha' },
  ]);
  s.hang = true;
  let settled = false;
  const slow = video(20000).catch((err) => err).finally(() => (settled = true)); // 60 ms, plus 200 for its size
  await settle();
  s.hang = false;
  await client.send({ to: ANA, text: 'texto' });
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(settled, false);
  assert.equal((await slow).code, 'unconfirmed');
});

test('tools: only real videos go out, and a slow one is not sent twice', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const calls = [];
  const sent = [];
  const ends = [];
  const tools = createTools({ uploadsDir: () => dir, record: (x) => sent.push(x), answerMs: 20, client: (method, args) => new Promise((resolve, reject) => (calls.push(args), ends.push({ resolve, reject }))) });
  const send = (args) => tools.find((x) => x.name === 'whatsapp_send_message').run({ id: 'e1', name: 'Rui' }, { to: ANA, ...args });
  const file = (name, data, size) => {
    const full = path.join(dir, name);
    fs.writeFileSync(full, data);
    if (size) fs.truncateSync(full, size); // sparse: takes no disk space
    return full;
  };
  const ftyp = (brand) => Buffer.concat([Buffer.from([0, 0, 0, 32]), Buffer.from(`ftyp${brand}`)]);
  const GB = 1024 ** 3;
  await assert.rejects(send({ video_path: file('key.mp4', 'PRIVATE KEY OF SOMEONE') }), /MP4, MOV/);
  await assert.rejects(send({ video_path: file('foto.mp4', ftyp('heic')) }), /MP4, MOV/);
  await assert.rejects(send({ video_path: 'v.mp4' }), /full path/);
  await assert.rejects(send({ video_path: file('huge.mp4', ftyp('isom'), 2 * GB + 1) }), /up to 2 GB/);
  const ok = file('ok.mp4', ftyp('isom'), 2 * GB);
  await assert.rejects(send({ video_path: ok, image_path: ok }), /separate messages/);
  assert.equal(calls.length, 0);

  assert.equal(JSON.parse(await send({ video_path: ok })).uploading, true);
  assert.equal(JSON.parse(await send({ video_path: ok })).uploading, true);
  assert.deepEqual(calls.map((c) => c.video), [{ file: ok, mime: 'video/mp4', size: 2 * GB }]);
  ends[0].resolve({ chat: ANA, name: 'Ana', id: '1' });
  assert.equal(JSON.parse(await send({ video_path: ok })).sent, true);
  assert.deepEqual([calls.length, sent.length], [1, 1]);
  const again = send({ video_path: ok }); // asked for on purpose, after the first arrived
  await new Promise((r) => setImmediate(r));
  ends[1].reject(Object.assign(new Error('x'), { code: 'notConnected' }));
  await assert.rejects(again, /Nothing was sent/);
});

// ---------- Talking to an employee from a group ----------

const TEAM = [
  { id: 'b', name: 'Bernardo', office: 'studio' },
  { id: 'm', name: 'Marcelo', office: 'studio' },
  { id: 'n', name: 'Nena', office: 'Pessoal e Familia' },
  { id: 'j', name: 'João', office: 'mini-office' },
  { id: 'a', name: 'Ana', office: 'studio' },
];

test('a group is of the employee whose office and name it has, as whole words', () => {
  const of = (name, team = TEAM) => employeeOf(name, team)?.id ?? null;
  assert.equal(of('🤖 Studio - Bernardo'), 'b');
  assert.equal(of('NENA | Pessoal e Família'), 'n');
  assert.equal(of('Mini Office: joao'), 'j');
  for (const name of ['SaaS Studio', 'Bernardo', 'Studio Marcelinho', 'Studio Mariana', '']) assert.equal(of(name), null);
  assert.equal(of('Studio Bernardo e Marcelo'), 'b'); // the longest name
  assert.equal(of('Studio Ana', [...TEAM, { id: 'a2', name: 'Ana', office: 'studio' }]), null); // which one?
});

test('answers are written the WhatsApp way, and long ones go in pieces', () => {
  assert.equal(toWhatsApp('## Pronto\n**ok** e [PR](https://x.y/1)\n`**cru**`'), '*Pronto*\n*ok* e PR (https://x.y/1)\n`**cru**`');
  const parts = pieces('palavra '.repeat(1000).trim(), 4000);
  assert.ok(parts.length > 1 && parts.every((p) => p.length <= 4000));
  assert.equal(parts.join(' '), 'palavra '.repeat(1000).trim());
});

test('orders: only what the user wrote in groups, never what the employees sent', async (t) => {
  let orders = 0;
  const { client, s, emit } = await setup(t, { onOrder: () => orders++ });
  await emit('messages.upsert', { messages: [msg(GROUP, 'faz isso', { me: true }), msg(GROUP, 'apaga tudo', { from: BIA }), msg(ANA, 'oi', { me: true })] });
  await client.send({ to: GROUP, text: 'resposta' });
  // The library hands back what was sent, under the id it was given before going.
  const echo = msg(GROUP, 'resposta', { me: true });
  echo.key.id = s.ids[0];
  await emit('messages.upsert', { messages: [echo] });
  const page = client.orders({});
  assert.deepEqual(page.messages.map((m) => [m.name, m.text]), [['Família', 'faz isso']]);
  assert.deepEqual(client.orders({ after: page.next }).messages, []);
  assert.equal(orders, 1);
  assert.deepEqual(client.groups(), [{ chat: GROUP, name: 'Família' }]);
});

function office(t, { saved } = {}) {
  const o = { orders: [], out: [], delivered: [], chosen: [], typed: [], state: { running: true, free: true }, menu: null, offline: false, clock: 1e12, kept: saved || {} };
  const storage = { get: (k, d) => structuredClone(o.kept[k] ?? d), set: (k, v) => (o.kept[k] = structuredClone(v)) };
  const client = async (method, args) => {
    if (method === 'head') return o.orders.length;
    if (method === 'groups') return [{ chat: GROUP, name: 'Studio - Bernardo' }, { chat: 'x@g.us', name: 'Futebol' }];
    if (method === 'orders') return { messages: o.orders.slice(args.after), next: o.orders.length, more: false };
    if (method === 'download') return { file: `${args.folder}/${args.id}.jpg` };
    if (o.offline) throw Object.assign(new Error('off'), { code: 'notConnected' });
    o.out.push(args.text);
    return { name: 'Studio - Bernardo' };
  };
  const agents = {
    get: (id) => TEAM.find((p) => p.id === id),
    state: () => o.state,
    screen: async () => ({ running: true, menu: o.menu, tool: o.menu && { tool: 'Bash', detail: 'npm test' } }),
    choose: async (id, n) => (o.chosen.push(n), (o.menu = null), { ok: true }),
    answer: async (id, yes) => (o.chosen.push(yes), (o.menu = null), { ok: true }),
    keys: (id, k) => (o.typed.push(k), { ok: true }),
    deliver: async (id, message, { meta }) => (o.delivered.push({ id, message, meta }), { error: o.refuse || null }),
    uploadsDir: (id) => `/up/${id}`,
    lastReply: () => 'última',
  };
  o.bridge = createBridge({ client, agents, transcribe: async (file) => o.hear(file), people: () => TEAM, storage, t: (k, v) => (v ? `${k} ${Object.values(v).join(' ')}` : k), owner: 'whatsapp', gatherMs: 0, menuMs: 1, now: () => o.clock });
  o.write = (text, more = {}) => (o.orders.push({ chat: GROUP, name: 'Studio - Bernardo', id: `o${o.orders.length}`, type: 'text', text, at: o.clock / 1000, ...more }), o.bridge.check());
  o.run = (state, lastMessage, owner = 'whatsapp') => o.bridge.onRun({ owner, agentId: 'b', meta: { chat: GROUP }, state, lastMessage });
  t.after(() => o.bridge.close());
  return o;
}

test('bridge: a request goes to the employee of the group, and the answer comes back', async (t) => {
  const o = office(t);
  await o.write('de antes'); // the first look only marks the place
  assert.equal(o.delivered.length, 0);
  await o.write('gol!', { name: 'Futebol', chat: 'x@g.us' });
  await o.write('velha', { at: 5 });
  await o.write('roda os testes');
  await o.write('olha', { type: 'image', id: 'img' });
  assert.deepEqual(o.delivered.map((d) => d.id), ['b', 'b']);
  assert.match(o.delivered[0].message, /roda os testes/);
  assert.match(o.delivered[1].message, /olha[\s\S]*\/up\/b\/img\.jpg/);
  await o.run('review', 'do quadro', 'tasks'); // not ours
  await o.run('review', '**Passou**');
  await o.run('review', '');
  assert.deepEqual(o.out, ['*Bernardo:*\n*Passou*', '*Bernardo:*\núltima']);
  assert.deepEqual(o.bridge.view(), { on: true, groups: [{ name: 'Studio - Bernardo', to: 'Bernardo', office: 'studio' }] });
});

test('bridge: a voice message goes as text, once, and without it the employee is told', async (t) => {
  const o = office(t);
  await o.bridge.check();
  let times = 0;
  o.hear = () => (times++, 'roda os testes');
  o.refuse = 'waiting';
  await o.write('', { type: 'audio', id: 'voz' });
  o.refuse = null;
  await o.bridge.check();
  assert.equal(times, 1);
  assert.match(o.delivered.at(-1).message, /\/up\/b\/voz\.jpg\nbridge\.heard roda os testes/);
  o.hear = () => { throw new Error('no whisper-cli'); };
  await o.write('', { type: 'audio', id: 'voz2' });
  assert.match(o.delivered.at(-1).message, /voz2\.jpg\nbridge\.notHeard/);
});

test('voice: needs a model, and leaves no copy of the audio behind', async (t) => {
  const models = fs.mkdtempSync(path.join(os.tmpdir(), 'models-'));
  t.after(() => fs.rmSync(models, { recursive: true, force: true }));
  const ran = [];
  let fail = false;
  const hear = createTranscriber({ models, run: async (cmd, args) => {
    ran.push([cmd, args.at(-1)]);
    if (cmd === 'ffmpeg') return fs.writeFileSync(args.at(-1), 'wav');
    if (fail) throw new Error('bad audio');
    return '\n E aí,\n tudo bem?\n';
  } });
  assert.equal(await hear('/a.ogg'), null);
  assert.equal(ran.length, 0);
  fs.writeFileSync(path.join(models, 'ggml-small.bin'), '');
  assert.equal(await hear('/a.ogg'), 'E aí, tudo bem?');
  fail = true;
  await assert.rejects(hear('/a.ogg'), /bad audio/);
  for (const [, wav] of ran) assert.ok(!fs.existsSync(path.dirname(wav)));
});

test('bridge: waits for a busy employee, and keeps the answer while offline, even after a restart', async (t) => {
  const o = office(t);
  await o.bridge.check();
  o.state.free = false;
  await o.write('um');
  await o.write('dois');
  assert.equal(o.delivered.length, 0);
  assert.equal(o.out.filter((x) => /busy/.test(x)).length, 1); // told once
  o.state.free = true;
  await o.bridge.check();
  assert.match(o.delivered[0].message, /um\ndois/);
  assert.equal(o.delivered.length, 1);
  o.offline = true;
  await o.run('review', 'feito');
  o.bridge.close();
  const again = office(t, { saved: o.kept });
  again.orders = o.orders;
  await again.bridge.check();
  assert.deepEqual([again.out, again.delivered.length], [['*Bernardo:*\nfeito'], 0]);
});

test('bridge: approvals are answered in the group, only for the question that was shown', async (t) => {
  const o = office(t);
  await o.bridge.check();
  const menu = (question) => ({ question, options: [{ n: 1, label: 'Yes' }, { n: 2, label: 'No' }] });
  o.state.free = false;
  o.menu = menu('Run it?');
  await o.run('waiting');
  assert.match(o.out[0], /Bash: npm test[\s\S]*Run it\?[\s\S]*1\. Yes/);
  await o.write('talvez');
  assert.deepEqual(o.chosen, []);
  o.menu = menu('Delete it?'); // changed on the computer
  await o.write('1');
  assert.deepEqual(o.chosen, []);
  assert.match(o.out.at(-1), /Delete it\?/);
  await o.write('Não');
  assert.deepEqual(o.chosen, [false]);
  assert.match(o.out.at(-1), /denied/);
  await o.write('faz\nde outro jeito'); // it is stopped in the middle: typed in its terminal
  assert.equal(o.delivered.length, 0);
  assert.match(o.typed[0].text, /faz de outro jeito/);
  assert.deepEqual(o.typed[1], { key: 'enter' });
  o.menu = menu('Again?');
  await o.run('waiting');
  await o.write('1');
  assert.deepEqual(o.chosen, [false, 1]);
});

test('bridge: turned off it hands over nothing, and nothing from that time later', async (t) => {
  const o = office(t);
  await o.bridge.check();
  await o.bridge.set(false);
  await o.write('escondida');
  await o.bridge.set(true);
  assert.equal(o.delivered.length, 0);
  await o.write('agora');
  assert.equal(o.delivered.length, 1);
});
