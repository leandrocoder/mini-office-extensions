// Task boards in SQLite: <dataDir>/tasks.db. Same functions as board-store.js (the JSON files
// this replaces), so main.js doesnt care which one it has.
//
// Tables:
//   cards    one row per card: id, office (cwd), position on the board, title and column (to look
//            at with any SQLite tool), and the whole card as JSON in data
//   details  the long text of a card (it can be written before the card exists)
//   log      what happened to the cards (added, moved, deleted, restored), one row per entry. A
//            deleted card is kept whole there, details included, so it can come back.
//   meta     schema version and when the JSON files were imported
//
// save(cwd, cards) only writes the cards that changed, all in one transaction: a crash leaves the
// board as it was before or after, never half of it.
//
// The first open imports the JSON files (boards/, details/, log/) in one transaction and moves
// them to json-backup-<date>/. Apps without node:sqlite (Electron before 35) keep the JSON files:
// openTaskStore falls back to board-store.js.

const fs = require('fs');
const path = require('path');
const { openBoardStore } = require('./board-store');

const DB_FILE = 'tasks.db';
const SCHEMA = 1;
const LOG_KEEP = 5000; // entries kept per office; older ones go away
const LOG_TRIM_EVERY = 100; // check the size after this many new entries

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

function loadSqlite() {
  try {
    // node:sqlite prints an ExperimentalWarning once; it works the same.
    return require('node:sqlite');
  } catch {
    return null;
  }
}

