// Pull requests extension, window part: a screen with the open PRs of the repos of the office
// picked on the top bar, with filters for mine (the default), asking my review and all. Each filter
// is a search on GitHub, so "mine" only brings yours. A tile and a box with your PRs on the office
// panel, a palette command and a badge with how many of your PRs fail CI in the current office.
MiniOffice.extension((ext) => {
  const { el, button } = ext.ui;
  const t = ext.t;
  const HUB_LIMIT = 6;
  const FILTER_KEY = 'mo-ext-prs-filter';
  const HUB_FILTER = 'mine';

  const results = new Map(); // `${cwd}\n${filter}` -> last result from main.js
  const loading = new Set(); // keys being looked up
  let filter = ['review', 'all'].includes(localStorage.getItem(FILTER_KEY)) ? localStorage.getItem(FILTER_KEY) : 'mine';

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
    if (ext.view.isOpen()) ext.view.rerender();
  }

  // force: look on GitHub now; otherwise main.js answers from its last minute.
  let painting = false; // inside render

  function load(cwd, f, force = false) {
    if (!cwd) return;
    const key = keyOf(cwd, f);
    if (loading.has(key)) return;
    loading.add(key);
    // Repaint to show "looking…", but never from inside render (that would paint the screen twice).
    if (!painting && ext.view.isOpen()) ext.view.rerender();
    ext
      .invoke('list', cwd, f, force)
      .then(apply)
      .catch(() => apply({ cwd, filter: f, at: Date.now(), login: '', error: 'failed', repos: [] }));
  }

  ext.on('updated', apply);

  function openScreen(cwd) {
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
    const key = keyOf(cwd, filter);
    const result = resultOf(cwd, filter);
    if (!result && !loading.has(key)) load(cwd, filter);
    const busy = loading.has(key);

    const bar = el('div', 'prs-bar');
    bar.append(
      el('h2', 'prs-office', officeName(cwd)),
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
    wrap.append(bar);

    if (!result) {
      wrap.append(el('p', 'hint', t('loading')));
      return body.append(wrap);
    }
    if (result.error) {
      wrap.append(el('p', 'prs-error', errorText(result.error)));
      return body.append(wrap);
    }
    if (!result.repos.length) {
      wrap.append(el('p', 'hint', t('empty.noRepoOffice', { office: officeName(cwd) })));
      return body.append(wrap);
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
    body.append(wrap);
  }

  ext.view.set({
    title: () => t('title'),
    render,
  });

  if (hasCurrent && typeof ext.offices.onChange === 'function') {
    ext.offices.onChange((cwd) => {
      paintBadge();
      load(cwd, HUB_FILTER);
      if (ext.view.isOpen()) ext.view.rerender();
    });
  }

  ext.palette.add(() => {
    const cwd = currentOffice();
    if (!cwd) return [];
    return [{ icon: '🔀', label: t('palette.open', { office: officeName(cwd) }), run: () => openScreen(cwd) }];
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
    return { icon: '🔀', value: result ? prs.length : '…', label: t('hub.tile'), sub: failing ? t('hub.failing', { n: failing }) : '', open: () => openScreen(cwd) };
  });

  ext.hub.section((cwd) => {
    const result = hubResult(cwd);
    if (result && (result.error || !result.repos.length)) return null;
    const box = ext.ui.section(`🔀 ${t('hub.title')}`, button('link', t('hub.seeAll'), () => openScreen(cwd)));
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
      more.addEventListener('click', () => openScreen(cwd));
      ul.append(more);
    }
    box.append(ul);
    return box;
  });

  load(currentOffice(), HUB_FILTER);
});
