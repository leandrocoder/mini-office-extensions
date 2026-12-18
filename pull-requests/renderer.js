// Git extension, window part: a screen with two tabs for the office picked on the top bar.
// - Changes: the branch each repo is on and its files compared with the remote, with the diff of
//   each file.
// - Pull requests: the open PRs, with filters for mine (the default), asking my review and all. Each
//   filter is a search on GitHub, so "mine" only brings yours.
// On the office panel, a tile and a box with your PRs and a box with the branches; commands in the
// palette and a badge with how many of your PRs fail CI in the current office.
MiniOffice.extension((ext) => {
  const { el, button } = ext.ui;
  const t = ext.t;
  const HUB_LIMIT = 6;
  const FILTER_KEY = 'mo-ext-prs-filter';
  const HUB_FILTER = 'mine';
  const TAB_KEY = 'mo-ext-git-tab';
  const AGAINST_KEY = 'mo-ext-git-against';

  const results = new Map(); // `${cwd}\n${filter}` -> last result from main.js
  const loading = new Set(); // keys being looked up
  let filter = ['review', 'all'].includes(localStorage.getItem(FILTER_KEY)) ? localStorage.getItem(FILTER_KEY) : 'mine';

  let tab = localStorage.getItem(TAB_KEY) === 'prs' ? 'prs' : 'changes';

  const hasCurrent = typeof ext.offices.current === 'function';
  const currentOffice = () => (hasCurrent && ext.offices.current()) || ext.agents.active()?.cwd || null;
  const officeName = (cwd) => ext.offices.get(cwd)?.name || ext.ui.tildify(cwd);
  const keyOf = (cwd, f) => `${cwd}\n${f}`;
  const resultOf = (cwd, f) => results.get(keyOf(cwd, f)) || null;
  let login = '';
  const isMine = (pr) => !!login && pr.author === login;
  const asksMe = (pr) => !!login && pr.reviewers.includes(login);
  const prsIn = (result) => (result?.repos || []).flatMap((r) => r.prs.map((pr) => ({ ...pr, repo: r.repo })));

  function paintBadge() {
    const cwd = currentOffice();
    const failing = cwd ? prsIn(resultOf(cwd, HUB_FILTER)).filter((pr) => pr.checks === 'fail').length : 0;
    ext.view.setBadge(String(failing || ''));
  }

  function apply(result) {
    if (!result?.cwd) return;
    const key = keyOf(result.cwd, result.filter);
    results.set(key, result);
    loading.delete(key);
    if (result.login) login = result.login;
    paintBadge();
    if (result.filter === HUB_FILTER) ext.hub.refresh();
    repaint('prs');
  }

  // A repaint because of one tab, only when it is the one on screen.
  function repaint(which) {
    if (ext.view.isOpen() && tab === which) ext.view.rerender();
  }

  function pickTab(next) {
    tab = next;
    localStorage.setItem(TAB_KEY, next);
  }

  // force: look on GitHub now; otherwise main.js answers from its last minute.
  let painting = false; // inside render

  function load(cwd, f, force = false) {
    if (!cwd) return;
    const key = keyOf(cwd, f);
    if (loading.has(key)) return;
    loading.add(key);
    // Repaint to show "looking…", but never from inside render (that would paint the screen twice).
    if (!painting) repaint('prs');
    ext
      .invoke('list', cwd, f, force)
      .then(apply)
      .catch(() => apply({ cwd, filter: f, at: Date.now(), login: '', error: 'failed', repos: [] }));
  }

  ext.on('updated', apply);

  function openScreen(cwd, which) {
    pickTab(which);
    if (cwd && hasCurrent && typeof ext.offices.set === 'function') ext.offices.set(cwd);
    if (ext.view.isOpen()) ext.view.rerender();
    else ext.view.open();
  }

  // ---------- One PR ----------

  function tags(pr) {
    const out = [];
    if (pr.draft) out.push(['draft', t('tag.draft')]);
    if (asksMe(pr)) out.push(['ask', t('tag.asksYou')]);
    if (pr.review === 'approved') out.push(['ok', t('tag.approved')]);
    else if (pr.review === 'changes_requested') out.push(['bad', t('tag.changes')]);
    return out;
  }

  const checksTitle = (pr) => t(`checks.${pr.checks}`);

  function prRow(pr) {
    const li = el('li', `prs-row checks-${pr.checks}`);
    li.tabIndex = 0;
    li.setAttribute('role', 'link');
    const dot = el('span', 'prs-dot');
    dot.title = checksTitle(pr);
    const main = el('div', 'prs-main');
    const head = el('div', 'prs-head');
    head.append(el('span', 'prs-num', `#${pr.number}`), el('span', 'prs-title', pr.title));
    for (const [kind, text] of tags(pr)) head.append(el('span', `prs-tag ${kind}`, text));
    const meta = el('div', 'prs-meta');
    const parts = [pr.author ? `@${pr.author}` : '', pr.branch && pr.base ? `${pr.branch} → ${pr.base}` : pr.branch, checksTitle(pr), pr.updatedAt ? ext.ui.when(pr.updatedAt) : ''];
    meta.textContent = parts.filter(Boolean).join(' · ');
    main.append(head, meta);
    li.append(dot, main);
    li.title = pr.url;
    const go = () => ext.ui.openExternal(pr.url);
    li.addEventListener('click', go);
    li.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') go();
    });
    return li;
  }

  // ---------- Screen ----------

  function segmented(options, value, onPick) {
    const box = el('div', 'prs-seg');
    for (const [key, label] of options) {
      const b = button(`prs-seg-btn${key === value ? ' on' : ''}`, label, () => key !== value && onPick(key));
      b.setAttribute('aria-pressed', String(key === value));
      box.append(b);
    }
    return box;
  }

  function errorText(kind) {
    return t(`error.${['noGh', 'noAuth'].includes(kind) ? kind : 'failed'}`);
  }

  function render(body) {
    painting = true;
    try {
      body.replaceChildren();
      paint(body);
    } finally {
      painting = false;
    }
  }

  function paint(body) {
    const cwd = currentOffice();
    const wrap = el('div', 'prs');
    if (!cwd) {
      wrap.append(el('p', 'hint', t('empty.noOffice')));
      return body.append(wrap);
    }
    const bar = el('div', 'prs-bar');
    bar.append(
      el('h2', 'prs-office', officeName(cwd)),
      segmented(
        [
          ['changes', t('tab.changes')],
          ['prs', t('tab.prs')],
        ],
        tab,
        (which) => {
          pickTab(which);
          ext.view.rerender();
        },
      ),
    );
    wrap.append(bar);
    body.append(wrap);
    if (tab === 'prs') paintPrs(wrap, bar, cwd);
    else paintChanges(wrap, bar, cwd);
  }

  function paintPrs(wrap, bar, cwd) {
    const key = keyOf(cwd, filter);
    const result = resultOf(cwd, filter);
    if (!result && !loading.has(key)) load(cwd, filter);
    const busy = loading.has(key);

    bar.append(
      segmented(
        [
          ['mine', t('filter.mine')],
          ['review', t('filter.review')],
          ['all', t('filter.all')],
        ],
        filter,
        (f) => {
          filter = f;
          localStorage.setItem(FILTER_KEY, f);
          ext.view.rerender();
        },
      ),
    );
    const right = el('div', 'prs-bar-right');
    if (result?.at) right.append(el('span', 'hint', t('updated', { when: ext.ui.when(new Date(result.at).toISOString()) })));
    const refresh = button('hub-action', busy ? `⟳ ${t('loading')}` : `⟳ ${t('refresh')}`, () => load(cwd, filter, true));
    refresh.disabled = busy;
    right.append(refresh);
    bar.append(right);
    if (!result) {
      wrap.append(el('p', 'hint', t('loading')));
      return;
    }
    if (result.error) {
      wrap.append(el('p', 'prs-error', errorText(result.error)));
      return;
    }
    if (!result.repos.length) {
      wrap.append(el('p', 'hint', t('empty.noRepoOffice', { office: officeName(cwd) })));
      return;
    }

    const emptyKey = filter === 'mine' ? 'empty.mine' : filter === 'review' ? 'empty.review' : 'empty.repo';
    // Only the repos with PRs in this filter (and the ones that failed to load, so you know).
    const shown = result.repos.filter((repo) => repo.error || repo.prs.length);
    if (!shown.length) wrap.append(el('p', 'hint', t(emptyKey)));
    for (const repo of shown) {
      const link = repo.url ? button('link', t('repo.open'), () => ext.ui.openExternal(`${repo.url}/pulls`)) : null;
      const box = ext.ui.section(`${repo.repo} · ${repo.prs.length}`, link);
      box.classList.add('prs-repo');
      if (repo.error) box.append(el('p', 'prs-error', errorText(repo.error)));
      else {
        const ul = el('ul', 'prs-list');
        ul.append(...repo.prs.map(prRow));
        box.append(ul);
      }
      wrap.append(box);
    }
  }

  // ---------- Changes: the branch and the files compared with the remote ----------

  const STALE_MS = 15 * 1000;
  const AGENTS_WAIT_MS = 3000;
  const OPEN_REPOS = 4; // an office with more repos than this starts with them closed
  const LINES_SHOWN = 1500; // lines of a diff shown before "show everything"
  const LINE_MAX = 2000;
  const LETTER = { modified: 'M', added: 'A', deleted: 'D', renamed: 'R', untracked: 'U', conflict: '!' };

  const changesResults = new Map(); // `${cwd}\n${against}` -> last result
  const changesLoading = new Map(); // same key -> promise
  const fetching = new Set(); // offices being fetched
  const fetchErrors = new Map(); // repo folder -> git's message
  const diffs = new Map(); // diffKey -> { data, full }: the open files
  const repoOpen = new Map(); // repo folder -> opened or closed by hand
  let against = localStorage.getItem(AGAINST_KEY) === 'default' ? 'default' : 'upstream';

  const changesOf = (cwd, a) => changesResults.get(keyOf(cwd, a)) || null;
  const sameBut = (a, b) => JSON.stringify({ ...a, at: 0 }) === JSON.stringify({ ...b, at: 0 });
  const diffKey = (cwd, a, repo, side, file) => [cwd, a, repo.dir, side, file.path].join('\n');

  function loadChanges(cwd, a) {
    const key = keyOf(cwd, a);
    if (!cwd) return null;
    if (!changesLoading.has(key)) changesLoading.set(key, readChanges(cwd, a, key));
    return changesLoading.get(key);
  }

  async function readChanges(cwd, a, key) {
    let result;
    try {
      result = await ext.invoke('changes', cwd, a);
    } catch {
      result = { cwd, against: a, error: 'failed', repos: [] };
    }
    result = { ...result, at: Date.now() };
    changesLoading.delete(key);
    const before = changesResults.get(key);
    changesResults.set(key, result);
    refreshDiffs(cwd, a, result);
    if (before && sameBut(before, result)) return;
    if (a === 'upstream') ext.hub.refresh();
    if (cwd === currentOffice() && a === against) repaint('changes');
  }

  // Reads the open files again: they may have changed with the same number of lines.
  function refreshDiffs(cwd, a, result) {
    const alive = new Set();
    for (const repo of result.repos) {
      if (repo.error) continue;
      for (const [side, files] of [['local', repo.files], ['incoming', repo.incoming]]) {
        for (const file of files) {
          const key = diffKey(cwd, a, repo, side, file);
          if (!diffs.has(key)) continue;
          alive.add(key);
          loadDiff(key, cwd, repo, side, file);
        }
      }
    }
    for (const key of diffs.keys()) if (key.startsWith(`${keyOf(cwd, a)}\n`) && !alive.has(key)) diffs.delete(key);
  }

  async function loadDiff(key, cwd, repo, side, file) {
    const asked = { side, base: repo.base, target: repo.target, path: file.path, from: file.from, status: file.status };
    const entry = diffs.get(key);
    const turn = (entry.turn = (entry.turn || 0) + 1);
    const data = await ext.invoke('diff', cwd, repo.dir, asked).catch(() => ({ error: 'failed' }));
    if (diffs.get(key) !== entry || entry.turn !== turn) return; // closed, or asked again
    if (entry.data && JSON.stringify(entry.data) === JSON.stringify(data)) return;
    entry.data = data;
    if (entry.node?.isConnected) paintDiff(entry);
  }

  // What is on screen, read again (the window came back, an agent did something).
  function refreshChanges() {
    if (ext.view.isOpen() && tab === 'changes') loadChanges(currentOffice(), against);
  }
  let agentsTimer = null;
  ext.agents.onChange(() => {
    if (agentsTimer || !ext.view.isOpen() || tab !== 'changes') return;
    agentsTimer = setTimeout(() => {
      agentsTimer = null;
      refreshChanges();
    }, AGENTS_WAIT_MS);
  });
  window.addEventListener('focus', refreshChanges);

  async function fetchRemote(cwd) {
    if (fetching.has(cwd)) return;
    fetching.add(cwd);
    repaint('changes');
    try {
      const done = await ext.invoke('fetch', cwd);
      for (const [dir, res] of Object.entries(done)) {
        if (res.error) fetchErrors.set(dir, res.detail || '');
        else fetchErrors.delete(dir);
      }
    } catch {
      for (const repo of changesOf(cwd, against)?.repos || []) fetchErrors.set(repo.dir, '');
    }
    await changesLoading.get(keyOf(cwd, against)); // one that started before the fetch
    await loadChanges(cwd, against);
    fetching.delete(cwd);
    repaint('changes');
  }

  const branchText = (repo) => repo.branch || t('git.detached', { commit: String(repo.head || '').slice(0, 7) });
  const syncText = (repo) => [repo.ahead ? `↑${repo.ahead}` : '', repo.behind ? `↓${repo.behind}` : ''].filter(Boolean).join(' ');

  function counts(added, removed) {
    const box = el('span', 'git-counts');
    if (added) box.append(el('span', 'git-add', `+${added}`));
    if (removed) box.append(el('span', 'git-del', `−${removed}`));
    return box;
  }

  function paintDiff(entry) {
    const { node, data } = entry;
    node.replaceChildren();
    if (!data) return node.append(el('p', 'hint', t('git.reading')));
    if (data.error) return node.append(el('p', 'hint', t(`git.diff.${['tooBig', 'gone'].includes(data.error) ? data.error : 'failed'}`)));
    if (data.binary) return node.append(el('p', 'hint', t('git.diff.binary')));
    if (!data.hunks.length) return node.append(el('p', 'hint', t('git.diff.noText')));
    const code = el('div', 'git-code');
    const total = data.hunks.reduce((n, h) => n + h.lines.length, 0);
    let left = entry.full ? Infinity : LINES_SHOWN;
    for (const hunk of data.hunks) {
      if (left <= 0) break;
      code.append(el('div', 'git-line hunk', hunk.header));
      for (const line of hunk.lines.slice(0, left)) {
        const row = el('div', `git-line${line.type === '+' ? ' add' : line.type === '-' ? ' del' : line.type === '\\' ? ' note' : ''}`);
        const text = line.text.length > LINE_MAX ? `${line.text.slice(0, LINE_MAX)}…` : line.text;
        row.append(el('span', 'git-no', line.old ?? ''), el('span', 'git-no', line.new ?? ''), el('span', 'git-sign', line.type === '\\' ? '' : line.type), el('span', 'git-text', text));
        code.append(row);
      }
      left -= hunk.lines.length;
    }
    node.append(code);
    if (!entry.full && total > LINES_SHOWN) {
      node.append(
        button('link', t('git.diff.all', { n: total }), () => {
          entry.full = true;
          paintDiff(entry);
        }),
      );
    }
  }

  function fileRow(cwd, repo, side, file) {
    const key = diffKey(cwd, against, repo, side, file);
    const row = el('details', 'git-file');
    const head = el('summary', 'git-file-head');
    const letter = el('span', `git-letter ${file.status}`, LETTER[file.status]);
    letter.title = t(`git.status.${file.status}`);
    const name = el('span', 'git-path');
    const cut = file.path.replace(/\/$/, '').lastIndexOf('/') + 1;
    name.append(el('span', 'git-dir', file.path.slice(0, cut)), file.path.slice(cut));
    if (file.from) name.append(el('span', 'git-dir', ` ← ${file.from}`));
    name.title = file.from ? `${file.from} → ${file.path}` : file.path;
    head.append(letter, name);
    if (file.uncommitted) head.append(el('span', 'prs-tag', t('git.uncommitted')));
    head.append(counts(file.added, file.removed));
    const node = el('div', 'git-diff');
    row.append(head, node);
    const show = () => {
      const entry = diffs.get(key) || {};
      const known = diffs.has(key);
      diffs.set(key, entry);
      entry.node = node;
      paintDiff(entry);
      if (!known) loadDiff(key, cwd, repo, side, file);
    };
    if (diffs.has(key)) {
      row.open = true;
      show();
    }
    row.addEventListener('toggle', () => {
      if (!row.isConnected) return;
      if (!row.open) diffs.delete(key);
      else if (!diffs.has(key)) show();
    });
    return row;
  }

  function fileGroup(cwd, repo, side, title, files, total) {
    const box = el('div', 'git-group');
    const sum = (k) => files.reduce((n, f) => n + (f[k] || 0), 0);
    const head = el('div', 'git-group-head');
    head.append(el('span', '', `${title} · ${total}`), counts(sum('added'), sum('removed')));
    box.append(head, ...files.map((f) => fileRow(cwd, repo, side, f)));
    if (total > files.length) box.append(el('p', 'hint', t('git.moreFiles', { n: total - files.length })));
    return box;
  }

  // What the branch is compared with, in a sentence.
  function compareText(repo) {
    if (!repo.remote) return t('git.noRemote');
    if (!repo.compare) return t('git.notFetched');
    const { name, kind } = repo.compare;
    if (repo.branch && !repo.options.upstream) return t('git.notPublished', { ref: name });
    return t(kind === 'upstream' ? 'git.vsUpstream' : 'git.vsDefault', { ref: name });
  }

  function repoBox(cwd, repo, several) {
    const box = el('details', 'git-repo');
    box.open = repoOpen.get(repo.dir) ?? several <= OPEN_REPOS;
    box.addEventListener('toggle', () => box.isConnected && repoOpen.set(repo.dir, box.open));
    const head = el('summary', 'git-repo-head');
    const name = el('span', 'git-repo-name', repo.name);
    name.title = repo.dir;
    head.append(name);
    box.append(head);
    if (repo.error) {
      head.append(el('span', 'prs-error', t('git.error.failed')));
      if (repo.detail) box.append(el('p', 'prs-error', repo.detail));
      return box;
    }
    const branch = el('span', 'git-branch', branchText(repo));
    branch.title = repo.branch ? t('git.branch', { branch: repo.branch }) : t('git.detachedHint');
    head.append(branch);
    if (repo.ahead) head.append(Object.assign(el('span', 'git-sync', `↑${repo.ahead}`), { title: t('git.ahead', { n: repo.ahead }) }));
    if (repo.behind) head.append(Object.assign(el('span', 'git-sync', `↓${repo.behind}`), { title: t('git.behind', { n: repo.behind }) }));
    head.append(el('span', 'git-total', repo.fileCount ? t('git.files', { n: repo.fileCount }) : ''));

    const info = [compareText(repo)];
    if (repo.compare && repo.fetchedAt) info.push(t('git.fetched', { when: ext.ui.when(repo.fetchedAt) }));
    box.append(el('p', 'hint git-info', info.join(' · ')));
    if (fetchErrors.has(repo.dir)) box.append(el('p', 'prs-error', [t('git.error.fetch'), fetchErrors.get(repo.dir)].filter(Boolean).join(' ')));
    if (repo.fileCount) box.append(fileGroup(cwd, repo, 'local', t(repo.compare ? 'git.local' : 'git.localOnly'), repo.files, repo.fileCount));
    if (repo.incomingCount) box.append(fileGroup(cwd, repo, 'incoming', t('git.incoming'), repo.incoming, repo.incomingCount));
    if (!repo.fileCount && !repo.incomingCount) box.append(el('p', 'hint', t(repo.compare ? 'git.same' : 'git.clean')));
    return box;
  }

  function paintChanges(wrap, bar, cwd) {
    const result = changesOf(cwd, against);
    if (!result || Date.now() - result.at > STALE_MS) loadChanges(cwd, against);
    const repos = result?.repos || [];

    // Only when some repo has both to pick from.
    if (repos.some((r) => r.options?.upstream && r.options.default && r.options.upstream !== r.options.default)) {
      const pick = segmented(
        [
          ['upstream', t('git.against.upstream')],
          ['default', t('git.against.default')],
        ],
        against,
        (a) => {
          against = a;
          localStorage.setItem(AGAINST_KEY, a);
          ext.view.rerender();
        },
      );
      pick.title = t('git.against');
      bar.append(pick);
    }
    const right = el('div', 'prs-bar-right');
    right.append(button('hub-action', `⟳ ${t('refresh')}`, () => loadChanges(cwd, against), t('git.refreshHint')));
    if (repos.some((r) => r.remote)) {
      const busy = fetching.has(cwd);
      const fetch = button('hub-action', `⇣ ${t(busy ? 'git.fetching' : 'git.fetch')}`, () => fetchRemote(cwd), t('git.fetchHint'));
      fetch.disabled = busy;
      right.append(fetch);
    }
    bar.append(right);

    if (!result) return wrap.append(el('p', 'hint', t('git.reading')));
    if (result.error) return wrap.append(el('p', 'prs-error', t(`git.error.${result.error === 'noGit' ? 'noGit' : 'failed'}`)));
    if (!repos.length) return wrap.append(el('p', 'hint', t('git.noRepo', { office: officeName(cwd) })));
    wrap.append(...repos.map((repo) => repoBox(cwd, repo, repos.length)));
  }

  ext.view.set({
    title: () => t('title'),
    render,
  });

  if (hasCurrent && typeof ext.offices.onChange === 'function') {
    ext.offices.onChange((cwd) => {
      paintBadge();
      if (ext.view.isOpen()) ext.view.rerender();
    });
  }

  ext.palette.add(() => {
    const cwd = currentOffice();
    if (!cwd) return [];
    const office = officeName(cwd);
    return [
      { icon: '🌿', label: t('palette.changes', { office }), run: () => openScreen(cwd, 'changes') },
      { icon: '🔀', label: t('palette.open', { office }), run: () => openScreen(cwd, 'prs') },
    ];
  });

  // ---------- Office panel: your PRs ----------

  const hubResult = (cwd) => {
    const result = resultOf(cwd, HUB_FILTER);
    if (!result) load(cwd, HUB_FILTER);
    return result;
  };

  ext.hub.tile((cwd) => {
    const result = hubResult(cwd);
    if (result && (result.error || !result.repos.length)) return null;
    const prs = prsIn(result);
    const failing = prs.filter((pr) => pr.checks === 'fail').length;
    return { icon: '🔀', value: result ? prs.length : '…', label: t('hub.tile'), sub: failing ? t('hub.failing', { n: failing }) : '', open: () => openScreen(cwd, 'prs') };
  });

  ext.hub.section((cwd) => {
    const result = hubResult(cwd);
    if (result && (result.error || !result.repos.length)) return null;
    const box = ext.ui.section(`🔀 ${t('hub.title')}`, button('link', t('hub.seeAll'), () => openScreen(cwd, 'prs')));
    if (!result) {
      box.append(el('p', 'hint', t('loading')));
      return box;
    }
    const several = result.repos.length > 1;
    const prs = prsIn(result);
    if (!prs.length) {
      box.append(el('p', 'hint', t('empty.mine')));
      return box;
    }
    const ul = el('ul', 'hub-cards');
    for (const pr of prs.slice(0, HUB_LIMIT)) {
      const li = el('li', `prs-hub-row checks-${pr.checks}`);
      const dot = el('span', 'prs-dot');
      dot.title = checksTitle(pr);
      const side = [several ? pr.repo.split('/')[1] : '', checksTitle(pr)];
      li.append(dot, el('span', 'prs-num', `#${pr.number}`), el('span', 'hub-card-title', pr.title), el('span', 'hub-card-col', side.filter(Boolean).join(' · ')));
      li.title = [pr.title, `${pr.repo} · ${pr.branch}`].join('\n');
      li.addEventListener('click', () => ext.ui.openExternal(pr.url));
      ul.append(li);
    }
    if (prs.length > HUB_LIMIT) {
      const more = el('li', 'hint', t('hub.more', { n: prs.length - HUB_LIMIT }));
      more.addEventListener('click', () => openScreen(cwd, 'prs'));
      ul.append(more);
    }
    box.append(ul);
    return box;
  });

  // ---------- Office panel: the branches ----------

  ext.hub.section((cwd) => {
    const result = changesOf(cwd, 'upstream');
    if (!result || Date.now() - result.at > STALE_MS) loadChanges(cwd, 'upstream');
    if (!result || result.error || !result.repos.length) return null;
    const box = ext.ui.section(`🌿 ${t('hub.branches')}`, button('link', t('hub.changes'), () => openScreen(cwd, 'changes')));
    const ul = el('ul', 'hub-cards');
    for (const repo of result.repos.slice(0, HUB_LIMIT)) {
      const li = el('li');
      const side = repo.error ? t('git.error.failed') : [syncText(repo), repo.uncommitted ? t('git.uncommittedCount', { n: repo.uncommitted }) : ''].filter(Boolean).join(' · ');
      li.append(el('span', 'hub-card-title', repo.name), repo.error ? '' : el('span', 'git-branch', branchText(repo)), el('span', 'hub-card-col', side));
      li.title = repo.dir;
      li.addEventListener('click', () => openScreen(cwd, 'changes'));
      ul.append(li);
    }
    if (result.repos.length > HUB_LIMIT) {
      const more = el('li', 'hint', t('hub.more', { n: result.repos.length - HUB_LIMIT }));
      more.addEventListener('click', () => openScreen(cwd, 'changes'));
      ul.append(more);
    }
    box.append(ul);
    return box;
  });

  return () => {
    clearTimeout(agentsTimer);
    window.removeEventListener('focus', refreshChanges);
  };
});
