// Code extension, the search in every file of an office. Runs in a worker thread (see search.js),
// so a big office or a slow regular expression never holds the app, and can be stopped at any time.
// Posts { file } per file with matches and { done } at the end.

const { parentPort, workerData } = require('worker_threads');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { SKIP, HIDDEN, IMAGES, TEXT_MAX, toPosix } = require('./files');
const { matcher } = require('./search-query');

const MAX_FILES = 100000; // files listed, so an office on a huge folder ends
const PREVIEW_BEFORE = 40; // characters of the line shown before the match
const PREVIEW_MAX = 240;
// A regular expression can take time that grows with the square of the line: \w+x( on one line of
// base64 takes minutes. Longer lines (minified code, data) are only searched for plain text.
const REGEXP_LINE_MAX = 5000;

const { root, query, unsaved, maxMatches } = workerData;

// What git has in dir that it doesnt ignore, tracked or not: paths relative to dir. null when git
// could not tell.
function gitFiles(dir) {
  try {
    // No fsmonitor: it is a command the repo's own config could name.
    const args = ['-C', dir, '-c', 'core.fsmonitor=false', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'];
    const out = execFileSync('git', args, { maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    return [...new Set(out.toString('utf8').split('\0').filter(Boolean))];
  } catch {
    return null;
  }
}

// The same files the tree shows with the ignored ones hidden: what git doesnt ignore in repos (and
// in the repos inside them), and everything but node_modules, dist and the like outside git.
function listFiles() {
  const files = [];
  const add = (full) => files.length < MAX_FILES && files.push(toPosix(path.relative(root, full)));
  const walk = (dir) => {
    if (files.length >= MAX_FILES) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    const listed = entries.some((e) => e.name === '.git') ? gitFiles(dir) : null;
    if (listed) {
      for (const rel of listed) {
        const full = path.join(dir, rel);
        // A folder in git's list is another repo: a submodule or one not added.
        const stat = fs.lstatSync(full, { throwIfNoEntry: false });
        if (stat?.isDirectory()) walk(full);
        else if (stat?.isFile() && !HIDDEN.has(path.basename(rel))) add(full);
      }
      return;
    }
    for (const e of entries) {
      if (HIDDEN.has(e.name) || SKIP.has(e.name)) continue;
      if (e.isDirectory()) walk(path.join(dir, e.name));
      else if (e.isFile()) add(path.join(dir, e.name));
    }
  };
  walk(root);
  const { compare } = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  return files.sort(compare);
}

// The text of a file as the editor shows it (what was typed and not saved wins), or null when it
// isnt text the editor opens.
function textOf(rel) {
  if (Object.hasOwn(unsaved, rel)) return unsaved[rel];
  if (IMAGES[path.extname(rel).toLowerCase()]) return null;
  try {
    const full = path.join(root, rel);
    if (fs.statSync(full).size > TEXT_MAX) return null;
    const buf = fs.readFileSync(full);
    if (buf.subarray(0, 8000).includes(0)) return null;
    return buf.toString('utf8').replace(/\r\n/g, '\n');
  } catch {
    return null;
  }
}

// { line, col, length, before, text, after }: where the match is, and its line cut around it.
function preview(line, number, from, length) {
  let start = Math.max(0, from - PREVIEW_BEFORE);
  const indent = line.length - line.trimStart().length;
  if (start <= indent) start = Math.min(indent, from);
  const text = line.slice(from, Math.min(from + length, from + PREVIEW_MAX));
  return {
    line: number,
    col: from,
    length,
    before: (start > indent ? '…' : '') + line.slice(start, from),
    text,
    after: line.slice(from + length, from + length + Math.max(0, PREVIEW_MAX - text.length)),
  };
}

const find = matcher(query);
let left = maxMatches;
let more = false;
for (const rel of listFiles()) {
  const text = textOf(rel);
  if (!text) continue;
  const matches = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length && !more; i++) {
    if (query.regexp && lines[i].length > REGEXP_LINE_MAX) continue;
    for (const [from, length] of find(lines[i])) {
      if (!left) {
        more = true;
        break;
      }
      left--;
      matches.push(preview(lines[i], i + 1, from, length));
    }
  }
  if (matches.length) parentPort.postMessage({ file: { rel, matches } });
  if (more) break;
}
parentPort.postMessage({ done: true, more });
