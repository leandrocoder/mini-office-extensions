// The drawings on disk, one pair of files for each:
//
//   drawings/<id>.excalidraw   the drawing, in Excalidraw's own format (it opens in excalidraw.com)
//   drawings/<id>.json         { id, cwd, name, createdAt, updatedAt, thumb }
//
// A deleted drawing goes to trash/ (so it can come back) and leaves the disk after 30 days.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const TRASH_DAYS = 30;
const NAME_MAX = 120;
const THUMB_MAX = 200000;
const isId = (id) => typeof id === 'string' && /^[0-9a-f-]{36}$/.test(id);
const cleanName = (name) => String(name || '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
const isThumb = (thumb) => typeof thumb === 'string' && thumb.length <= THUMB_MAX && /^data:image\/(webp|png);base64,/.test(thumb);

const EMPTY = JSON.stringify({ type: 'excalidraw', version: 2, source: 'mini-office', elements: [], appState: {}, files: {} }, null, 2);

function isDrawing(text) {
  try {
    const value = JSON.parse(text);
    return value?.type === 'excalidraw' && Array.isArray(value.elements);
  } catch {
    return false;
  }
}

// Written to the side and renamed: closing the app in the middle never leaves half a drawing.
function atomicWrite(file, text) {
  const tmp = `${file}.tmp`;
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeFileSync(fd, text);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
}

function openStore(dataDir, { now = () => new Date() } = {}) {
  const dir = path.join(dataDir, 'drawings');
  const trash = path.join(dataDir, 'trash');
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(trash, { recursive: true });
  const drawings = new Map(); // id -> the .json

  const sceneFile = (id, where = dir) => path.join(where, `${id}.excalidraw`);
  const metaFile = (id, where = dir) => path.join(where, `${id}.json`);
  const saveMeta = (meta) => atomicWrite(metaFile(meta.id), JSON.stringify(meta, null, 2));
  const get = (id) => (isId(id) ? drawings.get(id) || null : null);

  for (const name of fs.readdirSync(dir)) {
    const id = path.basename(name, '.json');
    if (name.endsWith('.tmp')) fs.rmSync(path.join(dir, name), { force: true });
    if (!name.endsWith('.json') || !isId(id)) continue;
    try {
      const meta = JSON.parse(fs.readFileSync(metaFile(id), 'utf8'));
      if (typeof meta?.cwd !== 'string' || !fs.existsSync(sceneFile(id))) throw new Error('unexpected format');
      drawings.set(id, { ...meta, id });
    } catch (err) {
      console.warn('[draw] unreadable', name, err.message);
    }
  }
  for (const name of fs.readdirSync(trash)) {
    const file = path.join(trash, name);
    if (now() - fs.statSync(file).ctimeMs > TRASH_DAYS * 24 * 3600 * 1000) fs.rmSync(file, { force: true });
  }

  function create(cwd, name, text = EMPTY, thumb = '') {
    if (!cwd || typeof cwd !== 'string' || !isDrawing(text)) return null;
    const at = now().toISOString();
    const meta = { id: crypto.randomUUID(), cwd, name: cleanName(name), createdAt: at, updatedAt: at, thumb: isThumb(thumb) ? thumb : '' };
    atomicWrite(sceneFile(meta.id), text);
    saveMeta(meta);
    drawings.set(meta.id, meta);
    return meta;
  }

  function change(id, patch) {
    const meta = get(id);
    if (!meta) return null;
    Object.assign(meta, patch);
    saveMeta(meta);
    return meta;
  }

  return {
    get,
    create,
    // The last changed first.
    list: (cwd) => [...drawings.values()].filter((d) => d.cwd === cwd).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    all: () => [...drawings.values()],
    read: (id) => (get(id) ? fs.readFileSync(sceneFile(id), 'utf8') : null),
    save(id, text) {
      if (!get(id) || !isDrawing(text)) return null;
      atomicWrite(sceneFile(id), text);
      return change(id, { updatedAt: now().toISOString() });
    },
    rename: (id, name) => (cleanName(name) ? change(id, { name: cleanName(name) }) : get(id)),
    setThumb: (id, thumb) => (thumb === '' || isThumb(thumb) ? change(id, { thumb }) : null),
    duplicate(id, name) {
      const meta = get(id);
      return meta && create(meta.cwd, name, fs.readFileSync(sceneFile(id), 'utf8'), meta.thumb);
    },
    remove(id) {
      const meta = get(id);
      if (!meta) return null;
      fs.renameSync(sceneFile(id), sceneFile(id, trash));
      fs.renameSync(metaFile(id), metaFile(id, trash));
      drawings.delete(id);
      return meta;
    },
    restore(id) {
      if (!isId(id) || drawings.has(id) || !fs.existsSync(metaFile(id, trash))) return null;
      const meta = JSON.parse(fs.readFileSync(metaFile(id, trash), 'utf8'));
      fs.renameSync(sceneFile(id, trash), sceneFile(id));
      fs.renameSync(metaFile(id, trash), metaFile(id));
      drawings.set(id, meta);
      return meta;
    },
    moveOffice(from, to) {
      const moved = [...drawings.values()].filter((d) => d.cwd === from);
      for (const d of moved) change(d.id, { cwd: to });
      return moved.length > 0;
    },
  };
}

module.exports = { openStore, isDrawing };
