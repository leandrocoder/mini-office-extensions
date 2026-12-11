// Readme extension, window part: its own screen (icon on the left bar) that reads the README of
// the office picked on the top bar. When the office folder holds several git repos, the side bar
// shows them as a file tree (folders, repos and the Markdown files of each), and the screen shows
// the file picked there.
//
// Reading is navigable: links to other files of the office open here (Markdown rendered, other
// text as code, folders by their README), #anchors scroll to the heading, web links open in the
// browser, and Back/Forward walk the history.
//
// Markdown comes from marked + DOMPurify, in vendor/markdown.min.js. It loads when the screen
// opens and goes away when it closes, with the tree and the page: nothing stays while closed.
// The scripts of every extension share the page's global scope: keep this one's names inside.
(() => {
const SCRIPT_SRC = document.currentScript?.src || '';

MiniOffice.extension((ext) => {
  const { el, button } = ext.ui;
  const t = ext.t;

  // ---------- Markdown library (loaded on demand) ----------

  let libLoad = null;
  function loadLib() {
    libLoad ||= new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = new URL('vendor/markdown.min.js', SCRIPT_SRC).href;
      script.dataset.readmeExt = '';
      script.onload = () => (window.MiniOfficeMarkdown ? resolve(window.MiniOfficeMarkdown) : reject(new Error('empty')));
      script.onerror = () => {
        libLoad = null;
        script.remove();
        reject(new Error('markdown library did not load'));
      };
      document.head.append(script);
    }).then((lib) => {
      const marked = new lib.Marked({ gfm: true, breaks: false });
      return { marked, purify: lib.DOMPurify(window) };
    });
    return libLoad;
  }
  function unloadLib() {
    libLoad = null;
    document.querySelector('script[data-readme-ext]')?.remove();
    window.MiniOfficeMarkdown = undefined; // declared with var: delete cannot remove it
  }

  // ---------- State (only while the screen is open) ----------

  let body = null; // the screen body
  let cwd = null; // office shown
  let tree = null; // { root, repos: [{ path, name, git, readme, docs }] } from main.js
  let scanning = false;
  let file = null; // what the screen shows: { rel, text | dir | image | binary | error, mtime }
  let back = []; // history: { rel, hash, scroll }
  let ahead = [];
  let open = new Set(); // folders open in the side tree ('d:<path>')
  let shown = 0; // bumps on every navigation, so a late answer doesnt draw over a newer one

  const globalOffice = typeof ext.offices.current === 'function';
  function pickOffice() {
    const list = ext.offices.list();
    const has = (c) => list.some((o) => o.cwd === c);
    if (globalOffice) {
      const c = ext.offices.current();
      return has(c) ? c : null;
    }
    const active = ext.agents.active()?.cwd;
    return has(cwd) ? cwd : has(active) ? active : list[0]?.cwd || null;
  }
  const officeName = (c) => ext.offices.get(c)?.name || c?.split(/[\\/]/).pop() || '';

  // ---------- Paths ----------

  const dirOf = (rel) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');
  function join(base, rel) {
    const out = base ? base.split('/') : [];
    for (const part of rel.split('/')) {
      if (!part || part === '.') continue;
      if (part === '..') {
        if (!out.length) return null; // leaves the office
        out.pop();
      } else out.push(part);
    }
    return out.join('/');
  }
  // The repo a file belongs to (the deepest one that contains it).
  function repoOf(rel) {
    let best = null;
    for (const r of tree?.repos || []) {
      if (r.path === '' || rel === r.path || rel.startsWith(`${r.path}/`)) {
        if (!best || r.path.length > best.path.length) best = r;
      }
    }
    return best;
  }
  // A link or image path of the open file to a path in the office. "/x" is the repo's root, as on GitHub.
  function resolveRef(href) {
    let raw = href;
    try {
      raw = decodeURIComponent(href);
    } catch {}
    const [pathPart, ...rest] = raw.split('#');
    const hash = rest.join('#');
    const clean = pathPart.split('?')[0];
    if (!clean) return { rel: file?.rel || '', hash };
    const base = clean.startsWith('/') ? repoOf(file?.rel || '')?.path || '' : dirOf(file?.rel || '');
    const rel = join(base, clean);
    return rel == null ? null : { rel, hash };
  }
  const isWeb = (href) => /^(https?:|mailto:)/i.test(href);
  const isOtherScheme = (href) => /^[a-z][a-z0-9+.-]*:/i.test(href) && !/^[a-z]:[\\/]/i.test(href);

  // ---------- Screen ----------

  const root = el('div');
  root.id = 'readme';
  root.innerHTML = `
    <div class="rd-head">
      <button type="button" class="rd-nav rd-back">‹</button>
      <button type="button" class="rd-nav rd-fwd">›</button>
      <div class="rd-crumbs"></div>
      <span class="spacer"></span>
      <button type="button" class="rd-tool rd-reload">↻</button>
      <button type="button" class="rd-tool rd-reveal"></button>
    </div>
    <div class="rd-scroll"><article class="rd-page"></article></div>`;
  const q = (s) => root.querySelector(s);
  const scroller = q('.rd-scroll');
  const page = q('.rd-page');

  q('.rd-back').onclick = () => goHistory(-1);
  q('.rd-fwd').onclick = () => goHistory(1);
  q('.rd-reload').onclick = () => refresh();
  q('.rd-reveal').onclick = () => file && ext.invoke('reveal', cwd, file.rel);
  // The mouse's back/forward buttons.
  root.addEventListener('mouseup', (e) => {
    if (e.button === 3) goHistory(-1);
    else if (e.button === 4) goHistory(1);
  });

  function label() {
    q('.rd-back').title = t('back');
    q('.rd-fwd').title = t('forward');
    q('.rd-reload').title = t('reload');
    q('.rd-reveal').textContent = t('reveal');
  }

  function drawHead() {
    q('.rd-back').disabled = !back.length;
    q('.rd-fwd').disabled = !ahead.length;
    q('.rd-reveal').hidden = !file || !!file.error;
    const crumbs = q('.rd-crumbs');
    crumbs.textContent = '';
    const parts = file?.rel ? file.rel.split('/') : [];
    const office = button('rd-crumb', officeName(cwd), () => navigate(''));
    crumbs.append(office);
    parts.forEach((part, i) => {
      crumbs.append(el('span', 'rd-sep', '/'));
      const rel = parts.slice(0, i + 1).join('/');
      if (i === parts.length - 1) crumbs.append(el('span', 'rd-crumb rd-here', part));
      else crumbs.append(button('rd-crumb', part, () => navigate(rel)));
    });
  }

  function message(text, extra) {
    page.className = 'rd-page rd-message';
    page.textContent = '';
    page.append(el('p', 'hint', text));
    if (extra) page.append(extra);
  }

  // ---------- Showing a file ----------

  // Opens rel (a file or folder of the office). push: keep the current one in the history.
  async function navigate(rel, { hash = '', push = true, scroll = 0 } = {}) {
    if (!cwd) return;
    if (push && file && (file.rel !== rel || hash)) {
      back.push({ rel: file.rel, scroll: scroller.scrollTop });
      ahead = [];
    }
    const id = ++shown;
    const got = await ext.invoke('read', cwd, rel).catch(() => ({ error: 'notFound' }));
    if (id !== shown || !body) return;
    if (got.dir) {
      if (got.readme) return navigate(got.readme, { hash, push: false, scroll });
      file = { rel: got.rel, error: 'noReadme' };
    } else file = { rel, ...got };
    if (file.rel) ext.invoke('setLast', cwd, file.rel);
    expandTo(file.rel);
    await draw({ hash, scroll });
    ext.side.rerender();
  }

  function goHistory(step) {
    const from = step < 0 ? back : ahead;
    const to = step < 0 ? ahead : back;
    const next = from.pop();
    if (!next) return;
    if (file) to.push({ rel: file.rel, scroll: scroller.scrollTop });
    navigate(next.rel, { push: false, scroll: next.scroll });
  }

  async function draw({ hash = '', scroll = 0 } = {}) {
    drawHead();
    const id = shown;
    const f = file;
    if (!f) return message(tree?.repos.length ? t('pick') : t('empty'));
    if (f.error) {
      return message(t(f.error === 'tooBig' ? 'tooBig' : f.error === 'noReadme' ? 'noReadme' : 'notFound', { file: f.rel || officeName(cwd) }));
    }
    if (f.binary) {
      return message(t('binary'), button('', t('openDefault'), () => ext.invoke('openPath', cwd, f.rel)));
    }
    if (f.image) {
      const src = await ext.invoke('image', cwd, f.rel);
      if (id !== shown) return;
      if (!src) return message(t('tooBig'));
      page.className = 'rd-page rd-picture';
      page.textContent = '';
      const img = el('img');
      img.src = src;
      img.alt = f.rel;
      page.append(img);
      return;
    }
    if (/\.(md|markdown|mdx)$/i.test(f.rel) || /(^|\/)readme$/i.test(f.rel)) {
      const lib = await loadLib().catch(() => null);
      if (id !== shown || !body) return;
      if (!lib) return message(t('libFailed'));
      page.className = 'rd-page rd-md';
      page.innerHTML = lib.purify.sanitize(lib.marked.parse(f.text.replace(/^---\n[\s\S]*?\n---\n/, '')), {
        FORBID_TAGS: ['style', 'form', 'button', 'textarea', 'select', 'iframe', 'object', 'embed'],
        FORBID_ATTR: ['style'],
        SANITIZE_NAMED_PROPS: true, // ids and names of the README become user-content-<id>, as on GitHub
      });
      fixPage(id);
    } else {
      page.className = 'rd-page rd-code';
      page.textContent = '';
      const pre = el('pre');
      pre.append(el('code', '', f.text));
      page.append(pre);
    }
    if (hash) jump(hash);
    else scroller.scrollTop = scroll;
  }

  // GitHub's heading anchors: lower case, no punctuation, spaces to -, repeats get -1, -2...
  function slug(text, seen) {
    const base = text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
    const n = seen.get(base) || 0;
    seen.set(base, n + 1);
    return n ? `${base}-${n}` : base;
  }

  // Anchors for the headings, the README's own images (as data: URLs), and the links.
  function fixPage(id) {
    const seen = new Map();
    for (const h of page.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
      if (!h.id) h.id = `user-content-${slug(h.textContent, seen)}`;
    }
    for (const img of page.querySelectorAll('img')) {
      const src = img.getAttribute('src') || '';
      img.removeAttribute('src');
      img.loading = 'lazy';
      if (/^data:image\//i.test(src)) img.src = src;
      else if (isWeb(src) || isOtherScheme(src) || src.startsWith('//')) {
        // The window only loads pictures of the app: a web picture shows its text (badges...).
        const alt = img.getAttribute('alt') || '';
        const chip = el('span', 'rd-web-img', alt || '🖼');
        chip.title = `${t('webImage')}\n${src}`;
        img.replaceWith(chip);
      } else {
        const ref = resolveRef(src);
        if (!ref) continue;
        ext.invoke('image', cwd, ref.rel).then((url) => {
          if (id !== shown || !url) return;
          img.src = url;
        });
      }
    }
    // Inputs only as the read-only checkboxes of task lists.
    for (const input of page.querySelectorAll('input')) {
      if (input.type === 'checkbox') input.disabled = true;
      else input.remove();
    }
    for (const a of page.querySelectorAll('a[href]')) {
      a.title ||= a.getAttribute('href');
    }
  }

  function jump(hash) {
    let name = hash;
    try {
      name = decodeURIComponent(hash);
    } catch {}
    const target =
      page.querySelector(`[id="user-content-${CSS.escape(name)}"]`) ||
      page.querySelector(`[id="user-content-${CSS.escape(name.toLowerCase())}"]`) ||
      page.querySelector(`[name="user-content-${CSS.escape(name)}"]`);
    if (target) target.scrollIntoView({ block: 'start' });
  }

  page.addEventListener('click', (e) => {
    const a = e.target.closest('a[href]');
    if (!a || !page.contains(a)) return;
    e.preventDefault();
    const href = a.getAttribute('href');
    if (href.startsWith('#')) return jump(href.slice(1));
    if (isWeb(href)) return ext.ui.openExternal(href);
    if (isOtherScheme(href) || href.startsWith('//')) return;
    const ref = resolveRef(href);
    if (!ref) return ext.ui.toast?.({ text: t('outside'), tone: 'info' });
    if (ref.rel === file?.rel) return ref.hash && jump(ref.hash);
    navigate(ref.rel, { hash: ref.hash });
  });

  // ---------- Office and tree ----------

  async function loadOffice() {
    const id = ++shown;
    cwd = pickOffice();
    tree = null;
    file = null;
    back = [];
    ahead = [];
    open = new Set();
    if (!cwd) {
      drawHead();
      ext.side.rerender();
      return message(t('noOffice'));
    }
    scanning = true;
    ext.side.rerender();
    drawHead();
    message(t('scanning'));
    const [got, last] = await Promise.all([
      ext.invoke('scan', cwd).catch(() => null),
      ext.invoke('last', cwd).catch(() => null),
    ]);
    if (id !== shown || !body) return;
    scanning = false;
    tree = got || { repos: [] };
    // Several repos start with their folders open, one level, so they are all in sight.
    for (const r of tree.repos) expandTo(r.path, false);
    const start = last || firstReadme();
    if (start != null) await navigate(start, { push: false });
    else {
      draw();
      ext.side.rerender();
    }
  }

  function firstReadme() {
    const r = tree.repos.find((x) => x.readme) || tree.repos.find((x) => x.docs.length);
    if (!r) return null;
    const doc = r.readme || r.docs[0];
    return r.path ? `${r.path}/${doc}` : doc;
  }

  // Opens the folders of the tree down to rel (withSelf: rel too, when it is a folder).
  function expandTo(rel, withSelf = false) {
    const parts = rel ? rel.split('/') : [];
    const upto = withSelf ? parts.length : parts.length - 1;
    for (let i = 1; i <= upto; i++) open.add(`d:${parts.slice(0, i).join('/')}`);
  }

  async function refresh() {
    if (!cwd) return loadOffice();
    const keep = file?.rel;
    const scroll = scroller.scrollTop;
    const id = ++shown;
    const got = await ext.invoke('scan', cwd).catch(() => null);
    if (id !== shown || !body) return;
    tree = got || { repos: [] };
    if (keep != null) await navigate(keep, { push: false, scroll });
    else ext.side.rerender();
  }

  // A file changed on disk while you were away from the window: show the new text.
  async function onFocus() {
    if (!body || !file?.text || !cwd) return;
    const id = shown;
    const got = await ext.invoke('read', cwd, file.rel).catch(() => null);
    if (id !== shown || !body || !got?.text || got.mtime === file.mtime) return;
    const scroll = scroller.scrollTop;
    file = { rel: file.rel, ...got };
    draw({ scroll });
  }

  // The side tree: one node per folder on the way to a repo, the repos (📦), and inside each repo
  // its Markdown files in their folders. A single repo at the office folder shows its files at the
  // top. Clicking a folder or repo opens its README and folds it open or shut.
  function buildTree() {
    const rootNode = { kids: new Map(), files: [] };
    const node = (parts) => {
      let n = rootNode;
      for (let i = 0; i < parts.length; i++) {
        const key = parts.slice(0, i + 1).join('/');
        if (!n.kids.has(parts[i])) n.kids.set(parts[i], { name: parts[i], path: key, kids: new Map(), files: [] });
        n = n.kids.get(parts[i]);
      }
      return n;
    };
    for (const r of tree?.repos || []) {
      const rn = r.path ? node(r.path.split('/')) : rootNode;
      rn.repo = r;
      for (const doc of r.docs) {
        const full = r.path ? `${r.path}/${doc}` : doc;
        const parts = full.split('/');
        node(parts.slice(0, -1)).files.push({ name: parts.at(-1), path: full });
      }
    }
    return rootNode;
  }

  function renderSide(sideBody) {
    sideBody.classList.add('rd-side');
    if (!cwd) return sideBody.append(el('p', 'hint rd-side-hint', t('noOffice')));
    const head = el('div', 'rd-side-office', officeName(cwd));
    head.title = ext.ui.tildify?.(cwd) || cwd;
    sideBody.append(head);
    if (scanning) return sideBody.append(el('p', 'hint rd-side-hint', t('scanning')));
    if (!tree?.repos.length) return sideBody.append(el('p', 'hint rd-side-hint', t('empty')));
    const repos = tree.repos.filter((r) => r.git).length;
    if (repos > 1) sideBody.append(el('p', 'hint rd-side-hint', t('repos', { n: repos })));
    const list = el('div', 'rd-tree');
    drawNode(list, buildTree(), 0);
    sideBody.append(list);
    list.querySelector('.side-item.on')?.scrollIntoView({ block: 'nearest' });
  }

  function drawNode(list, n, depth) {
    const dirs = [...n.kids.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    for (const d of dirs) {
      const key = `d:${d.path}`;
      const isOpen = open.has(key);
      const repo = d.repo;
      const hasKids = d.kids.size || d.files.length;
      const row = button(`side-item rd-row${repo ? ' rd-repo' : ''}`, '', () => {
        if (repo?.readme) {
          const target = `${repo.path}/${repo.readme}`;
          if (file?.rel !== target) {
            open.add(key);
            return navigate(target);
          }
        }
        if (isOpen) open.delete(key);
        else open.add(key);
        ext.side.rerender();
      });
      row.style.paddingLeft = `${8 + depth * 14}px`;
      row.title = d.path;
      row.append(
        el('span', 'rd-twisty', hasKids ? (isOpen ? '▾' : '▸') : ''),
        el('span', 'rd-icon', repo ? (repo.git ? '📦' : '📁') : '📁'),
        el('span', 'side-item-label', d.name),
      );
      if (repo && !repo.git) row.title = d.path;
      if (repo?.git && repo.docs.length) row.append(el('span', 'side-item-count', String(repo.docs.length)));
      // The twisty folds without opening the README.
      row.querySelector('.rd-twisty').addEventListener('click', (e) => {
        e.stopPropagation();
        if (isOpen) open.delete(key);
        else open.add(key);
        ext.side.rerender();
      });
      list.append(row);
      if (isOpen) drawNode(list, d, depth + 1);
    }
    for (const f of n.files) {
      const row = button(`side-item rd-row rd-file${file?.rel === f.path ? ' on' : ''}`, '', () => navigate(f.path));
      row.style.paddingLeft = `${8 + depth * 14}px`;
      row.title = f.path;
      const readme = /^readme(\.|$)/i.test(f.name);
      row.append(el('span', 'rd-twisty', ''), el('span', 'rd-icon', readme ? '📘' : '📄'), el('span', 'side-item-label', f.name));
      list.append(row);
    }
  }

  // ---------- Registration ----------

  // Everything the screen made goes when it closes: the page, the tree, the history and the
  // Markdown library. Nothing of it runs or stays in memory while it is closed.
  function teardown() {
    shown++;
    body = null;
    cwd = null;
    tree = null;
    file = null;
    back = [];
    ahead = [];
    open = new Set();
    scanning = false;
    page.textContent = '';
    window.removeEventListener('focus', onFocus);
    unloadLib();
  }

  ext.view.set({
    title: () => t('title'),
    render(b) {
      const first = !body;
      body = b;
      label();
      b.append(root);
      if (first) {
        window.addEventListener('focus', onFocus);
        loadOffice();
      } else drawHead();
    },
    keep: () => !!body,
    leave: teardown,
  });
  ext.side.set({ render: renderSide });

  if (globalOffice) {
    ext.offices.onChange(() => {
      if (body && ext.view.isOpen()) loadOffice();
    });
  }

  // The app reopens the screen at launch before it knows the offices: try again when they come.
  ext.agents.onChange(() => {
    if (body && !cwd && ext.view.isOpen() && pickOffice()) loadOffice();
  });

  ext.palette.add(() => {
    const c = pickOffice();
    if (!c) return [];
    return [{ icon: '📘', label: t('palette', { office: officeName(c) }), run: () => ext.view.open() }];
  });

  return teardown;
});
})();
