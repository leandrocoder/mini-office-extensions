// Code extension, the search in every file of an office (main process): starts the worker that does
// it (search-worker.js), gathers what it finds and stops it when it takes too long.

const path = require('path');
const { Worker } = require('worker_threads');
const { matcher } = require('./search-query');

const MAX_MATCHES = 2000;
const TIMEOUT = 15000;
const QUERY_MAX = 1000;

const running = new Map(); // who asked -> stops its search

// { files: [{ rel, matches }], more, slow }. more: there are more matches than these; slow: it was
// stopped before reading every file. { error: 'badRegexp' } or { error: 'failed' } when it could not,
// and { stopped } when the same key asked for another search (a window searches one thing at a time).
async function searchOffice(root, asked, { key = '', unsaved = {}, maxMatches = MAX_MATCHES, timeout = TIMEOUT } = {}) {
  running.get(key)?.();
  const query = {
    text: String(asked?.text || '').slice(0, QUERY_MAX),
    caseSensitive: !!asked?.caseSensitive,
    wholeWord: !!asked?.wholeWord,
    regexp: !!asked?.regexp,
  };
  if (!query.text) return { files: [] };
  try {
    matcher(query);
  } catch {
    return { error: 'badRegexp' };
  }
  return new Promise((resolve) => {
    const files = [];
    const worker = new Worker(path.join(__dirname, 'search-worker.js'), { workerData: { root, query, unsaved, maxMatches } });
    const finish = (result) => {
      clearTimeout(timer);
      if (running.get(key) === stop) running.delete(key);
      worker.terminate();
      resolve(result);
    };
    const stop = () => finish({ stopped: true });
    const timer = setTimeout(() => finish({ files, more: true, slow: true }), timeout);
    running.set(key, stop);
    worker.on('message', (m) => (m.file ? files.push(m.file) : finish({ files, more: m.more })));
    worker.on('error', (err) => {
      console.warn('[code] search', err);
      finish({ error: 'failed' });
    });
  });
}

const stopSearch = (key) => running.get(key)?.();

function stopSearches() {
  for (const stop of [...running.values()]) stop();
}

module.exports = { searchOffice, stopSearch, stopSearches };
