// Git extension, window part: one screen for the office picked on the top bar. On the left, the repos
// with open PRs about you, the ones you opened at first, or the ones asking your review or mentioning
// you: in each, the branch on this computer compared with the remote, and the PRs. The picked one opens its files right there, and
// the diff of the picked file takes the right side.
// On the office panel, a tile and a box with the same PRs and a box with the branches of the same
// repos; commands in the palette and a badge with how many of your PRs fail CI.
MiniOffice.extension((ext) => {
  const { el, button } = ext.ui;
  const t = ext.t;
  const HUB_LIMIT = 6;
  const STALE_MS = 15 * 1000; // local files
  const PRS_STALE_MS = 60 * 1000;
  const AGENTS_WAIT_MS = 3000;
  const LINES_SHOWN = 1500; // lines of a diff shown before "show everything"
  const LINE_MAX = 2000;
  const SPLIT_MIN = 820; // px: a narrower diff starts in one column
  const LIST_MIN = 240;
  const LIST_MAX = 640;
  const BRANCH_ICON =
    '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="4" cy="3.5" r="1.8"/><circle cx="4" cy="12.5" r="1.8"/><circle cx="12" cy="5.5" r="1.8"/><path d="M4 5.3v5.4M12 7.3c0 2.4-3.6 2.2-7 3.6"/></svg>';
  const LETTER = { modified: 'M', added: 'A', deleted: 'D', renamed: 'R', untracked: 'U', conflict: '!' };
  const KEYS = { against: 'mo-ext-git-against', mode: 'mo-ext-git-mode', width: 'mo-ext-git-list', closed: 'mo-ext-git-closed' };

  const currentOffice = () => ext.offices.current?.() || ext.agents.active()?.cwd || null;
  const officeName = (cwd) => ext.offices.get(cwd)?.name || ext.ui.tildify(cwd);
  const errorText = (kind) => t(`error.${['noGh', 'noAuth'].includes(kind) ? kind : 'failed'}`);
  const onScreen = (cwd) => ext.view.isOpen() && cwd === currentOffice();
  const same = (a, b) => JSON.stringify({ ...a, at: 0 }) === JSON.stringify({ ...b, at: 0 });

  // ---------- Pull requests ----------

  const prResults = new Map(); // office -> last result from main.js
  const prLoading = new Map(); // office -> promise
  const prFiles = new Map(); // prKey -> { files } | { error } | { loading }

  const prsIn = (result) => (result?.repos || []).flatMap((r) => r.prs);
  const prKey = (pr) => `pr\n${pr.url}\n${pr.head}`;

  function paintBadge() {
    const failing = prsIn(prResults.get(currentOffice())).filter((pr) => pr.reasons.includes('mine') && pr.checks === 'fail').length;
    ext.view.setBadge(String(failing || ''));
  }

  function applyPrs(result) {
    if (!result?.cwd) return;
    const before = prResults.get(result.cwd);
    // Without an answer, what was there stays, with the error on top.
    if (result.error && before?.repos.length) result = { ...result, repos: before.repos };
    prResults.set(result.cwd, result);
    paintBadge();
    if (!before || !same(before, result)) ext.hub.refresh();
    if (onScreen(result.cwd)) paintAll();
  }

  // force: look on GitHub now; otherwise main.js answers from its last minute.
  function loadPrs(cwd, force = false) {
    if (!cwd || prLoading.has(cwd)) return prLoading.get(cwd);
    const job = ext
      .invoke('list', cwd, force)
      .catch(() => ({ cwd, at: Date.now(), error: 'failed', unread: [], repos: [] }))
      .then((result) => {
        prLoading.delete(cwd);
        applyPrs(result);
      });
    prLoading.set(cwd, job);
    return job;
  }

  ext.on('updated', applyPrs);

  async function loadPrFiles(pr) {
    const key = prKey(pr);
    const hit = prFiles.get(key);
    if (hit && !hit.error) return;
    prFiles.set(key, { loading: true });
    prFiles.set(key, await ext.invoke('prFiles', pr).catch(() => ({ error: 'failed' })));
    if (ext.view.isOpen()) paintAll();
  }

  // ---------- Local: the branch and the files compared with the remote ----------

  const localResults = new Map(); // `${cwd}\n${against}` -> last result
  const localLoading = new Map(); // same key -> promise
  const fetching = new Set(); // offices being fetched
  const fetchErrors = new Map(); // repo folder -> git's message
  let against = localStorage.getItem(KEYS.against) === 'default' ? 'default' : 'upstream';

  const localKey = (cwd, a) => `${cwd}\n${a}`;
  const localOf = (cwd, a = against) => localResults.get(localKey(cwd, a)) || null;

  function loadLocal(cwd, a = against) {
    const key = localKey(cwd, a);
    if (!cwd) return null;
    if (!localLoading.has(key)) localLoading.set(key, readLocal(cwd, a, key));
    return localLoading.get(key);
  }

  async function readLocal(cwd, a, key) {
    const result = await ext.invoke('changes', cwd, a).catch(() => ({ cwd, against: a, error: 'failed', repos: [] }));
    result.at = Date.now();
    localLoading.delete(key);
    const before = localResults.get(key);
    localResults.set(key, result);
    const changed = !before || !same(before, result);
    if (changed && a === 'upstream') ext.hub.refresh();
    if (!onScreen(cwd) || a !== against) return;
    if (changed) paintAll();
    else loadDiff(); // the open file may have changed with the same number of lines
  }

  // What is on screen, read again (the window came back, an agent did something).
  function refresh(force = false) {
    const cwd = currentOffice();
    if (!cwd || !ext.view.isOpen()) return;
    loadLocal(cwd);
    if (force || Date.now() - (prResults.get(cwd)?.at || 0) > PRS_STALE_MS) loadPrs(cwd, force);
  }
  const onFocus = () => refresh();
  window.addEventListener('focus', onFocus);
  let agentsTimer = null;
  ext.agents.onChange(() => {
    if (agentsTimer || !ext.view.isOpen()) return;
    agentsTimer = setTimeout(() => {
      agentsTimer = null;
      if (ext.view.isOpen()) loadLocal(currentOffice());
    }, AGENTS_WAIT_MS);
  });

  async function fetchRemote(cwd) {
    if (fetching.has(cwd)) return;
    fetching.add(cwd);
    if (onScreen(cwd)) paintBar();
    try {
      for (const [dir, res] of Object.entries(await ext.invoke('fetch', cwd))) {
        if (res.error) fetchErrors.set(dir, res.detail || '');
        else fetchErrors.delete(dir);
      }
    } catch {
      for (const repo of localOf(cwd)?.repos || []) fetchErrors.set(repo.dir, '');
    }
    await localLoading.get(localKey(cwd, against)); // one that started before the fetch
    await loadLocal(cwd);
    fetching.delete(cwd);
    if (onScreen(cwd)) paintAll();
  }

  const branchText = (repo) => repo.branch || t('git.detached', { commit: String(repo.head || '').slice(0, 7) });
  const localCount = (repo) => (repo.error ? 0 : repo.fileCount + repo.incomingCount);

  // What the branch is compared with, in a sentence.
  function compareText(repo) {
    if (!repo.remote) return t('git.noRemote');
    if (!repo.compare) return t('git.notFetched');
    const { name, kind } = repo.compare;
    if (repo.branch && !repo.options.upstream) return t('git.notPublished', { ref: name });
    return t(kind === 'upstream' ? 'git.vsUpstream' : 'git.vsDefault', { ref: name });
  }

  // ---------- What is on the list ----------

  // -> { groups: [{ name, url, items }], others: [the same], waiting }. An item is a PR or a repo on
  // this computer: { key, pr } or { key, local }.
  // Only the repos with PRs in the filter. The ones with no PR about you stay out, behind a line at the end of the list; when
  // GitHub cant say which are which, they all show.
  function model(cwd) {
    const prs = prResults.get(cwd);
    const local = localOf(cwd);
    const localItem = (repo) => ({ key: `local\n${repo.dir}`, local: repo });
    const left = new Map((local?.repos || []).map((repo) => [repo.dir, repo]));
    const groups = (prs?.repos || []).map((repo) => {
      const here = repo.dirs.map((dir) => left.get(dir)).filter(Boolean);
      for (const r of here) left.delete(r.dir);
      const shown = repo.prs.filter((pr) => pr.reasons.includes(filter));
      return { name: repo.repo, url: repo.url, count: shown.length, items: [...here.map(localItem), ...shown.map((pr) => ({ key: `pr\n${pr.url}`, pr }))] };
    }).filter((g) => g.count);
    const rest = [...left.values()].map((repo) => ({ name: repo.name, dir: repo.dir, items: [localItem(repo)] }));
    if (!prs) return { groups: [], others: [], waiting: true };
    const unknown = (g) => (prs.error && !prs.repos.length) || prs.unread.includes(g.dir);
    return { groups: [...groups, ...rest.filter(unknown)], others: rest.filter((g) => !unknown(g)), waiting: false };
  }

  // The files of an item -> [{ key, side, file }], or null while they are being read.
  function filesOf(item) {
    const list = (side, files) => files.map((file) => ({ key: `${item.key}\n${side}\n${file.path}`, side, file }));
    if (item.local) return item.local.error ? [] : [...list('local', item.local.files), ...list('incoming', item.local.incoming)];
    const entry = prFiles.get(prKey(item.pr));
    return entry?.files ? list('pr', entry.files) : entry?.error ? [] : null;
  }

  // ---------- The selection ----------

  const picked = new Map(); // office -> key of the open item
  const pickedFile = new Map(); // item key -> key of the open file
  const folded = new Set(); // open items with the files hidden by a second click
  let showOthers = false;
  let filter = 'mine'; // the screen always starts with the ones you opened
  const closed = new Set(readClosed()); // repos with the list folded, by name or folder

  function readClosed() {
    try {
      const list = JSON.parse(localStorage.getItem(KEYS.closed));
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  function setClosed(id, on) {
    if (on) closed.add(id);
    else closed.delete(id);
    localStorage.setItem(KEYS.closed, JSON.stringify([...closed]));
  }

  function setFilter(next) {
    filter = next;
    listScroll = 0;
    if (ui.list) ui.list.scrollTop = 0;
  }

  function selection(cwd) {
    const { groups, others } = model(cwd);
    const items = [...groups, ...(showOthers ? others : [])].flatMap((g) => g.items);
    const item = items.find((i) => i.key === picked.get(cwd)) || items.find((i) => i.pr) || items.find((i) => localCount(i.local)) || items[0] || null;
    if (!item) return { item: null, files: [], entry: null };
    const files = filesOf(item);
    return { item, files, entry: files?.find((f) => f.key === pickedFile.get(item.key)) || files?.[0] || null };
  }

  function pickItem(item) {
    const cwd = currentOffice();
    if (selection(cwd).item?.key === item.key) {
      if (!folded.delete(item.key)) folded.add(item.key);
    } else {
      picked.set(cwd, item.key);
      folded.delete(item.key);
    }
    paintAll();
  }

  function pickFile(item, entry) {
    picked.set(currentOffice(), item.key);
    pickedFile.set(item.key, entry.key);
    paintAll();
    ui.list.querySelector('.git-file.on')?.scrollIntoView({ block: 'nearest' });
  }

  // ---------- The screen ----------

  const ui = {}; // the parts on screen: root, bar, list, detail
  let listScroll = 0;

  function render(body) {
    ui.root = el('div', 'git-app');
    ui.bar = el('div', 'git-bar');
    ui.list = el('div', 'git-list');
    ui.detail = el('div', 'git-detail');
    const grip = el('div', 'git-grip');
    const panes = el('div', 'git-panes');
    const width = Number(localStorage.getItem(KEYS.width));
    const setWidth = (w) => panes.style.setProperty('--git-list', `${Math.min(LIST_MAX, Math.max(LIST_MIN, w))}px`);
    if (width) setWidth(width);
    grip.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      grip.setPointerCapture(e.pointerId);
      const left = panes.getBoundingClientRect().left;
      const move = (ev) => setWidth(ev.clientX - left);
      const done = () => {
        grip.removeEventListener('pointermove', move);
        localStorage.setItem(KEYS.width, String(Math.round(ui.list.getBoundingClientRect().width)));
        paintDetail();
      };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('lostpointercapture', done, { once: true });
    });
    ui.list.addEventListener('scroll', () => ui.list.isConnected && (listScroll = ui.list.scrollTop));
    ui.list.addEventListener('keydown', listKeys);
    panes.append(ui.list, grip, ui.detail);
    ui.root.append(ui.bar, panes);
    body.replaceChildren(ui.root);
    const scroll = listScroll;
    paintAll();
    ui.list.scrollTop = scroll;

    const cwd = currentOffice();
    if (Date.now() - (localOf(cwd)?.at || 0) > STALE_MS) loadLocal(cwd);
    if (Date.now() - (prResults.get(cwd)?.at || 0) > PRS_STALE_MS) loadPrs(cwd);
    paintBar();
  }

  // ↑ and ↓ walk through the rows; on a file they open it.
  function listKeys(e) {
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
    const rows = [...ui.list.querySelectorAll('button[data-key]')];
    const next = rows[rows.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : -1)];
    if (!next) return;
    e.preventDefault();
    next.focus();
    if (next.classList.contains('git-file')) next.click();
  }

  function paintAll() {
    if (!ui.root?.isConnected) return;
    paintBar();
    paintList();
    paintDetail();
  }

  function paintBar() {
    if (!ui.root?.isConnected) return;
    const cwd = currentOffice();
    ui.bar.replaceChildren();
    if (!cwd) return;
    const result = prResults.get(cwd);
    ui.bar.append(el('h2', 'git-office', officeName(cwd)));
    if (result?.at) ui.bar.append(el('span', 'hint', t('updated', { when: ext.ui.when(new Date(result.at).toISOString()) })));
    const right = el('div', 'git-bar-right');
    const busy = prLoading.has(cwd);
    const again = button('hub-action', `⟳ ${t(busy ? 'loading' : 'refresh')}`, () => {
      refresh(true);
      paintBar();
    }, t('git.refreshHint'));
    again.disabled = busy;
    right.append(again);
    if (localOf(cwd)?.repos.some((r) => r.remote)) {
      const going = fetching.has(cwd);
      const fetch = button('hub-action', `⇣ ${t(going ? 'git.fetching' : 'git.fetch')}`, () => fetchRemote(cwd), t('git.fetchHint'));
      fetch.disabled = going;
      right.append(fetch);
    }
    ui.bar.append(right);
  }

  function counts(added, removed) {
    const box = el('span', 'git-counts');
    if (added) box.append(el('span', 'git-add', `+${added}`));
    if (removed) box.append(el('span', 'git-del', `−${removed}`));
    return box;
  }

  const sum = (files, k) => files.reduce((n, f) => n + (f[k] || 0), 0);

  function tags(pr) {
    const out = [];
    if (pr.reasons.includes('review')) out.push(['ask', t('tag.asksYou')]);
    if (pr.reasons.includes('mine')) out.push(['', t('tag.yours')]);
    if (pr.reasons.includes('mentions')) out.push(['mention', t('tag.mentions')]);
    if (pr.draft) out.push(['', t('tag.draft')]);
    if (pr.review === 'approved') out.push(['ok', t('tag.approved')]);
    else if (pr.review === 'changes_requested') out.push(['bad', t('tag.changes')]);
    return out.map(([kind, text]) => el('span', `git-tag ${kind}`, text));
  }

  function checksDot(pr) {
    const dot = el('span', `git-dot ${pr.checks}`);
    dot.title = t(`checks.${pr.checks}`);
    return dot;
  }

  function paintList() {
    const cwd = currentOffice();
    const { list } = ui;
    const focused = list.contains(document.activeElement) ? document.activeElement.dataset.key : null;
    const scroll = list.scrollTop;
    list.replaceChildren();
    const note = (text, cls = 'hint') => list.append(el('p', `${cls} git-note`, text));
    if (!cwd) return note(t('empty.noOffice'));
    const prs = prResults.get(cwd);
    const local = localOf(cwd);
    const { groups, others, waiting } = model(cwd);
    if (prs?.error) note(errorText(prs.error), 'git-error');
    else if (prs?.unread.length) note(t('error.unread'), 'git-error');
    if (local?.error) note(t(`git.error.${local.error === 'noGit' ? 'noGit' : 'failed'}`), 'git-error');
    if (waiting) return note(t('loading'));
    if (prs.repos.length) list.prepend(filterBar(prs));
    const { item: open } = selection(cwd);
    for (const g of groups) list.append(groupBox(g, open));
    if (!groups.length && !prs.error && local) {
      if (!local.repos.length && !local.error && !prs.repos.length) note(t('git.noRepo', { office: officeName(cwd) }));
      else note(t(`empty.${prs.repos.length ? filter : 'prs'}`));
    }
    if (others.length) {
      const more = button('link git-others', t(showOthers ? 'others.hide' : 'others.show', { n: others.length }), () => {
        showOthers = !showOthers;
        paintAll();
      });
      more.setAttribute('aria-expanded', String(showOthers));
      list.append(more);
      if (showOthers) for (const g of others) list.append(groupBox(g, open));
    }
    list.scrollTop = scroll;
    if (focused) [...list.querySelectorAll('button[data-key]')].find((b) => b.dataset.key === focused)?.focus({ preventScroll: true });
  }

  // Mentions only show when there are some.
  function filterBar(prs) {
    const count = (reason) => prsIn(prs).filter((pr) => pr.reasons.includes(reason)).length;
    const options = ['mine', 'review', 'mentions'].filter((f) => f !== 'mentions' || f === filter || count(f)).map((f) => [f, `${t(`filter.${f}`)} ${count(f)}`]);
    const bar = segmented(options, filter, (next) => {
      setFilter(next);
      paintAll();
    });
    bar.classList.add('git-filter');
    return bar;
  }

  function groupBox(group, open) {
    const box = el('section', 'git-repo');
    const head = el('div', 'git-repo-head');
    const id = group.dir || group.name;
    const shut = closed.has(id);
    const fold = button('git-repo-fold', '', () => {
      setClosed(id, !shut);
      paintList();
    }, t(shut ? 'repo.expand' : 'repo.collapse'));
    fold.dataset.key = `repo\n${id}`;
    fold.setAttribute('aria-expanded', String(!shut));
    const name = el('span', 'git-repo-name', group.name);
    name.title = id;
    fold.append(el('span', 'git-chevron', '›'), name);
    if (group.count) fold.append(el('span', 'git-repo-count', String(group.count)));
    head.append(fold);
    if (group.url) head.append(button('link', '↗', () => ext.ui.openExternal(`${group.url}/pulls`), t('repo.open')));
    box.append(head);
    if (shut) return box;
    for (const item of group.items) {
      const on = item.key === open?.key;
      box.append(itemRow(item, on));
      if (on && !folded.has(item.key)) box.append(...fileRows(item));
    }
    return box;
  }

  function itemRow(item, on) {
    const row = button(`git-item${on ? ' on' : ''}`, '', () => pickItem(item));
    row.dataset.key = item.key;
    row.setAttribute('aria-expanded', String(on && !folded.has(item.key)));
    const main = el('span', 'git-item-main');
    const meta = el('span', 'git-item-meta');
    if (item.pr) {
      const { pr } = item;
      main.append(el('span', 'git-item-title', pr.title));
      meta.append(...tags(pr), el('span', '', [`#${pr.number}`, pr.author && `@${pr.author}`, pr.updatedAt && ext.ui.when(pr.updatedAt)].filter(Boolean).join(' · ')));
      main.append(meta);
      row.title = pr.title;
      row.append(checksDot(pr), main);
      return row;
    }
    const repo = item.local;
    const icon = el('span', 'git-item-icon');
    icon.innerHTML = BRANCH_ICON;
    if (repo.error) main.append(el('span', 'git-error', t('git.error.failed')));
    else {
      main.append(el('span', 'git-branch', branchText(repo)));
      row.title = repo.branch ? t('git.branch', { branch: repo.branch }) : t('git.detachedHint');
      if (repo.ahead) meta.append(Object.assign(el('span', 'git-sync', `↑${repo.ahead}`), { title: t('git.ahead', { n: repo.ahead }) }));
      if (repo.behind) meta.append(Object.assign(el('span', 'git-sync', `↓${repo.behind}`), { title: t('git.behind', { n: repo.behind }) }));
      meta.append(el('span', '', repo.fileCount ? t('git.files', { n: repo.fileCount }) : t(repo.incomingCount ? 'git.incomingOnly' : repo.compare ? 'git.same' : 'git.clean')));
      meta.append(counts(sum(repo.files, 'added'), sum(repo.files, 'removed')));
      main.append(meta);
    }
    row.append(icon, main);
    return row;
  }

  function fileRows(item) {
    const files = filesOf(item);
    if (!files) return [el('p', 'hint git-note', t('git.reading'))];
    const out = [];
    const { entry: open } = selection(currentOffice());
    const both = item.local && item.local.fileCount && item.local.incomingCount;
    let side = null;
    for (const entry of files) {
      if (entry.side !== side) {
        side = entry.side;
        if (both || side === 'incoming') out.push(el('div', 'git-side', t(side === 'incoming' ? 'git.incoming' : 'git.local')));
      }
      const { file } = entry;
      const row = button(`git-file${entry.key === open?.key ? ' on' : ''}`, '', () => pickFile(item, entry));
      row.dataset.key = entry.key;
      const cut = file.path.replace(/\/$/, '').lastIndexOf('/') + 1;
      const name = el('span', 'git-path');
      name.append(el('span', 'git-name', file.path.slice(cut)), el('span', 'git-dir', file.path.slice(0, cut).replace(/\/$/, '')));
      row.title = [file.from ? `${file.from} → ${file.path}` : file.path, file.uncommitted ? t('git.uncommitted') : ''].filter(Boolean).join(' · ');
      row.append(letter(file), name);
      if (file.uncommitted) row.append(el('span', 'git-dirty', '●'));
      row.append(counts(file.added, file.removed));
      out.push(row);
    }
    const hidden = item.local && !item.local.error ? localCount(item.local) - files.length : 0;
    if (hidden) out.push(el('p', 'hint git-note', t('git.moreFiles', { n: hidden })));
    return out;
  }

  function letter(file) {
    const node = el('span', `git-letter ${file.status}`, LETTER[file.status]);
    node.title = t(`git.status.${file.status}`);
    return node;
  }

  // ---------- The right side: the picked item and the diff ----------

  let diff = { key: null, data: null, full: false, turn: 0 }; // the open file
  let mode = ['split', 'unified'].includes(localStorage.getItem(KEYS.mode)) ? localStorage.getItem(KEYS.mode) : null;
  const modeNow = () => mode || (ui.detail.clientWidth >= SPLIT_MIN ? 'split' : 'unified');

  function segmented(options, value, onPick) {
    const box = el('div', 'git-seg');
    for (const [key, label] of options) {
      const b = button(`git-seg-btn${key === value ? ' on' : ''}`, label, () => key !== value && onPick(key));
      b.setAttribute('aria-pressed', String(key === value));
      box.append(b);
    }
    return box;
  }

  function paintDetail() {
    const { detail } = ui;
    const cwd = currentOffice();
    const { item, files, entry } = selection(cwd);
    const scroll = diff.key === entry?.key && ui.diff ? [ui.diff.scrollTop, ui.diff.scrollLeft] : null;
    detail.replaceChildren();
    ui.diff = null;
    if (!item) return;
    if (item.pr && !prFiles.has(prKey(item.pr))) loadPrFiles(item.pr);
    detail.append(item.pr ? prHead(item.pr) : localHead(item.local));
    if (!entry) {
      diff = { key: null, data: null, full: false, turn: diff.turn + 1 };
      const error = item.pr && prFiles.get(prKey(item.pr))?.error;
      if (error) {
        const p = el('p', 'git-error git-note', `${errorText(error)} `);
        p.append(button('link', t('retry'), () => {
          loadPrFiles(item.pr);
          paintAll();
        }));
        detail.append(p);
      } else if (!files) detail.append(el('p', 'hint git-empty', t('git.reading')));
      else if (!item.local?.error) detail.append(el('p', 'hint git-empty', t(item.pr ? 'git.prNoFiles' : item.local.compare ? 'git.same' : 'git.clean')));
      return;
    }
    const { file } = entry;
    const at = files.indexOf(entry);
    const head = el('div', 'git-file-head');
    const name = el('span', 'git-file-path', file.from ? `${file.from} → ${file.path}` : file.path);
    name.title = name.textContent;
    head.append(letter(file), name, counts(file.added, file.removed));
    if (file.uncommitted) head.append(el('span', 'git-tag', t('git.uncommitted')));
    const nav = el('div', 'git-nav');
    const step = (n, label, title) => {
      const b = button('git-nav-btn', label, () => pickFile(item, files[at + n]), title);
      b.disabled = !files[at + n];
      return b;
    };
    nav.append(step(-1, '‹', t('file.previous')), el('span', 'hint', `${at + 1}/${files.length}`), step(1, '›', t('file.next')));
    head.append(
      nav,
      segmented(
        [
          ['split', t('mode.split')],
          ['unified', t('mode.unified')],
        ],
        modeNow(),
        (next) => {
          mode = next;
          localStorage.setItem(KEYS.mode, next);
          paintDetail();
        },
      ),
    );
    ui.diff = el('div', 'git-diff');
    detail.append(head, ui.diff);
    if (diff.key !== entry.key) diff = { key: entry.key, data: null, full: false, turn: diff.turn + 1 };
    paintDiff();
    if (scroll) [ui.diff.scrollTop, ui.diff.scrollLeft] = scroll;
    loadDiff();
  }

  // Reads the open file again and paints it only when it changed.
  async function loadDiff() {
    const { item, entry } = selection(currentOffice());
    if (!entry || diff.key !== entry.key || !ui.diff) return;
    const { file, side } = entry;
    const now = diff;
    const turn = ++now.turn;
    const asked = item.pr
      ? ext.invoke('prDiff', item.pr, file.path)
      : ext.invoke('diff', currentOffice(), item.local.dir, { side, base: item.local.base, target: item.local.target, path: file.path, from: file.from, status: file.status });
    const data = await asked.catch(() => ({ error: 'failed' }));
    if (diff !== now || now.turn !== turn || JSON.stringify(now.data) === JSON.stringify(data)) return;
    now.data = data;
    if (ui.diff?.isConnected) paintDiff();
  }

  function prHead(pr) {
    const box = el('div', 'git-head');
    const top = el('div', 'git-head-top');
    top.append(checksDot(pr), el('h3', 'git-head-title', pr.title), button('hub-action', `${t('pr.open')} ↗`, () => ext.ui.openExternal(pr.url)));
    const meta = el('div', 'git-head-meta');
    meta.append(el('span', '', `#${pr.number}`));
    if (pr.author) meta.append(el('span', '', `@${pr.author}`));
    meta.append(el('span', 'git-branch', pr.branch), el('span', '', '→'), el('span', 'git-branch', pr.base), el('span', '', t(`checks.${pr.checks}`)), ...tags(pr));
    box.append(top, meta);
    return box;
  }

  function localHead(repo) {
    const box = el('div', 'git-head');
    const top = el('div', 'git-head-top');
    top.append(el('h3', 'git-head-title', t('local.title', { repo: repo.name })));
    top.title = repo.dir;
    box.append(top);
    if (repo.error) {
      box.append(el('p', 'git-error', [t('git.error.failed'), repo.detail].filter(Boolean).join(' ')));
      return box;
    }
    // Only when there are both to pick from.
    const { upstream, default: main } = repo.options;
    if (upstream && main && upstream !== main) {
      const pick = segmented(
        [
          ['upstream', t('git.against.upstream')],
          ['default', t('git.against.default')],
        ],
        against,
        (a) => {
          against = a;
          localStorage.setItem(KEYS.against, a);
          loadLocal(currentOffice());
          paintAll();
        },
      );
      pick.title = t('git.against');
      top.append(pick);
    }
    const meta = el('div', 'git-head-meta');
    meta.append(el('span', 'git-branch', branchText(repo)), el('span', '', compareText(repo)));
    if (repo.compare && repo.fetchedAt) meta.append(el('span', '', `· ${t('git.fetched', { when: ext.ui.when(repo.fetchedAt) })}`));
    box.append(meta);
    if (fetchErrors.has(repo.dir)) box.append(el('p', 'git-error', [t('git.error.fetch'), fetchErrors.get(repo.dir)].filter(Boolean).join(' ')));
    return box;
  }

  function lineText(line) {
    const node = el('span', 'git-text');
    const { text, mark } = line;
    if (text.length > LINE_MAX) node.textContent = `${text.slice(0, LINE_MAX)}…`;
    else if (mark && mark[1] > mark[0]) node.append(text.slice(0, mark[0]), el('mark', '', text.slice(mark[0], mark[1])), text.slice(mark[1]));
    else node.textContent = text;
    return node;
  }

  const KIND = { '+': ' add', '-': ' del', '\\': ' note' };

  function unifiedRows(lines) {
    return lines.map((line) => {
      const row = el('div', `git-line${KIND[line.type] || ''}`);
      row.append(el('span', 'git-no', line.old ?? ''), el('span', 'git-no', line.new ?? ''), el('span', 'git-sign', line.type === '\\' ? '' : line.type), lineText(line));
      return row;
    });
  }

  // Before on the left, after on the right: a block of removed lines sits beside the added ones.
  function splitRows(lines) {
    const rows = [];
    let del = [];
    let add = [];
    const flush = () => {
      for (let i = 0; i < Math.max(del.length, add.length); i++) rows.push([del[i], add[i]]);
      del = [];
      add = [];
    };
    for (const line of lines) {
      if (line.type === '-') {
        if (add.length) flush();
        del.push(line);
      } else if (line.type === '+') add.push(line);
      else if (line.type !== '\\') {
        flush();
        rows.push([line, line]);
      }
    }
    flush();
    return rows.map((pair) => {
      const row = el('div', 'git-pair');
      pair.forEach((line, i) => {
        const half = el('div', `git-half${line ? KIND[line.type] || '' : ' none'}`);
        if (line) half.append(el('span', 'git-no', (i ? line.new : line.old) ?? ''), lineText(line));
        row.append(half);
      });
      return row;
    });
  }

  function paintDiff() {
    const node = ui.diff;
    const { data, full } = diff;
    node.replaceChildren();
    const note = (text) => node.append(el('p', 'hint git-empty', text));
    if (!data) return note(t('git.reading'));
    if (data.error) return note(t(`git.diff.${['tooBig', 'gone'].includes(data.error) ? data.error : 'failed'}`));
    if (data.binary) return note(t('git.diff.binary'));
    if (!data.hunks.length) return note(t('git.diff.noText'));
    const code = el('div', `git-code ${modeNow()}`);
    const rows = modeNow() === 'split' ? splitRows : unifiedRows;
    const total = data.hunks.reduce((n, h) => n + h.lines.length, 0);
    let left = full ? Infinity : LINES_SHOWN;
    for (const hunk of data.hunks) {
      if (left <= 0) break;
      code.append(el('div', 'git-hunk', hunk.header), ...rows(hunk.lines.slice(0, left)));
      left -= hunk.lines.length;
    }
    node.append(code);
    if (full || total <= LINES_SHOWN) return;
    const open = diff;
    node.append(
      button('link git-all', t('git.diff.all', { n: total }), () => {
        open.full = true;
        paintDiff();
      }),
    );
  }

  ext.view.set({
    title: () => t('title'),
    render,
    leave: () => setFilter('mine'),
  });

  ext.offices.onChange?.(() => {
    paintBadge();
    setFilter('mine');
    showOthers = false;
    if (ext.view.isOpen()) ext.view.rerender();
  });

  // key: the PR or the repo on this computer to open, with the filter that has it.
  function openScreen(cwd, key) {
    if (cwd !== currentOffice()) ext.offices.set?.(cwd);
    setFilter('mine');
    if (key) {
      picked.set(cwd, key);
      folded.delete(key);
      const repo = (prResults.get(cwd)?.repos || []).find((r) => r.prs.some((pr) => key === `pr\n${pr.url}`) || r.dirs.some((dir) => key === `local\n${dir}`));
      if (repo) {
        const pr = repo.prs.find((p) => key === `pr\n${p.url}`);
        const reasons = pr ? pr.reasons : repo.prs.flatMap((p) => p.reasons);
        setFilter(['mine', 'review', 'mentions'].find((f) => reasons.includes(f)));
        setClosed(repo.repo, false);
      }
    }
    if (ext.view.isOpen()) ext.view.rerender();
    else ext.view.open();
  }

  ext.palette.add(() => {
    const cwd = currentOffice();
    if (!cwd) return [];
    return [
      { icon: '🔀', label: t('palette.open', { office: officeName(cwd) }), run: () => openScreen(cwd) },
      ...prsIn(prResults.get(cwd)).map((pr) => ({ icon: '🔀', label: `#${pr.number} ${pr.title}`, hint: pr.repo, run: () => openScreen(cwd, `pr\n${pr.url}`) })),
    ];
  });

  // ---------- Office panel ----------

  const hubPrs = (cwd) => {
    const result = prResults.get(cwd);
    if (!result || Date.now() - result.at > PRS_STALE_MS) loadPrs(cwd);
    return result;
  };

  ext.hub.tile((cwd) => {
    const prs = prsIn(hubPrs(cwd));
    if (!prs.length) return null;
    const asking = prs.filter((pr) => pr.reasons.includes('review')).length;
    return { icon: '🔀', value: prs.length, label: t('hub.tile'), sub: asking ? t('hub.asking', { n: asking }) : '', open: () => openScreen(cwd) };
  });

  const hubMore = (ul, cwd, n) => {
    if (n <= 0) return;
    const more = el('li', 'hint', t('hub.more', { n }));
    more.addEventListener('click', () => openScreen(cwd));
    ul.append(more);
  };

  ext.hub.section((cwd) => {
    const result = hubPrs(cwd);
    const prs = prsIn(result);
    if (!prs.length) return null;
    const box = ext.ui.section(`🔀 ${t('hub.title')}`, button('link', t('hub.seeAll'), () => openScreen(cwd)));
    const several = result.repos.length > 1;
    const ul = el('ul', 'hub-cards');
    for (const pr of prs.slice(0, HUB_LIMIT)) {
      const li = el('li');
      const why = t(pr.reasons.includes('review') ? 'tag.asksYou' : pr.reasons.includes('mine') ? 'tag.yours' : 'tag.mentions');
      li.append(checksDot(pr), el('span', 'git-num', `#${pr.number}`), el('span', 'hub-card-title', pr.title), el('span', 'hub-card-col', [several ? pr.repo.split('/')[1] : '', why].filter(Boolean).join(' · ')));
      li.title = `${pr.title}\n${pr.repo} · ${pr.branch}`;
      li.addEventListener('click', () => openScreen(cwd, `pr\n${pr.url}`));
      ul.append(li);
    }
    hubMore(ul, cwd, prs.length - HUB_LIMIT);
    box.append(ul);
    return box;
  });

  ext.hub.section((cwd) => {
    const mine = new Set((prResults.get(cwd)?.repos || []).flatMap((r) => r.dirs));
    if (!mine.size) return null;
    const result = localOf(cwd, 'upstream');
    if (!result || Date.now() - result.at > STALE_MS) loadLocal(cwd, 'upstream');
    const repos = (result?.repos || []).filter((r) => mine.has(r.dir));
    if (!repos.length) return null;
    const box = ext.ui.section(`🌿 ${t('hub.branches')}`);
    const ul = el('ul', 'hub-cards');
    for (const repo of repos.slice(0, HUB_LIMIT)) {
      const li = el('li');
      const side = repo.error
        ? t('git.error.failed')
        : [repo.ahead && `↑${repo.ahead}`, repo.behind && `↓${repo.behind}`, repo.uncommitted && t('git.uncommittedCount', { n: repo.uncommitted })].filter(Boolean).join(' · ');
      li.append(el('span', 'hub-card-title', repo.name), repo.error ? '' : el('span', 'git-branch', branchText(repo)), el('span', 'hub-card-col', side));
      li.title = repo.dir;
      li.addEventListener('click', () => openScreen(cwd, `local\n${repo.dir}`));
      ul.append(li);
    }
    hubMore(ul, cwd, repos.length - HUB_LIMIT);
    box.append(ul);
    return box;
  });

  return () => {
    clearTimeout(agentsTimer);
    window.removeEventListener('focus', onFocus);
  };
});
