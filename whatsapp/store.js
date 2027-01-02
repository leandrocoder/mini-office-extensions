// The chats kept on this computer, in SQLite (built into the app's Node). WhatsApp only hands each
// message over once, so what the employees read comes from here.
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS people (jid TEXT PRIMARY KEY, name TEXT, notify TEXT);
CREATE TABLE IF NOT EXISTS lids (lid TEXT PRIMARY KEY, jid TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS chats (jid TEXT PRIMARY KEY, name TEXT, at INTEGER NOT NULL DEFAULT 0, unread INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS messages (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  chat TEXT NOT NULL, id TEXT NOT NULL, mine INTEGER NOT NULL, sender TEXT, at INTEGER NOT NULL,
  type TEXT NOT NULL, text TEXT NOT NULL, live INTEGER NOT NULL, raw BLOB,
  UNIQUE (chat, id)
);
CREATE TABLE IF NOT EXISTS sent (id TEXT PRIMARY KEY);
CREATE INDEX IF NOT EXISTS messages_chat ON messages (chat, at);
CREATE INDEX IF NOT EXISTS messages_id ON messages (id);
`;

const fold = (text) => String(text || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const phoneOf = (jid) => (/^(\d+)@s\.whatsapp\.net$/.exec(jid || '') || [])[1] || null;
const isGroup = (jid) => /@g\.us$/.test(jid || '');

function openStore(file) {
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);
  const cache = new Map();
  const q = (sql) => {
    if (!cache.has(sql)) cache.set(sql, db.prepare(sql));
    return cache.get(sql);
  };

  function batch(fn) {
    if (db.isTransaction) return fn();
    db.exec('BEGIN');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  // WhatsApp gives a person two ids: the phone number and a private one (@lid). One chat, under the
  // number once it is known.
  const canon = (jid) => (/@lid$/.test(jid || '') ? q('SELECT jid FROM lids WHERE lid = ?').get(jid)?.jid || jid : jid);

  function link(lid, jid) {
    if (!/@lid$/.test(lid || '') || !phoneOf(jid) || canon(lid) === jid) return;
    batch(() => {
      q('INSERT INTO lids VALUES (?, ?) ON CONFLICT (lid) DO UPDATE SET jid = excluded.jid').run(lid, jid);
      const old = q('SELECT * FROM chats WHERE jid = ?').get(lid);
      if (old) {
        chat({ jid, name: old.name, at: old.at });
        q('UPDATE chats SET unread = unread + ? WHERE jid = ?').run(old.unread, jid);
        q('DELETE FROM chats WHERE jid = ?').run(lid);
      }
      q('UPDATE OR IGNORE messages SET chat = ? WHERE chat = ?').run(jid, lid);
      q('DELETE FROM messages WHERE chat = ?').run(lid);
      q('UPDATE messages SET sender = ? WHERE sender = ?').run(jid, lid);
      const person = q('SELECT * FROM people WHERE jid = ?').get(lid);
      if (person) {
        contact({ jid, name: person.name, notify: person.notify });
        q('DELETE FROM people WHERE jid = ?').run(lid);
      }
    });
  }

  function contact({ jid, name, notify }) {
    if (!jid || (!name && !notify)) return;
    q('INSERT INTO people VALUES (?, ?, ?) ON CONFLICT (jid) DO UPDATE SET name = COALESCE(excluded.name, name), notify = COALESCE(excluded.notify, notify)').run(canon(jid), name || null, notify || null);
  }

  function chat({ jid, name, at, unread }) {
    if (!jid) return;
    const id = canon(jid);
    q('INSERT INTO chats (jid, name, at) VALUES (?, ?, ?) ON CONFLICT (jid) DO UPDATE SET name = COALESCE(excluded.name, name), at = MAX(at, excluded.at)').run(id, name || null, at || 0);
    if (Number.isInteger(unread)) q('UPDATE chats SET unread = ? WHERE jid = ?').run(Math.max(0, unread), id);
  }

  // live: it arrived now, and is not part of the history. Returns false for one already here.
  function message({ chat: jid, id, mine, sender, at, type, text, raw, live }) {
    const to = canon(jid);
    const { changes } = q('INSERT OR IGNORE INTO messages (chat, id, mine, sender, at, type, text, live, raw) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(to, id, mine ? 1 : 0, canon(sender) || null, at, type, text, live ? 1 : 0, raw || null);
    if (!changes) return false;
    chat({ jid: to, at });
    if (live) q(mine ? 'UPDATE chats SET unread = 0 WHERE jid = ?' : 'UPDATE chats SET unread = unread + 1 WHERE jid = ?').run(to);
    return true;
  }

  const edit = (jid, id, { type, text }) => q('UPDATE messages SET type = COALESCE(?, type), text = ? WHERE chat = ? AND id = ?').run(type || null, text, canon(jid), id);
  // Deleted for everyone: what it said goes too.
  const remove = (jid, id) => q("UPDATE messages SET type = 'deleted', text = '', raw = NULL WHERE chat = ? AND id = ?").run(canon(jid), id);
  const removeChat = (jid) => batch(() => {
    q('DELETE FROM messages WHERE chat = ?').run(canon(jid));
    q('DELETE FROM chats WHERE jid = ?').run(canon(jid));
  });

  function nameOf(jid) {
    const id = canon(jid);
    const person = q('SELECT name, notify FROM people WHERE jid = ?').get(id);
    return person?.name || q('SELECT name FROM chats WHERE jid = ?').get(id)?.name || person?.notify || phoneOf(id) || (isGroup(id) ? 'Group' : 'Unknown');
  }

  const when = (at) => new Date(at * 1000).toISOString();
  const publicMessage = (m) => ({
    id: m.id,
    from: m.mine ? 'me' : nameOf(m.sender || m.chat),
    at: when(m.at),
    type: m.type,
    text: m.text,
  });
  const publicChat = (c) => ({ chat: c.jid, name: nameOf(c.jid), kind: isGroup(c.jid) ? 'group' : 'person' });

  function chats({ limit = 20, unreadOnly = false } = {}) {
    return q('SELECT * FROM chats WHERE at > 0 AND unread >= ? ORDER BY at DESC LIMIT ?')
      .all(unreadOnly ? 1 : 0, limit)
      .map((c) => {
        const last = q('SELECT * FROM messages WHERE chat = ? ORDER BY at DESC, seq DESC LIMIT 1').get(c.jid);
        return { ...publicChat(c), unread: c.unread, last_at: when(c.at), last: last ? { from: publicMessage(last).from, type: last.type, text: last.text.slice(0, 200) } : null };
      });
  }

  // The latest ones, oldest first so they read like the chat. before: the id of the oldest one you have.
  function messages(jid, { limit = 30, before } = {}) {
    const id = canon(jid);
    const from = before ? q('SELECT at, seq FROM messages WHERE chat = ? AND id = ?').get(id, before) : null;
    if (before && !from) return null;
    const rows = from
      ? q('SELECT * FROM messages WHERE chat = ? AND (at < ? OR (at = ? AND seq < ?)) ORDER BY at DESC, seq DESC LIMIT ?').all(id, from.at, from.at, from.seq, limit)
      : q('SELECT * FROM messages WHERE chat = ? ORDER BY at DESC, seq DESC LIMIT ?').all(id, limit);
    return rows.reverse().map(publicMessage);
  }

  // What others sent, in the order it arrived, from any chat. next: pass it as `after` to go on.
  function fresh({ after = 0, limit = 50 } = {}) {
    const rows = q('SELECT * FROM messages WHERE live = 1 AND mine = 0 AND seq > ? ORDER BY seq LIMIT ?').all(after, limit + 1);
    const page = rows.slice(0, limit);
    return { messages: page.map((m) => ({ ...publicChat({ jid: m.chat }), ...publicMessage(m) })), next: page.length ? page[page.length - 1].seq : after, more: rows.length > limit };
  }

  // What the user wrote in groups, in the order it arrived. What the employees sent goes out with the
  // user's number too: those are in "sent", written down before they go.
  const sent = (id) => void q('INSERT OR IGNORE INTO sent VALUES (?)').run(id);
  const isSent = (id) => !!q('SELECT 1 FROM sent WHERE id = ?').get(id);
  const head = () => q('SELECT MAX(seq) AS seq FROM messages').get().seq || 0;
  function orders({ after = 0, limit = 100 } = {}) {
    const rows = q("SELECT * FROM messages WHERE live = 1 AND mine = 1 AND seq > ? AND chat LIKE '%@g.us' AND id NOT IN (SELECT id FROM sent) ORDER BY seq LIMIT ?").all(after, limit + 1);
    const page = rows.slice(0, limit);
    return { messages: page.map((m) => ({ chat: m.chat, name: nameOf(m.chat), id: m.id, type: m.type, text: m.text, at: m.at })), next: page.length ? page[page.length - 1].seq : after, more: rows.length > limit };
  }
  const groups = () => q("SELECT jid FROM people WHERE jid LIKE '%@g.us' UNION SELECT jid FROM chats WHERE jid LIKE '%@g.us'").all().map(({ jid }) => ({ chat: jid, name: nameOf(jid) }));

  // People and groups by name or number, ignoring case and accents.
  function search(query, limit = 10) {
    const text = fold(query).trim();
    const digits = /^[\d\s()+-]+$/.test(query) ? query.replace(/\D/g, '') : '';
    const jids = new Set([...q('SELECT jid FROM chats ORDER BY at DESC').all(), ...q('SELECT jid FROM people').all()].map((r) => r.jid));
    const out = [];
    for (const jid of jids) {
      const person = q('SELECT name, notify FROM people WHERE jid = ?').get(jid);
      const names = [person?.name, person?.notify, q('SELECT name FROM chats WHERE jid = ?').get(jid)?.name];
      if (!(text && names.some((n) => fold(n).includes(text))) && !(digits && phoneOf(jid)?.includes(digits))) continue;
      out.push({ ...publicChat({ jid }), phone: phoneOf(jid) });
      if (out.length >= limit) break;
    }
    return out;
  }

  const raw = (id, { chat: jid, mine } = {}) => {
    const row = q('SELECT * FROM messages WHERE id = ? AND (? IS NULL OR chat = ?) AND (? IS NULL OR mine = ?) LIMIT 1').get(id, jid ? canon(jid) : null, jid ? canon(jid) : null, mine ?? null, mine ?? null);
    return row?.raw || null;
  };

  const getMeta = (key) => q('SELECT value FROM meta WHERE key = ?').get(key)?.value ?? null;
  const setMeta = (key, value) => q('INSERT INTO meta VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, value);
  const clear = () => db.exec('DELETE FROM messages; DELETE FROM chats; DELETE FROM people; DELETE FROM lids; DELETE FROM sent; DELETE FROM meta; VACUUM;');
  const has = (jid) => !!q('SELECT 1 FROM chats WHERE jid = ? UNION SELECT 1 FROM people WHERE jid = ?').get(canon(jid), canon(jid));

  return { batch, canon, link, contact, chat, message, edit, remove, removeChat, nameOf, chats, messages, fresh, sent, isSent, head, orders, groups, search, raw, has, getMeta, setMeta, clear, close: () => db.close() };
}

module.exports = { openStore, phoneOf, isGroup };