// cwds(): offices the app knows, to tell which log file is whose when the import finds a log
// of an office that has no board left.
function openSqliteStore(dir, sqlite, cwds = () => []) {
  fs.mkdirSync(dir, { recursive: true });
  const db = new sqlite.DatabaseSync(path.join(dir, DB_FILE));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE IF NOT EXISTS cards (
      id TEXT PRIMARY KEY,
      cwd TEXT NOT NULL,
      position INTEGER NOT NULL,
      title TEXT,
      column_id TEXT,
      data TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS cards_cwd ON cards (cwd, position);
    CREATE TABLE IF NOT EXISTS details (card_id TEXT PRIMARY KEY, text TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cwd TEXT NOT NULL,
      at TEXT,
      action TEXT,
      card TEXT,
      entry TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS log_cwd ON log (cwd, id);
    CREATE INDEX IF NOT EXISTS log_card ON log (cwd, card, id);
  `);

  const q = {
    meta: db.prepare('SELECT value FROM meta WHERE key = ?'),
    setMeta: db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value'),
    cards: db.prepare('SELECT id, cwd, position, data FROM cards ORDER BY cwd, position'),
    upsert: db.prepare(
      `INSERT INTO cards (id, cwd, position, title, column_id, data) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET cwd = excluded.cwd, position = excluded.position, title = excluded.title,
         column_id = excluded.column_id, data = excluded.data`,
    ),
    remove: db.prepare('DELETE FROM cards WHERE id = ? AND cwd = ?'),
    details: db.prepare('SELECT text FROM details WHERE card_id = ?'),
    setDetails: db.prepare('INSERT INTO details (card_id, text) VALUES (?, ?) ON CONFLICT (card_id) DO UPDATE SET text = excluded.text'),
    dropDetails: db.prepare('DELETE FROM details WHERE card_id = ?'),
    addLog: db.prepare('INSERT INTO log (cwd, at, action, card, entry) VALUES (?, ?, ?, ?, ?)'),
    log: db.prepare('SELECT entry FROM log WHERE cwd = ? ORDER BY id DESC'),
    cardLog: db.prepare('SELECT entry FROM log WHERE cwd = ? AND card = ? ORDER BY id DESC'),
    trimLog: db.prepare('DELETE FROM log WHERE cwd = ? AND id <= (SELECT id FROM log WHERE cwd = ? ORDER BY id DESC LIMIT 1 OFFSET ?)'),
  };

  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const out = fn();
      db.exec('COMMIT');
      return out;
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {}
      throw err;
    }
  }

  // What is in the table now: id -> { cwd, position, data }. save() compares with it to write
  // only what changed.
  const written = new Map();
  const problems = [];
  let added = 0;

  const putCard = (cwd, card, position) => {
    const data = JSON.stringify(card);
    const was = written.get(card.id);
    if (was && was.cwd === cwd && was.position === position && was.data === data) return;
    q.upsert.run(card.id, cwd, position, String(card.title ?? ''), String(card.column ?? ''), data);
    written.set(card.id, { cwd, position, data });
  };

  const putLog = (cwd, entry) => q.addLog.run(cwd, entry.at || null, entry.action || null, entry.card || null, JSON.stringify(entry));

  // ---------- Import of the JSON files ----------

  // written from the table, after a transaction that failed (it may have changed it halfway).
  function reread() {
    written.clear();
    for (const row of q.cards.all()) written.set(row.id, { cwd: row.cwd, position: row.position, data: row.data });
  }

  function importJson() {
    if (q.meta.get('imported')) return null;
    const names = ['boards', 'details', 'log'].filter((n) => fs.existsSync(path.join(dir, n)));
    if (!names.length) {
      q.setMeta.run('imported', new Date().toISOString());
      q.setMeta.run('schema', String(SCHEMA));
      return null;
    }
    const json = openBoardStore(dir);
    const boards = json.load(); // a broken file goes to corrupt/, as before
    problems.push(...json.problems);
    let count = 0;
    transaction(() => {
      for (const [cwd, cards] of Object.entries(boards)) {
        cards.forEach((card, i) => {
          if (written.has(card.id)) return; // the same card on two boards: the first one wins
          putCard(cwd, card, i);
          count++;
        });
      }
      let files = [];
      try {
        files = fs.readdirSync(path.join(dir, 'details'));
      } catch {}
      for (const name of files) {
        if (!name.endsWith('.md')) continue;
        const text = fs.readFileSync(path.join(dir, 'details', name), 'utf8');
        if (text) q.setDetails.run(decodeURIComponent(name.slice(0, -3)), text);
      }
      // The log files are named by a hash of the folder: the office comes from the boards, or
      // from the entries of a board that is gone (they carry no cwd, so those are skipped).
      const byHash = new Map([...Object.keys(boards), ...cwds()].map((cwd) => [path.basename(json.logFile(cwd)), cwd]));
      let logs = [];
      try {
        logs = fs.readdirSync(path.join(dir, 'log'));
      } catch {}
      for (const name of logs) {
        const cwd = byHash.get(name);
        if (!cwd) continue;
        for (const entry of json.readLog(cwd, () => true, Infinity).reverse()) putLog(cwd, entry);
      }
      q.setMeta.run('imported', new Date().toISOString());
      q.setMeta.run('schema', String(SCHEMA));
    });
    // Only after the commit: the files go to a backup folder, never deleted.
    const backup = path.join(dir, `json-backup-${stamp()}`);
    fs.mkdirSync(backup, { recursive: true });
    for (const n of names) fs.renameSync(path.join(dir, n), path.join(backup, n));
    return { cards: count, backup };
  }

  return {
    dir,
    kind: 'sqlite',
    file: path.join(dir, DB_FILE),
    problems,
    imported: null,

    load() {
      this.imported = importJson();
      const boards = {};
      written.clear();
      for (const row of q.cards.all()) {
        let card;
        try {
          card = JSON.parse(row.data);
          if (!isObject(card) || typeof card.id !== 'string') throw new Error('unexpected format');
        } catch (err) {
          problems.push({ file: `${DB_FILE}#${row.id}`, reason: err.message });
          continue;
        }
        (boards[row.cwd] ||= []).push(card);
        written.set(row.id, { cwd: row.cwd, position: row.position, data: row.data });
      }
      return boards;
    },

    // The office's board as it is now: changed cards are written, cards no longer on it removed.
    save(cwd, cards) {
      try {
        transaction(() => {
          const keep = new Set();
          cards.forEach((card, i) => {
            keep.add(card.id);
            putCard(cwd, card, i);
          });
          for (const [id, was] of written) {
            if (was.cwd !== cwd || keep.has(id)) continue;
            q.remove.run(id, cwd);
            written.delete(id);
          }
        });
      } catch (err) {
        reread();
        throw err;
      }
    },

    readDetails(cardId) {
      return q.details.get(cardId)?.text || '';
    },

    writeDetails(cardId, text) {
      if (text) q.setDetails.run(cardId, text);
      else q.dropDetails.run(cardId);
    },

    // The office's log. A failure here never stops the change itself.
    appendLog(cwd, entry) {
      try {
        putLog(cwd, entry);
        if (++added % LOG_TRIM_EVERY === 0) q.trimLog.run(cwd, cwd, LOG_KEEP);
      } catch (err) {
        console.warn('[tasks] log', err.message);
      }
    },

    // Entries of the office's log, the newest first. filter(entry) picks some; card narrows it
    // to one card's entries with the index.
    readLog(cwd, filter = () => true, limit = 50, card = null) {
      const out = [];
      const stmt = card ? q.cardLog : q.log;
      const args = card ? [cwd, card] : [cwd];
      const rows = typeof stmt.iterate === 'function' ? stmt.iterate(...args) : stmt.all(...args);
      for (const row of rows) {
        let entry;
        try {
          entry = JSON.parse(row.entry);
        } catch {
          continue;
        }
        if (!filter(entry)) continue;
        out.push(entry);
        if (out.length >= limit) break;
      }
      return out;
    },

    close() {
      try {
        db.close();
      } catch {}
    },
  };
}

// SQLite when the app has it, else the JSON files. A database that exists but can't be opened
// is an error, never a silent switch to the (old or empty) JSON files.
function openTaskStore(dir, { sqlite = loadSqlite(), cwds } = {}) {
  if (!sqlite) return { ...openBoardStore(dir), kind: 'json', close() {} };
  return openSqliteStore(dir, sqlite, cwds);
}

module.exports = { openTaskStore, DB_FILE, LOG_KEEP };
