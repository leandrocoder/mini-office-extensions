// The connection to WhatsApp: links this computer as a device (like WhatsApp Web), keeps the chats
// up to date in the store, and sends. Runs in the worker process (worker.js). baileys comes from
// outside so the tests can use a fake one.
const fs = require('fs');
const path = require('path');
const { openStore, phoneOf, isGroup } = require('./store');
const { describe, MEDIA } = require('./content');

const SEND_TIMEOUT_MS = 50000;
const SEND_GAP_MS = 1500; // many employees at once must not look like a burst to WhatsApp
const MAX_MEDIA = 64 * 1024 * 1024;
const MAX_VIDEO = 64 * 1024 * 1024; // what WhatsApp takes as a video; a larger one goes as a document
const UPLOAD_BYTES_PER_MS = 100; // the slowest upload worth waiting for: 100 KB/s
const RETRY_MAX_MS = 60000;
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'video/mp4': 'mp4', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'application/pdf': 'pdf' };

// An error the employee or the screen reads by its code.
const fault = (code, detail) => Object.assign(new Error(detail ? `${code}: ${detail}` : code), { code });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const seconds = (v) => Math.floor(Number(v?.toNumber ? v.toNumber() : v) || 0);

function createClient({ baileys, dir, onState = () => {}, onOrder = () => {}, qrImage = async (s) => s, log = () => {}, gapMs = SEND_GAP_MS, timeoutMs = SEND_TIMEOUT_MS }) {
  const authFile = path.join(dir, 'session.sqlite');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const store = openStore(path.join(dir, 'chats.sqlite'));
  const { DisconnectReason, normalizeMessageContent, proto } = baileys;
  // The whole message, as WhatsApp encodes it: to download its file and to send it again if asked.
  const pack = (msg) => proto.WebMessageInfo.encode(proto.WebMessageInfo.fromObject(msg)).finish();
  const unpack = (raw) => proto.WebMessageInfo.decode(raw);
  const GONE = new Set([DisconnectReason.loggedOut, DisconnectReason.forbidden, DisconnectReason.multideviceMismatch]);

  let sock = null;
  let auth = null;
  // Two lines, so a large video going up doesn't hold the texts.
  const lines = { text: Promise.resolve(), video: Promise.resolve() };
  let shut = false;
  // status: 'off' (not linked), 'connecting', 'qr', 'on', 'offline' (will try again), 'replaced'.
  let state = { status: 'off', qr: null, me: null, notice: null };
  const set = (patch) => {
    state = { ...state, ...patch };
    onState(state);
  };

  // Whether the phone accepted this computer. The session file alone doesn't say: it is there from the
  // first QR code on.
  const linked = () => !!auth?.state.creds.me?.id || store.getMeta('linked') === '1';

  function dropSession() {
    auth?.close();
    auth = null;
    store.setMeta('linked', '');
    for (const end of ['', '-wal', '-shm', '-journal']) fs.rmSync(authFile + end, { force: true });
  }

  // ---------- What arrives ----------

  function learn(key) {
    store.link(key.remoteJid, key.remoteJidAlt);
    store.link(key.participant, key.participantAlt);
  }

  const ignored = (jid) => !jid || /@(broadcast|newsletter)$/.test(jid) || jid === '0@s.whatsapp.net';

  function keep(msg, live) {
    const { key } = msg;
    if (!key?.id || ignored(key.remoteJid)) return;
    learn(key);
    const said = describe(msg.message, normalizeMessageContent);
    if (!said) return;
    const mine = !!key.fromMe;
    const sender = mine ? null : key.participant || msg.participant || key.remoteJid;
    if (sender && msg.pushName) store.contact({ jid: sender, notify: msg.pushName });
    const added = store.message({ chat: key.remoteJid, id: key.id, mine, sender, at: seconds(msg.messageTimestamp), ...said, live, raw: pack(msg) });
    if (added && live && mine && isGroup(key.remoteJid) && !store.isSent(key.id)) onOrder();
  }

  const keepContacts = (list) => {
    for (const c of list) {
      const number = c.phoneNumber || (phoneOf(c.id) ? c.id : null);
      const lid = c.lid || (/@lid$/.test(c.id) ? c.id : null);
      if (number && lid) store.link(lid, number);
      store.contact({ jid: number || c.id, name: c.name || c.verifiedName, notify: c.notify });
    }
  };

  const keepChats = (list) => {
    for (const c of list) if (!ignored(c.id)) store.chat({ jid: c.id, name: c.name, at: seconds(c.conversationTimestamp), unread: c.unreadCount });
  };

  function change({ key, update }) {
    if (!key?.id || ignored(key.remoteJid)) return;
    learn(key);
    if (update.message === null) return store.remove(key.remoteJid, key.id);
    if (!update.message?.editedMessage) return;
    const raw = store.raw(key.id, { chat: key.remoteJid });
    const old = raw && unpack(raw);
    // Only who wrote it can edit it.
    const author = (k) => (k.fromMe ? 'me' : store.canon(k.participant || k.remoteJid));
    if (!old || author(old.key) !== author(key)) return;
    const said = describe(update.message, normalizeMessageContent);
    if (said) store.edit(key.remoteJid, key.id, said);
  }

  const handlers = {
    'messaging-history.set': ({ chats = [], contacts = [], messages = [], lidPnMappings = [] }) => {
      for (const { lid, pn } of lidPnMappings) store.link(lid, pn);
      keepContacts(contacts);
      keepChats(chats);
      for (const m of messages) keep(m, false);
    },
    'lid-mapping.update': ({ lid, pn }) => store.link(lid, pn),
    'contacts.upsert': keepContacts,
    'contacts.update': keepContacts,
    'chats.upsert': keepChats,
    // unreadCount here is how many more came (counted in keep), or 0 when you read it on the phone.
    'chats.update': (list) => keepChats(list.map((c) => ({ ...c, unreadCount: c.unreadCount === 0 ? 0 : undefined }))),
    'chats.delete': (list) => list.forEach(store.removeChat),
    'groups.upsert': (list) => list.forEach((g) => store.contact({ jid: g.id, name: g.subject })),
    'groups.update': (list) => list.forEach((g) => store.contact({ jid: g.id, name: g.subject })),
    'messages.upsert': ({ messages }) => messages.forEach((m) => keep(m, true)),
    'messages.update': (list) => list.forEach(change),
    'messages.delete': (d) => (d.all ? store.removeChat(d.jid) : d.keys.forEach((k) => store.remove(k.remoteJid, k.id))),
  };

  // ---------- Connection ----------

  async function opened(current) {
    const id = baileys.jidNormalizedUser(current.user?.id);
    const phone = phoneOf(id);
    // Another number: the chats of the old one are not mixed with it.
    if (store.getMeta('me') && store.getMeta('me') !== phone) store.clear();
    store.setMeta('me', phone || '');
    store.setMeta('linked', '1');
    set({ status: 'on', qr: null, notice: null, me: { name: current.user?.name || '', phone } });
    try {
      const groups = await current.groupFetchAllParticipating();
      store.batch(() => Object.values(groups).forEach((g) => store.contact({ jid: g.id, name: g.subject })));
    } catch (err) {
      log('groups:', err.message);
    }
  }

  async function connection(current, { connection: now, qr, lastDisconnect }) {
    if (current !== sock) return;
    if (qr) {
      const image = await qrImage(qr);
      if (current === sock && state.status !== 'on') set({ status: 'qr', qr: image });
    }
    if (now === 'open') await opened(current);
    if (now !== 'close') return;
    const code = lastDisconnect?.error?.output?.statusCode;
    log('closed:', code, lastDisconnect?.error?.message);
    if (GONE.has(code)) {
      await stop();
      dropSession();
      return set({ status: 'off', qr: null, me: null, notice: code === DisconnectReason.forbidden ? 'forbidden' : 'loggedOut' });
    }
    if (code === DisconnectReason.connectionReplaced) return set({ status: 'replaced', qr: null });
    if (auth?.state.creds.me?.id) return set({ status: code === DisconnectReason.restartRequired ? 'connecting' : 'offline', qr: null });
    // The QR code ran out before anyone scanned it.
    await stop();
    dropSession();
    set({ status: 'off', qr: null, notice: 'qrExpired' });
  }

  const reconnect = ({ statusCode, attempt, isLoggedIn }) => {
    if (!isLoggedIn || GONE.has(statusCode) || statusCode === DisconnectReason.connectionReplaced) return false;
    return statusCode === DisconnectReason.restartRequired ? 500 : Math.min(RETRY_MAX_MS, 1000 * 2 ** Math.min(attempt, 6));
  };

  // Links (shows a QR code) or comes back with the saved session.
  async function start() {
    if (sock) return state;
    set({ status: 'connecting', qr: null, notice: null });
    try {
      auth = await baileys.useSqliteAuthState({ dbPath: authFile, driver: 'node:sqlite' });
      // The version WhatsApp Web runs now; the one that came with the library when it can't be read.
      const { version } = await baileys.fetchLatestWaWebVersion({ signal: AbortSignal.timeout(8000) }).catch(() => ({}));
      const quiet = { level: 'silent', child: () => quiet, trace() {}, debug() {}, info() {}, warn() {}, error() {} };
      const current = baileys.makeWASocket({
        auth: auth.state,
        ...(version ? { version } : {}),
        logger: quiet,
        browser: ['Mini Office', 'Chrome', '1.0.0'],
        autoConnect: false,
        reconnect,
        markOnlineOnConnect: false, // the phone keeps its notifications
        syncFullHistory: false,
        getMessage: async (key) => {
          const raw = store.raw(key.id, { chat: key.remoteJid, mine: key.fromMe ? 1 : 0 });
          return raw ? unpack(raw).message : undefined;
        },
      });
      sock = current;
      current.ev.on('creds.update', auth.saveCreds);
      current.ev.on('connection.update', (u) => connection(current, u).catch((err) => log('connection:', err.message)));
      for (const [event, fn] of Object.entries(handlers)) {
        current.ev.on(event, (data) => {
          try {
            store.batch(() => fn(data));
          } catch (err) {
            log(`${event}:`, err.message);
          }
        });
      }
      current.connect().catch((err) => log('connect:', err.message));
    } catch (err) {
      sock = null;
      set({ status: linked() ? 'offline' : 'off', notice: 'failed' });
      throw err;
    }
    return state;
  }

  async function stop() {
    const old = sock;
    sock = null;
    await old?.destroy().catch((err) => log('destroy:', err.message));
    auth?.close();
    auth = null;
  }

  async function cancel() {
    if (state.status === 'on' || auth?.state.creds.me?.id) return state;
    await stop();
    dropSession();
    set({ status: 'off', qr: null, notice: null });
    return state;
  }

  // Takes this computer off the phone's linked devices and deletes everything kept here.
  async function unlink() {
    // Offline, WhatsApp can't be told: the phone keeps listing this computer until you remove it there.
    let told = !linked();
    if (sock && state.status === 'on') told = await Promise.race([sock.logout().then(() => true), wait(10000)]).catch((err) => log('logout:', err.message));
    await stop();
    dropSession();
    store.clear();
    set({ status: 'off', qr: null, me: null, notice: told ? null : 'stillListed' });
    return state;
  }

  // ---------- What the employees ask ----------

  const online = () => {
    if (state.status !== 'on' || !sock) throw fault(linked() ? 'notConnected' : 'notLinked');
    return sock;
  };

  // A phone number, written any way, or a chat id from the other tools.
  async function address(to) {
    const text = String(to || '').trim();
    if (/^[\w.-]+@(s\.whatsapp\.net|g\.us|lid)$/.test(text)) {
      if (!store.has(text)) throw fault('unknownChat');
      return store.canon(text);
    }
    const digits = text.replace(/[\s()+.-]/g, '');
    if (!/^\d{8,15}$/.test(digits)) throw fault('badNumber');
    const [found] = (await online().onWhatsApp(digits)) || [];
    if (!found?.exists) throw fault('notOnWhatsApp');
    return store.canon(found.jid);
  }

  // video: { file, mime, size }. The library reads it from the disk piece by piece, so its size doesn't
  // weigh on the memory.
  function content(body, image, video) {
    const caption = body || undefined;
    if (image) return { image: Buffer.from(image), caption };
    if (!video) return { text: body };
    const media = { url: video.file };
    if (video.mime === 'video/mp4' && video.size <= MAX_VIDEO) return { video: media, mimetype: video.mime, caption };
    return { document: media, mimetype: video.mime, fileName: path.basename(video.file), caption };
  }

  async function deliver({ to, text = '', image, video }) {
    const jid = await address(to);
    const body = String(text);
    if (!body.trim() && !image && !video) throw fault('emptyMessage');
    const sock = online();
    // Written down before it goes: the library also hands back what was sent, as if it had arrived.
    const messageId = baileys.generateMessageIDV2(sock.user?.id);
    store.sent(messageId);
    let timer;
    const late = new Promise((_, reject) => (timer = setTimeout(() => reject(fault('unconfirmed')), timeoutMs + (video ? video.size / UPLOAD_BYTES_PER_MS : 0))));
    try {
      const sent = await Promise.race([sock.sendMessage(jid, content(body, image, video), { messageId }), late]);
      if (!sent?.key?.id) throw fault('unconfirmed');
      store.sent(sent.key.id);
      keep(sent, true);
      return { chat: jid, name: store.nameOf(jid), kind: isGroup(jid) ? 'group' : 'person', id: sent.key.id };
    } finally {
      clearTimeout(timer);
    }
  }

  // One at a time in each line, with a pause between them.
  function send(args) {
    online();
    const line = args.video ? 'video' : 'text';
    const run = lines[line].then(() => deliver(args));
    lines[line] = run.then(() => wait(gapMs), () => {});
    return run;
  }

  async function download({ id, chat, folder }) {
    const raw = store.raw(id, { chat });
    if (!raw) throw fault('unknownMessage');
    const msg = unpack(raw);
    const content = normalizeMessageContent(msg.message);
    const kind = Object.keys(MEDIA).find((k) => content?.[k]);
    if (!kind) throw fault('noMedia');
    if (seconds(content[kind].fileLength) > MAX_MEDIA) throw fault('tooLarge');
    const data = await baileys.downloadMediaMessage(msg, 'buffer', {}, { reuploadRequest: online().updateMediaMessage });
    const mime = String(content[kind].mimetype || '').split(';')[0];
    // The name in the message is the sender's: only its extension is used.
    const ext = EXT[mime] || (/\.([a-z0-9]{1,8})$/i.exec(content[kind].fileName || '') || [])[1] || 'bin';
    const file = path.join(folder, `whatsapp-${id.replace(/[^\w-]/g, '').slice(0, 60)}.${ext.toLowerCase()}`);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(file, data, { mode: 0o600 });
    return { file, type: MEDIA[kind], mime };
  }

  const known = (chat) => {
    if (!store.has(chat)) throw fault('unknownChat');
    return chat;
  };

  return {
    state: () => state,
    resume: () => (linked() ? start() : state),
    start,
    cancel,
    unlink,
    send,
    download,
    chats: (a) => store.chats(a),
    messages: ({ chat, ...a }) => {
      const list = store.messages(known(chat), a);
      if (!list) throw fault('unknownMessage');
      return { chat: store.canon(chat), name: store.nameOf(chat), messages: list };
    },
    fresh: (a) => store.fresh(a),
    head: () => store.head(),
    orders: (a) => store.orders(a),
    groups: () => store.groups(),
    search: ({ query, limit }) => store.search(query, limit),
    async close() {
      await stop();
      if (!shut) store.close();
      shut = true;
    },
  };
}

module.exports = { createClient };
