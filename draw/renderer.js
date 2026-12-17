// Draw extension, window part: the list of the office's drawings on the left and the open one in
// the center, in the Excalidraw editor (vendor/excalidraw, loaded when the screen first opens).
//
// - Everything saves by itself, a moment after each change (and on the way out of the drawing).
// - Each drawing in the list has a picture of it, made here after a save.
// - The same drawing can be open in two windows: a save in one shows up in the other.
// - The data is in main.js; the shapes library and the light/dark choice are for all drawings.
MiniOffice.extension((ext) => {
  const { el, button } = ext.ui;
  const t = ext.t;
  const SCRIPT_SRC = document.currentScript?.src || '';
  const CLIENT = crypto.randomUUID(); // this window, so it skips the news of its own saves
  const SAVE_MS = 700;
  const THUMB_MS = 1500;
  const THUMB_SIZE = 320;
  const PREFS = ['bindingPreference', 'isMidpointSnappingEnabled', 'boxSelectionMode', 'showHints', 'objectsSnapModeEnabled'];
  const LANGS = { en: 'en', 'pt-BR': 'pt-BR', es: 'es-ES' };

  let drawings = {}; // cwd -> [{ id, name, createdAt, updatedAt, thumb }], the last changed first
  let last = {}; // cwd -> id of the drawing that was open
  let theme = 'dark';
  let prefs = {}; // the choices of the editor's Preferences menu (PREFS)
  let listHidden = false;
  let library = [];
  let query = '';

  let X = null; // the editor's module
  let body = null; // the screen body while it is open
  let office = null; // office on the screen
  let reactRoot = null;
  let openSeq = 0; // the last drawing asked for wins
  let empty = false; // the office has no drawings and the screen says so

  // The open drawing: { id, data, api, savedKey (what is on disk), saveTimer, thumbTimer, gone (deleted) }
  let open = null;

  const list = (cwd = office) => drawings[cwd] || [];
  const find = (id) => Object.values(drawings).flat().find((d) => d.id === id) || null;
  const nameOf = (d) => d.name || t('untitled');
  const isShown = () => !!body && ext.view.isOpen();
  const toast = (options) => (typeof ext.ui.toast === 'function' ? ext.ui.toast(options) : null);

  // ---------- Screen ----------

  const root = el('div');
  root.id = 'draw';
  root.innerHTML = `
    <aside class="dr-side">
      <div class="dr-side-head">
        <button type="button" class="dr-new"></button>
        <button type="button" class="dr-icon-btn dr-import">
          <svg viewBox="0 0 24 24"><path d="M12 15.5V4.5M7.5 9 12 4.5 16.5 9M5 19.5h14"/></svg>
        </button>
      </div>
      <input type="search" class="dr-search" spellcheck="false" />
      <ul class="dr-list"></ul>
      <p class="dr-none hint" hidden></p>
    </aside>
    <section class="dr-main">
      <div class="dr-head">
        <button type="button" class="dr-icon-btn dr-toggle">
          <svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M9.5 5v14"/></svg>
        </button>
        <input type="text" class="dr-name" maxlength="120" spellcheck="false" />
        <span class="dr-status" role="status"></span>
      </div>
      <div class="dr-stage"><div class="dr-editor"></div><div class="dr-message"></div></div>
    </section>
    <input type="file" class="dr-file" accept=".excalidraw,application/json" multiple hidden />`;
  const q = (sel) => root.querySelector(sel);
  const nameInput = q('.dr-name');
  const stage = q('.dr-stage');

  function label() {
    q('.dr-new').textContent = `+ ${t('new')}`;
    const name = (sel, text) => {
      q(sel).title = text;
      q(sel).setAttribute('aria-label', text);
    };
    name('.dr-import', t('import'));
    name('.dr-toggle', t('toggleList'));
    name('.dr-name', t('rename'));
    q('.dr-search').placeholder = t('search');
    q('.dr-search').setAttribute('aria-label', t('search'));
  }

  function message(...nodes) {
    q('.dr-message').replaceChildren(...nodes);
    q('.dr-message').hidden = !nodes.length;
  }

  function status(text, failed = false) {
    const node = q('.dr-status');
    node.textContent = text;
    node.classList.toggle('failed', failed);
  }

  function renderHead() {
    const d = open && find(open.id);
    nameInput.disabled = !d;
    if (document.activeElement !== nameInput) nameInput.value = d ? nameOf(d) : '';
  }

  function row(d) {
    const li = el('li', 'dr-row');
    li.dataset.id = d.id;
    li.tabIndex = 0;
    li.setAttribute('aria-current', String(d.id === open?.id));
    const picture = el('div', 'dr-thumb');
    if (d.thumb) {
      const img = el('img');
      img.alt = '';
      img.draggable = false;
      img.src = d.thumb;
      picture.append(img);
    }
    const text = el('div', 'dr-row-text');
    text.append(el('div', 'dr-row-name', nameOf(d)), el('div', 'dr-row-when', ext.ui.when(d.updatedAt)));
    const tools = el('div', 'dr-row-tools');
    const tool = (icon, title, run) => {
      const b = button('dr-icon-btn', '', (ev) => {
        ev?.stopPropagation();
        run();
      }, title);
      b.innerHTML = `<svg viewBox="0 0 24 24">${icon}</svg>`;
      b.setAttribute('aria-label', `${title}: ${nameOf(d)}`);
      b.addEventListener('click', (ev) => ev.stopPropagation());
      return b;
    };
    tools.append(
      tool('<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 5.5v-.5a1 1 0 0 0-1-1H5.5a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1H6"/>', t('duplicate'), () => duplicate(d.id)),
      tool('<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.8 12.5h9.400L17.5 7"/>', t('delete'), () => remove(d.id)),
    );
    li.title = nameOf(d);
    li.append(picture, text, tools);
    li.addEventListener('click', () => openDrawing(d.id));
    li.addEventListener('dblclick', () => nameInput.select());
    li.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && ev.target === li) openDrawing(d.id);
    });
    return li;
  }

  function renderList() {
    if (!isShown()) return;
    root.classList.toggle('list-hidden', listHidden);
    const wanted = query.trim().toLowerCase();
    const shown = list().filter((d) => nameOf(d).toLowerCase().includes(wanted));
    q('.dr-list').replaceChildren(...shown.map(row));
    const none = q('.dr-none');
    none.hidden = shown.length > 0;
    none.textContent = wanted ? t('noMatch') : t('none');
    renderHead();
  }

  function showEmpty() {
    empty = true;
    const start = button('dr-new', `+ ${t('new')}`, () => create());
    message(el('p', 'hint', t('empty')), start);
    status('');
    renderList();
  }

  // ---------- The editor ----------

  // With the ?v= of this script, which changes when the extension loads again. The window keeps the
  // modules it imported by address: after an update it would use the old editor with the new styles.
  const vendorFile = (file) => {
    const url = new URL(`vendor/excalidraw/${file}`, SCRIPT_SRC);
    url.search = new URL(SCRIPT_SRC).search;
    return url.href;
  };

  let loading = null;
  function loadEditor() {
    if (X) return Promise.resolve();
    loading ||= (async () => {
      // Excalidraw gets its fonts from here, and not from the internet.
      window.EXCALIDRAW_ASSET_PATH = new URL('vendor/excalidraw/', SCRIPT_SRC).href;
      const css = el('link');
      css.rel = 'stylesheet';
      css.href = vendorFile('editor.css');
      const styled = new Promise((resolve, reject) => {
        css.onload = resolve;
        css.onerror = () => reject(new Error('editor.css did not load'));
      });
      document.head.append(css);
      ext.onDispose(() => css.remove());
      const [module] = await Promise.all([import(vendorFile('editor.js')), styled]);
      X = module;
    })().catch((err) => {
      loading = null; // opening the screen again tries again
      throw err;
    });
    return loading;
  }

  // What makes a save worth it: the shapes and the canvas options that go in the file. Scrolling,
  // zooming and selecting change none of it.
  const sceneKey = (elements, appState) => {
    const alive = elements.filter((e) => !e.isDeleted);
    return [X.hashElementsVersion(alive), alive.length, appState.viewBackgroundColor, appState.gridModeEnabled, appState.gridSize, appState.gridStep].join(':');
  };
  const keyNow = (o) => sceneKey(o.api.getSceneElements(), o.api.getAppState());
  const isDirty = (o) => !!o.api && o.savedKey !== null && keyNow(o) !== o.savedKey;

  function onChange(o, elements, appState) {
    if (o !== open || !o.api || appState.isLoading) return;
    if (appState.theme !== theme) {
      theme = appState.theme;
      root.classList.toggle('dr-light', theme === 'light');
      ext.invoke('setTheme', theme);
    }
    if (PREFS.some((name) => appState[name] !== undefined && appState[name] !== prefs[name])) {
      prefs = Object.fromEntries(PREFS.filter((name) => appState[name] !== undefined).map((name) => [name, appState[name]]));
      ext.invoke('setPrefs', prefs);
    }
    const key = sceneKey(elements, appState);
    if (o.savedKey === null) o.savedKey = key; // just loaded
    if (key === o.savedKey) return;
    status(t('saving'));
    clearTimeout(o.saveTimer);
    o.saveTimer = setTimeout(() => save(o), SAVE_MS);
  }

  // The scene is taken before the first await, so it can be called right before the editor goes away.
  async function save(o) {
    clearTimeout(o.saveTimer);
    if (!isDirty(o) || o.gone) return;
    const key = keyNow(o);
    const before = o.savedKey;
    const text = X.serializeAsJSON(o.api.getSceneElements(), o.api.getAppState(), o.api.getFiles(), 'local');
    o.savedKey = key;
    clearTimeout(o.thumbTimer);
    o.thumbTimer = setTimeout(() => saveThumb(o), THUMB_MS);
    try {
      if (!(await ext.invoke('save', o.id, text, CLIENT))) throw new Error('the drawing is gone');
      if (o === open && !isDirty(o)) status(t('saved'));
    } catch (err) {
      if (o.gone) return;
      console.error('[draw] save', err);
      o.savedKey = before; // the next change, or leaving the drawing, tries again
      if (o === open) status(t('saveFailed'), true);
      toast({ text: t('saveFailed'), detail: find(o.id)?.name, tone: 'error' });
    }
  }

  // The picture is the light one; style.css turns it dark the way Excalidraw does.
  async function saveThumb(o) {
    clearTimeout(o.thumbTimer);
    o.thumbTimer = null;
    if (o.gone) return;
    const elements = o.api.getSceneElements();
    try {
      let thumb = '';
      if (elements.length) {
        const canvas = await X.exportScene({
          type: 'canvas',
          data: { elements, appState: { viewBackgroundColor: o.api.getAppState().viewBackgroundColor }, files: o.api.getFiles() },
          config: { theme: 'light', maxWidthOrHeight: THUMB_SIZE, padding: 16 },
        });
        thumb = canvas.toDataURL('image/webp', 0.8);
      }
      await ext.invoke('thumb', o.id, thumb);
    } catch (err) {
      console.error('[draw] thumb', err);
    }
  }

  // Leaves the open drawing: what is not saved yet is saved now.
  async function closeDrawing() {
    const o = open;
    open = null;
    if (!o) return;
    const saving = o.api && !o.gone ? save(o) : null;
    const picture = o.thumbTimer ? saveThumb(o) : null;
    reactRoot?.render(null);
    await saving;
    await picture;
  }

  function draw(o) {
    const h = X.createElement;
    const { DefaultItems: D, Separator } = X.MainMenu;
    if (!reactRoot) reactRoot = X.createRoot(q('.dr-editor'));
    reactRoot.render(
      h(
        X.Excalidraw,
        {
          key: o.id,
          langCode: LANGS[ext.locale()] || 'en',
          name: nameOf(find(o.id) || {}),
          autoFocus: true,
          initialData: { ...o.data, appState: { ...o.data.appState, ...prefs, theme }, libraryItems: library, scrollToContent: true },
          onExcalidrawAPI: (api) => {
            if (api) o.api = api; // null when it closes, and the last save still reads from it
          },
          onChange: (elements, appState) => onChange(o, elements, appState),
          onLibraryChange,
          // Opening a file would replace the drawing: the Import button makes a new one instead.
          UIOptions: { canvasActions: { loadScene: false, saveToActiveFile: false, toggleTheme: true, export: { saveFileToDisk: true } } },
        },
        h(X.MainMenu, null, h(D.Export), h(D.SaveAsImage), h(D.SearchMenu), h(D.Help), h(D.ClearCanvas), h(Separator), h(D.Preferences), h(D.ToggleTheme, { allowSystemTheme: false }), h(D.ChangeCanvasBackground)),
      ),
    );
  }

  async function openDrawing(id) {
    if (open?.id === id) return;
    const seq = ++openSeq;
    const cwd = office;
    empty = false;
    await closeDrawing();
    let data = null;
    try {
      await loadEditor();
    } catch (err) {
      console.error('[draw]', err);
      if (seq === openSeq) message(el('p', 'hint', t('editorFailed')));
      return;
    }
    try {
      data = JSON.parse(await ext.invoke('read', id));
    } catch (err) {
      console.error('[draw] read', err);
    }
    if (seq !== openSeq || !isShown()) return;
    if (!data) {
      // Not opened as an empty drawing: the first save would erase what is on disk.
      message(el('p', 'hint', t('readFailed')));
      return renderList();
    }
    open = { id, data, api: null, savedKey: null, saveTimer: null, thumbTimer: null, gone: false };
    last[cwd] = id;
    ext.invoke('setLast', cwd, id);
    message();
    status('');
    draw(open);
    renderList();
    q('.dr-row[aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
  }

  // The open drawing is gone: the last changed one takes its place.
  async function openNext() {
    const next = list()[0];
    if (next) return openDrawing(next.id);
    openSeq++;
    await closeDrawing();
    if (isShown() && !list().length) showEmpty();
  }

  // ---------- Library ----------

  const libraryKey = (items) => JSON.stringify(items.map((i) => [i.id, i.status, i.name, i.elements?.length]));

  function onLibraryChange(items) {
    if (libraryKey(items) === libraryKey(library)) return;
    library = items;
    ext.invoke('setLibrary', items, CLIENT);
  }

  ext.on('library', ({ items, client }) => {
    if (client === CLIENT) return;
    library = items;
    open?.api?.updateLibrary({ libraryItems: items, merge: false });
  });

  // ---------- Actions ----------

  function newName() {
    const used = new Set(list().map((d) => d.name));
    let n = list().length + 1;
    while (used.has(t('defaultName', { n }))) n++;
    return t('defaultName', { n });
  }

  // main.js answers with the drawing and also sends the new list, in any order.
  function added(d) {
    if (!d) return;
    if (!find(d.id)) (drawings[d.cwd] ||= []).unshift(d);
    renderList();
  }

  async function create(name = '', text = '') {
    if (!office) return;
    if (query) {
      query = '';
      q('.dr-search').value = '';
    }
    const d = await ext.invoke('create', office, name || newName(), text);
    added(d);
    if (d) await openDrawing(d.id);
  }

  async function duplicate(id) {
    if (open?.id === id) await save(open);
    const d = await ext.invoke('duplicate', id, t('copyName', { name: nameOf(find(id)) }));
    added(d);
    if (d) await openDrawing(d.id);
  }

  async function remove(id) {
    const d = find(id);
    if (!d) return;
    const canUndo = typeof ext.ui.toast === 'function';
    if (!canUndo && !(await ext.ui.confirm(t('deleteConfirm', { name: nameOf(d) })))) return;
    const wasOpen = open?.id === id;
    if (wasOpen) await closeDrawing();
    await ext.invoke('remove', id);
    drawings[d.cwd] = list(d.cwd).filter((x) => x.id !== id);
    if (wasOpen && isShown() && d.cwd === office && !open) await openNext();
    renderList();
    toast({
      text: t('deleted', { name: nameOf(d) }),
      duration: 10000,
      actions: [{ label: t('undo'), run: () => restore(id) }],
    });
  }

  async function restore(id) {
    const d = await ext.invoke('restore', id);
    added(d);
    if (d && isShown() && d.cwd === office) openDrawing(d.id);
  }

  // .excalidraw files: each one becomes a new drawing.
  async function importFiles(files) {
    for (const file of files) {
      try {
        const data = JSON.parse(await file.text());
        if (data?.type !== 'excalidraw' || !Array.isArray(data.elements)) throw new Error('not an Excalidraw file');
        await create(file.name.replace(/\.(excalidraw|json)$/i, ''), JSON.stringify(data));
        if (open?.api) clearTimeout(open.thumbTimer);
        if (open) open.thumbTimer = setTimeout(saveThumb, THUMB_MS, open);
      } catch (err) {
        console.error('[draw] import', err);
        toast({ text: t('importFailed', { name: file.name }), tone: 'error' });
      }
    }
  }

  async function commitName() {
    const d = open && find(open.id);
    const name = nameInput.value.trim();
    if (d && name && name !== d.name) {
      d.name = name;
      await ext.invoke('rename', d.id, name);
      if (open?.id === d.id) draw(open); // the name of the exported files
    }
    renderList();
  }

  q('.dr-new').addEventListener('click', () => create());
  q('.dr-import').addEventListener('click', () => q('.dr-file').click());
  q('.dr-file').addEventListener('change', async (ev) => {
    const files = [...ev.target.files];
    ev.target.value = '';
    await importFiles(files);
  });
  q('.dr-search').addEventListener('input', (ev) => {
    query = ev.target.value;
    renderList();
  });
  q('.dr-toggle').addEventListener('click', () => {
    listHidden = !listHidden;
    ext.invoke('setListHidden', listHidden);
    renderList();
    open?.api?.refresh(); // the canvas moved
  });
  nameInput.addEventListener('blur', commitName);
  nameInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') nameInput.blur();
  });

  // A .excalidraw file dropped on the canvas would replace the open drawing: it becomes a new one.
  root.addEventListener(
    'drop',
    (ev) => {
      const files = [...(ev.dataTransfer?.files || [])].filter((f) => /\.excalidraw$/i.test(f.name));
      if (!files.length) return;
      ev.preventDefault();
      ev.stopPropagation();
      importFiles(files);
    },
    true,
  );

  // ---------- Keys ----------

  // Excalidraw's menus and dialogs are added to the page's body, outside of the screen.
  const inEditor = (node) => !!node?.closest?.('.excalidraw, .excalidraw-modal-container');

  // The app closes the screen on Esc, before the editor sees the key, and Excalidraw uses Esc all the time
  // (end a line, unselect, close a dialog). The app leaves Esc alone inside its search and palette, so the
  // place of the key looks like one only while the key goes through.
  function onEscape(ev) {
    if (ev.key !== 'Escape' || !isShown() || !inEditor(ev.target)) return;
    const place = ev.target.closest('.excalidraw-modal-container') || stage;
    place.classList.add('palette');
    setTimeout(() => place.classList.remove('palette'));
  }
  window.addEventListener('keydown', onEscape, true);
  ext.onDispose(() => window.removeEventListener('keydown', onEscape, true));

  // Shortcuts the editor used (⌘K for a link, ⌘[ and ⌘] for the order...) are not the app's too.
  stage.addEventListener('keydown', (ev) => {
    if ((ev.metaKey || ev.ctrlKey) && ev.defaultPrevented) ev.stopPropagation();
  });

  // ---------- News from main.js ----------

  function keepOffices(cwds) {
    ext.offices.keep(cwds, { label: t('office.leftover'), open: (cwd) => show(cwd) });
  }

  ext.on('changed', ({ cwd, drawings: next, offices }) => {
    drawings[cwd] = next;
    keepOffices(offices);
    if (!isShown() || cwd !== office) return;
    if (open && !find(open.id)) {
      // Deleted in another window.
      open.gone = true;
      openNext();
    } else if (empty && next.length) openNext(); // the first one, made in another window
    renderList();
  });

  // Another window saved the drawing that is open here.
  ext.on('saved', async ({ id, client }) => {
    const o = open;
    if (client === CLIENT || o?.id !== id || !o.api) return;
    let data = null;
    try {
      data = JSON.parse(await ext.invoke('read', id));
    } catch {}
    if (!data || o !== open) return;
    const remote = X.restoreElements(data.elements, null);
    const dirty = isDirty(o);
    const files = Object.values(data.files || {});
    if (files.length) o.api.addFiles(files);
    o.api.updateScene({
      // With changes of its own not saved yet, the two versions are put together.
      elements: dirty ? X.reconcileElements(o.api.getSceneElementsIncludingDeleted(), remote, o.api.getAppState()) : remote,
      ...(dirty ? {} : { appState: { viewBackgroundColor: data.appState?.viewBackgroundColor || '#ffffff' } }),
      captureUpdate: X.CaptureUpdateAction.NEVER,
    });
    if (!dirty) o.savedKey = keyNow(o);
  });

  // ---------- Registration ----------

  const currentOffice = () => {
    const cwd = ext.offices.current();
    return ext.offices.list().some((o) => o.cwd === cwd) ? cwd : null;
  };

  function show(cwd, id = null) {
    if (id) last[cwd] = id;
    if (cwd !== ext.offices.current()) ext.offices.set(cwd);
    if (!ext.view.isOpen()) ext.view.open();
    else if (id && cwd === office) openDrawing(id);
    else ext.view.rerender();
  }

  // The editor starts dark or light like the app (older apps have no themes: dark) and changes with
  // it. Its own menu can pick the other one, until the app's theme changes again.
  const appTheme = () => (ext.theme?.get().dark === false ? 'light' : 'dark');
  ext.theme?.onChange(() => {
    if (theme === appTheme()) return;
    theme = appTheme();
    root.classList.toggle('dr-light', theme === 'light');
    ext.invoke('setTheme', null);
    open?.api?.updateScene({ appState: { theme } });
  });

  let loaded = null;
  async function load() {
    const state = await ext.invoke('state');
    ({ drawings, last, theme, prefs, listHidden, library } = state);
    theme ||= appTheme();
    root.classList.toggle('dr-light', theme === 'light');
    keepOffices(Object.keys(drawings));
  }

  async function render(container) {
    body = container;
    const cwd = currentOffice();
    if (!cwd) return container.replaceChildren(el('p', 'hint', t('noOffice')));
    label();
    if (root.parentNode !== container) container.replaceChildren(root);
    await loaded;
    if (!isShown() || body !== container) return;
    if (cwd !== office) {
      openSeq++;
      closeDrawing();
      office = cwd;
      query = '';
      q('.dr-search').value = '';
    }
    renderList();
    empty = false;
    if (open) return X && draw(open);
    const pick = list().find((d) => d.id === last[cwd]) || list()[0];
    if (!pick) return showEmpty();
    message(el('p', 'hint', t('loading')));
    openDrawing(pick.id);
  }

  ext.view.set({
    title: () => t('title'),
    render,
    // The editor's Esc does not get here; with the focus elsewhere it must not close the drawing by accident.
    escape: () => !!open,
    leave() {
      openSeq++;
      closeDrawing();
      body = null;
    },
  });
  ext.offices.onChange(() => isShown() && ext.view.rerender());

  ext.palette.add(() => {
    const cwd = currentOffice();
    if (!cwd) return [];
    return [
      {
        icon: '✏️',
        label: t('palette.new'),
        run: async () => {
          const d = await ext.invoke('create', cwd, t('defaultName', { n: list(cwd).length + 1 }));
          if (!d) return;
          if (!find(d.id)) (drawings[cwd] ||= []).unshift(d);
          show(cwd, d.id);
        },
      },
      ...list(cwd).map((d) => ({ icon: '✏️', label: t('palette.open', { name: nameOf(d) }), hint: ext.ui.when(d.updatedAt), run: () => show(cwd, d.id) })),
    ];
  });

  const flush = () => open?.api && save(open);
  window.addEventListener('beforeunload', flush);
  ext.onDispose(() => {
    window.removeEventListener('beforeunload', flush);
    closeDrawing();
    reactRoot?.unmount();
    reactRoot = null;
  });

  loaded = load().catch((err) => console.error('[draw]', err));
});
