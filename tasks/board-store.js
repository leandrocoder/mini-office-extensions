// Task boards as JSON files, one per office. Since tasks.db (task-db.js) this is only used by apps
// without node:sqlite, and to read the old files once when they are imported into the database.
// One file per office, so a change only rewrites that office and a broken file doesnt take the
// others with it:
//
// <dataDir>/
//   boards/<hash>.json      { cwd, cards } of one office (hash of the folder)
//   details/<cardId>.md     long text of a card
//   log/<hash>.jsonl        what happened to the cards of one office (added, moved, deleted,
//                           restored), one JSON per line, the newest at the end. A deleted card
//                           is kept whole there, details included, so it can come back.
//   corrupt/                files that could not be read, kept for a look
//
// The long text is written before the board, so a crash in the middle leaves an unused file,
// never a card without its text.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const boardFile = (cwd) => `${crypto.createHash('sha1').update(cwd).digest('hex').slice(0, 16)}.json`;
const LOG_MAX_BYTES = 1024 * 1024; // past this, the older half of the log goes away
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');
const validBoard = (v) =>
  isObject(v) && typeof v.cwd === 'string' && Array.isArray(v.cards) && v.cards.every((c) => isObject(c) && typeof c.id === 'string');

function atomicWrite(file, text, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  const fd = fs.openSync(tmp, 'w', mode);
  try {
    fs.writeSync(fd, text);
    fs.fsyncSync(fd); // without it the rename can survive a power cut and the content not
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
}

// Saving several files is not atomic. After a crash a card can be on two boards or point to an
// agent that is gone: nothing is lost, it only goes back to the Backlog.
// isAgentOf(cwd, id): the agent is in that office.
function repairBoards(boards, isAgentOf) {
  const seen = new Set();
  for (const [cwd, cards] of Object.entries(boards)) {
    boards[cwd] = cards.filter((card) => {
      if (seen.has(card.id)) return false;
      seen.add(card.id);
      const known = card.column === 'todo' || card.column === 'done' || card.column === 'me' || isAgentOf(cwd, card.column);
      if (!known) {
        card.column = 'todo';
        delete card.stage;
        delete card.startedAt;
      }
      return true;
    });
    if (!boards[cwd].length) delete boards[cwd];
  }
  return boards;
}

function openBoardStore(dir) {
  const boardsDir = path.join(dir, 'boards');
  const detailsDir = path.join(dir, 'details');
  const logFile = (cwd) => path.join(dir, 'log', boardFile(cwd).replace(/\.json$/, '.jsonl'));
  const detailsFile = (cardId) => path.join(detailsDir, `${encodeURIComponent(cardId)}.md`);
  const written = new Map(); // file name -> text on disk
  const problems = [];

  function load() {
    const boards = {};
    let names = [];
    try {
      names = fs.readdirSync(boardsDir);
    } catch {}
    for (const name of names) {
      const file = path.join(boardsDir, name);
      if (name.endsWith('.tmp')) {
        fs.rmSync(file, { force: true });
        continue;
      }
      if (!name.endsWith('.json')) continue;
      let text;
      try {
        text = fs.readFileSync(file, 'utf8');
        const value = JSON.parse(text);
        if (!validBoard(value)) throw new Error('unexpected format');
        boards[value.cwd] = [...(boards[value.cwd] || []), ...value.cards];
        written.set(name, text);
      } catch (err) {
        problems.push({ file: `boards/${name}`, reason: err.message });
        try {
          fs.mkdirSync(path.join(dir, 'corrupt'), { recursive: true });
          fs.renameSync(file, path.join(dir, 'corrupt', `${name}.${stamp()}`));
        } catch {}
      }
    }
    return boards;
  }

  // Writes the office's board; an empty one removes the file.
  function save(cwd, cards) {
    const name = boardFile(cwd);
    if (!cards.length) {
      fs.rmSync(path.join(boardsDir, name), { force: true });
      written.delete(name);
      return;
    }
    const text = JSON.stringify({ cwd, cards }, null, 2);
    if (written.get(name) === text) return;
    atomicWrite(path.join(boardsDir, name), text);
    written.set(name, text);
  }

  return {
    dir,
    problems,
    logFile,
    load,
    save,
    readDetails(cardId) {
      try {
        return fs.readFileSync(detailsFile(cardId), 'utf8');
      } catch (err) {
        if (err.code === 'ENOENT') return '';
        throw err;
      }
    },
    writeDetails(cardId, text) {
      if (text) atomicWrite(detailsFile(cardId), text);
      else fs.rmSync(detailsFile(cardId), { force: true });
    },
    // The office's log. A failure here never stops the change itself.
    appendLog(cwd, entry) {
      const file = logFile(cwd);
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.appendFileSync(file, `${JSON.stringify(entry)}\n`);
        if (fs.statSync(file).size > LOG_MAX_BYTES) {
          const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
          atomicWrite(file, `${lines.slice(Math.floor(lines.length / 2)).join('\n')}\n`);
        }
      } catch (err) {
        console.warn('[tasks] log', err.message);
      }
    },
    // Entries of the office's log, the newest first. filter(entry) picks some.
    readLog(cwd, filter = () => true, limit = 50) {
      let text = '';
      try {
        text = fs.readFileSync(logFile(cwd), 'utf8');
      } catch {
        return [];
      }
      const out = [];
      const lines = text.split('\n');
      for (let i = lines.length - 1; i >= 0 && out.length < limit; i--) {
        if (!lines[i]) continue;
        try {
          const entry = JSON.parse(lines[i]);
          if (filter(entry)) out.push(entry);
        } catch {} // a line cut by a crash
      }
      return out;
    },
  };
}

module.exports = { openBoardStore, repairBoards, atomicWrite };
