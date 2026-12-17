// Pull requests extension, window part: a screen with the open PRs of the offices' repos (the
// office picked on the top bar, or all of them), filters for all / mine / asking my review, a tile
// and a box on the office panel, a palette command and a badge with the PRs that ask your review.
MiniOffice.extension((ext) => {
  const { el, button } = ext.ui;
  const t = ext.t;
  const HUB_LIMIT = 6;
  const SCOPE_KEY = 'mo-ext-prs-scope';
  const FILTER_KEY = 'mo-ext-prs-filter';

  let data = null; // last result from main.js (null = still looking)
  let loading = false;
  let scope = localStorage.getItem(SCOPE_KEY) === 'all' ? 'all' : 'office';
  let filter = ['mine', 'review'].includes(localStorage.getItem(FILTER_KEY)) ? localStorage.getItem(FILTER_KEY) : 'all';

  const hasCurrent = typeof ext.offices.current === 'function';
  const currentOffice = () => (hasCurrent && ext.offices.current()) || ext.agents.active()?.cwd || null;
  const officeName = (cwd) => ext.offices.get(cwd)?.name || ext.ui.tildify(cwd);
  const login = () => data?.login || '';
  const isMine = (pr) => !!login() && pr.author === login();
  const asksMe = (pr) => !!login() && pr.reviewers.includes(login());

  const reposOf = (cwd) => (data?.repos || []).filter((r) => !cwd || r.offices.includes(cwd));
  const prsOf = (cwd) => reposOf(cwd).flatMap((r) => r.prs.map((pr) => ({ ...pr, repo: r.repo })));

  function apply(result) {
    data = result;
    loading = false;
    ext.view.setBadge(String(prsOf(null).filter(asksMe).length || ''));
    ext.hub.refresh();
    if (ext.view.isOpen()) ext.view.rerender();
  }

  function load(force) {
    loading = true;
    if (ext.view.isOpen()) ext.view.rerender();
    ext
      .invoke(force ? 'forget' : 'list')
      .then(apply)
      .catch((err) => apply({ at: Date.now(), login: '', error: 'failed', detail: String(err?.message || err), repos: [] }));
  }

  ext.on('updated', apply);

  function openScreen(cwd) {
    if (cwd) {
      scope = 'office';
      if (hasCurrent && typeof ext.offices.set === 'function') ext.offices.set(cwd);
    }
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
    const cwd = currentOffice();
    const office = scope === 'office' && cwd ? cwd : null;
    const wrap = el('div', 'prs');

    const bar = el('div', 'prs-bar');
    bar.append(
      segmented(
        [
          ['office', cwd ? officeName(cwd) : t('scope.office')],
          ['all', t('scope.all')],
        ],
        office ? 'office' : 'all',
        (key) => {
          scope = key;
          localStorage.setItem(SCOPE_KEY, key);
          ext.view.rerender();
        },
      ),
      segmented(
        [
          ['all', t('filter.all')],
          ['mine', t('filter.mine')],
          ['review', t('filter.review')],
        ],
        filter,
        (key) => {
          filter = key;
          localStorage.setItem(FILTER_KEY, key);
          ext.view.rerender();
        },
      ),
    );
    const right = el('div', 'prs-bar-right');
    if (data?.at) right.append(el('span', 'hint', t('updated', { when: ext.ui.when(new Date(data.at).toISOString()) })));
    const refresh = button('hub-action', loading ? `⟳ ${t('loading')}` : `⟳ ${t('refresh')}`, () => load(true));
    refresh.disabled = loading;
    right.append(refresh);
    bar.append(right);
    wrap.append(bar);

    if (!data) {
      wrap.append(el('p', 'hint', t('loading')));
      return body.append(wrap);
    }
    if (data.error) {
      wrap.append(el('p', 'prs-error', errorText(data.error)));
      return body.append(wrap);
    }

    const repos = reposOf(office);
    if (!repos.length) {
      wrap.append(el('p', 'hint', office ? t('empty.noRepoOffice', { office: officeName(office) }) : t('empty.noRepo')));
      return body.append(wrap);
    }

    const keep = (pr) => (filter === 'mine' ? isMine(pr) : filter === 'review' ? asksMe(pr) : true);
    let shown = 0;
    for (const repo of repos) {
      const prs = repo.prs.filter(keep);
      const link = repo.url ? button('link', t('repo.open'), () => ext.ui.openExternal(`${repo.url}/pulls`)) : null;
      const box = ext.ui.section(`${repo.repo} · ${repo.prs.length}`, link);
      box.classList.add('prs-repo');
      if (!office || repo.offices.length > 1) box.append(el('p', 'prs-offices', repo.offices.map(officeName).join(' · ')));
      if (repo.error) box.append(el('p', 'prs-error', errorText(repo.error)));
      else if (!prs.length) box.append(el('p', 'hint', t(filter === 'all' ? 'empty.repo' : 'empty.filter')));
      else {
        const ul = el('ul', 'prs-list');
        ul.append(...prs.map(prRow));
        box.append(ul);
      }
      shown += prs.length;
      wrap.append(box);
    }
    if (!shown && repos.length > 1) wrap.prepend(el('p', 'hint prs-none', t(filter === 'all' ? 'empty.all' : 'empty.filter')));
    body.append(wrap);
  }

  ext.view.set({
    title: () => t('title'),
    render,
  });

  if (hasCurrent && typeof ext.offices.onChange === 'function') {
    ext.offices.onChange(() => {
      if (ext.view.isOpen()) ext.view.rerender();
    });
  }

  ext.palette.add(() => [{ icon: '🔀', label: t('palette.open'), hint: data && !data.error ? String(prsOf(null).length) : '', run: () => openScreen(null) }]);

  // ---------- Office panel ----------

  ext.hub.tile((cwd) => {
    if (data && (data.error || !reposOf(cwd).length)) return null;
    const prs = prsOf(cwd);
    const failing = prs.filter((pr) => pr.checks === 'fail').length;
    const ask = prs.filter(asksMe).length;
    const sub = failing ? t('hub.failing', { n: failing }) : ask ? t('hub.asksYou', { n: ask }) : '';
    return { icon: '🔀', value: data ? prs.length : '…', label: t('hub.tile'), sub, open: () => openScreen(cwd) };
  });

  ext.hub.section((cwd) => {
    if (data && (data.error || !reposOf(cwd).length)) return null;
    const box = ext.ui.section(`🔀 ${t('hub.title')}`, button('link', t('hub.seeAll'), () => openScreen(cwd)));
    if (!data) {
      box.append(el('p', 'hint', t('loading')));
      return box;
    }
    const several = reposOf(cwd).length > 1;
    // Asking your review first, then yours, then by last update.
    const rank = (pr) => (asksMe(pr) ? 0 : isMine(pr) ? 1 : 2);
    const prs = prsOf(cwd).sort((a, b) => rank(a) - rank(b) || (b.updatedAt > a.updatedAt ? 1 : -1));
    if (!prs.length) {
      box.append(el('p', 'hint', t('empty.repo')));
      return box;
    }
    const ul = el('ul', 'hub-cards');
    for (const pr of prs.slice(0, HUB_LIMIT)) {
      const li = el('li', `prs-hub-row checks-${pr.checks}`);
      const dot = el('span', 'prs-dot');
      dot.title = checksTitle(pr);
      const side = [several ? pr.repo.split('/')[1] : '', asksMe(pr) ? t('tag.asksYou') : isMine(pr) ? t('tag.yours') : pr.author ? `@${pr.author}` : ''];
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

  load(false);
});
