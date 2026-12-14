// Code extension, window part: a code editor for the office picked on the top bar. The app's side
// bar shows every file of the office folder as a tree (git repos marked, what git ignores hidden),
// and the screen edits the files picked there, in tabs.
//
// - Text files open in CodeMirror, with the language's colors, search (⌘F), and ⌘S to save. A file
//   that changed on disk since it was read asks before it is overwritten.
// - Markdown opens rendered, with Edit/Preview. Its links open here (#anchors scroll, #L12 goes to
//   a line, web links go to the browser), and Back/Forward walk the history.
// - Pictures show as pictures.
//
// CodeMirror, marked and DOMPurify are in vendor/editor.min.js. It loads when the screen opens;
// closing the screen drops it with the editor and the tree. Only unsaved text stays, so it is
// there when the screen opens again.

// The scripts of every extension share the page's global scope: keep this one's names inside.
(() => {
  const SCRIPT_SRC = document.currentScript?.src || '';

  MiniOffice.extension((ext) => {
    const { el, button } = ext.ui;
    const t = ext.t;

    // ---------- Library (loaded on demand) ----------

    let libLoad = null;
    let lib = null;
    function loadLib() {
      libLoad ||= new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = new URL('vendor/editor.min.js', SCRIPT_SRC).href;
        script.dataset.codeExt = '';
        script.onload = () => (window.MiniOfficeCode ? resolve(window.MiniOfficeCode) : reject(new Error('empty')));
        script.onerror = () => {
          libLoad = null;
          script.remove();
          reject(new Error('editor library did not load'));
        };
        document.head.append(script);
      }).then((cm) => {
        lib = { cm, marked: new cm.Marked({ gfm: true }), purify: cm.DOMPurify(window), base: baseExtensions(cm) };
        return lib;
      });
      return libLoad;
    }
    function unloadLib() {
      libLoad = null;
      lib = null;
      document.querySelector('script[data-code-ext]')?.remove();
      window.MiniOfficeCode = undefined; // declared with var: delete cannot remove it
    }

    // ---------- Languages ----------

    const EXT_LANG = {
      js: 'js', mjs: 'js', cjs: 'js', jsx: 'jsx', ts: 'ts', mts: 'ts', cts: 'ts', tsx: 'tsx',
      json: 'json', jsonc: 'json', json5: 'json', webmanifest: 'json',
      css: 'css', scss: 'css', less: 'css', html: 'html', htm: 'html', vue: 'html', svelte: 'html',
      md: 'md', markdown: 'md', mdx: 'md', py: 'py', pyi: 'py',
      xml: 'xml', svg: 'xml', plist: 'xml', xib: 'xml', storyboard: 'xml', csproj: 'xml', xaml: 'xml',
      yml: 'yaml', yaml: 'yaml', sql: 'sql', rs: 'rust', go: 'go', java: 'java',
      c: 'cpp', h: 'cpp', cc: 'cpp', cpp: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp', m: 'cpp', mm: 'cpp',
      php: 'php', sh: 'shell', bash: 'shell', zsh: 'shell', command: 'shell', rb: 'ruby', rake: 'ruby',
      gemspec: 'ruby', swift: 'swift', toml: 'toml', kt: 'kotlin', kts: 'kotlin', cs: 'csharp',
      dart: 'dart', scala: 'scala', lua: 'lua', diff: 'diff', patch: 'diff', ini: 'props',
      properties: 'props', cfg: 'props', conf: 'props', env: 'shell', ps1: 'ps', psm1: 'ps',
    };
    const NAME_LANG = {
      dockerfile: 'docker', makefile: 'shell', gemfile: 'ruby', rakefile: 'ruby', podfile: 'ruby',
      '.gitignore': 'props', '.gitattributes': 'props', '.editorconfig': 'props', '.npmrc': 'props',
      '.env': 'shell', '.zshrc': 'shell', '.bashrc': 'shell', '.prettierrc': 'json', '.eslintrc': 'json',
    };
    const baseName = (rel) => rel.split('/').pop();
    function langKey(rel) {
      const name = baseName(rel).toLowerCase();
      if (NAME_LANG[name]) return NAME_LANG[name];
      if (name.startsWith('.env')) return 'shell';
      if (name.startsWith('dockerfile')) return 'docker';
      const dot = name.lastIndexOf('.');
      return dot > 0 ? EXT_LANG[name.slice(dot + 1)] || null : null;
    }
    const isMarkdown = (rel) => langKey(rel) === 'md' || /^readme$/i.test(baseName(rel));
    function language(key) {
      const cm = lib.cm;
      const stream = (mode) => cm.StreamLanguage.define(mode);
      switch (key) {
        case 'js': return cm.javascript();
        case 'jsx': return cm.javascript({ jsx: true });
        case 'ts': return cm.javascript({ typescript: true });
        case 'tsx': return cm.javascript({ typescript: true, jsx: true });
        case 'json': return cm.json();
        case 'css': return cm.css();
        case 'html': return cm.html();
        case 'md': return cm.markdown();
        case 'py': return cm.python();
        case 'xml': return cm.xml();
        case 'yaml': return cm.yaml();
        case 'sql': return cm.sql();
        case 'rust': return cm.rust();
        case 'go': return cm.go();
        case 'java': return cm.java();
        case 'cpp': return cm.cpp();
        case 'php': return cm.php();
        case 'shell': return stream(cm.shell);
        case 'ruby': return stream(cm.ruby);
        case 'swift': return stream(cm.swift);
        case 'toml': return stream(cm.toml);
        case 'docker': return stream(cm.dockerFile);
        case 'kotlin': return stream(cm.kotlin);
        case 'csharp': return stream(cm.csharp);
        case 'dart': return stream(cm.dart);
        case 'scala': return stream(cm.scala);
        case 'lua': return stream(cm.lua);
        case 'diff': return stream(cm.diff);
        case 'props': return stream(cm.properties);
        case 'ps': return stream(cm.powerShell);
        default: return [];
      }
    }

    // ---------- Editor setup ----------

    function baseExtensions(cm) {
      const { tags: tg } = cm;
      const colors = cm.HighlightStyle.define([
        { tag: [tg.keyword, tg.operatorKeyword, tg.modifier, tg.controlKeyword], color: '#c792ea' },
        { tag: [tg.string, tg.special(tg.string), tg.regexp], color: '#a5d6a7' },
        { tag: [tg.number, tg.bool, tg.null, tg.atom], color: '#f78c6c' },
        { tag: [tg.comment, tg.lineComment, tg.blockComment, tg.docComment], color: '#6b7280', fontStyle: 'italic' },
        { tag: [tg.function(tg.variableName), tg.function(tg.propertyName)], color: '#82aaff' },
        { tag: [tg.definition(tg.variableName), tg.definition(tg.function(tg.variableName))], color: '#e6e8ec' },
        { tag: [tg.typeName, tg.className, tg.namespace], color: '#ffcb6b' },
        { tag: [tg.propertyName, tg.attributeName], color: '#7fdbca' },
        { tag: [tg.tagName], color: '#f07178' },
        { tag: [tg.operator, tg.punctuation, tg.separator], color: '#a3a7b1' },
        { tag: [tg.meta, tg.annotation, tg.processingInstruction], color: '#c3a6ff' },
        { tag: tg.heading, color: '#e8a07f', fontWeight: '700' },
        { tag: tg.strong, fontWeight: '700' },
        { tag: tg.emphasis, fontStyle: 'italic' },
        { tag: tg.strikethrough, textDecoration: 'line-through' },
        { tag: [tg.link, tg.url], color: '#7fb4ff' },
        { tag: tg.monospace, color: '#8fd6a9' },
        { tag: tg.quote, color: '#a3a7b1' },
        { tag: tg.inserted, color: '#8fd6a9' },
        { tag: tg.deleted, color: '#f07178' },
        { tag: tg.invalid, color: '#ff5370' },
      ]);
      const theme = cm.EditorView.theme(
        {
          '&': { height: '100%', color: 'var(--text)', backgroundColor: 'var(--bg)', fontSize: '12px' },
          '.cm-scroller': { fontFamily: "'SF Mono', Menlo, Consolas, monospace", lineHeight: '1.55' },
          '.cm-content': { caretColor: '#e6e8ec' },
          '.cm-cursor, .cm-dropCursor': { borderLeftColor: '#e6e8ec' },
          '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': { backgroundColor: '#3a4a6b' },
          '.cm-activeLine': { backgroundColor: '#ffffff08' },
          '.cm-gutters': { backgroundColor: 'var(--bg)', color: '#5c616d', border: 'none' },
          '.cm-activeLineGutter': { backgroundColor: 'transparent', color: '#c9ccd4' },
          '.cm-foldPlaceholder': { backgroundColor: '#2a2d33', border: 'none', color: '#a3a7b1' },
          '.cm-selectionMatch': { backgroundColor: '#ffffff14' },
          '&.cm-focused .cm-matchingBracket': { backgroundColor: '#ffffff1f', outline: '1px solid #ffffff30' },
          '.cm-searchMatch': { backgroundColor: '#e8a07f40', outline: '1px solid #e8a07f80' },
          '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: '#e8a07f80' },
          '.cm-panels': { backgroundColor: 'var(--sidebar-bg, #17181b)', color: 'var(--text)' },
          '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--border)' },
          '.cm-panel.cm-search': { padding: '6px 10px', fontSize: '12px' },
          '.cm-panel.cm-search input, .cm-panel.cm-search button': { fontSize: '12px' },
          '.cm-textfield': { backgroundColor: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)', borderRadius: '5px' },
          '.cm-button': { backgroundImage: 'none', backgroundColor: '#2a2d33', border: '1px solid var(--border)', color: 'var(--text)', borderRadius: '5px' },
          '.cm-tooltip': { backgroundColor: '#1e2024', border: '1px solid var(--border)' },
          '.cm-tooltip.cm-tooltip-autocomplete > ul': { fontFamily: "'SF Mono', Menlo, Consolas, monospace", fontSize: '12px', maxHeight: '16em' },
          '.cm-tooltip.cm-tooltip-autocomplete > ul > li': { padding: '2px 8px' },
          '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: '#3a4a6b', color: '#e6e8ec' },
          '.cm-completionMatchedText': { textDecoration: 'none', color: '#e8a07f' },
          '.cm-completionDetail': { color: '#7d828d', fontStyle: 'normal', marginLeft: '8px' },
          '.cm-completionIcon': { opacity: '0.7', width: '1.1em' },
        },
        { dark: true },
      );
      return [
        cm.lineNumbers(),
        cm.highlightActiveLineGutter(),
        cm.highlightSpecialChars(),
        cm.history(),
        cm.foldGutter(),
        cm.drawSelection(),
        cm.dropCursor(),
        cm.EditorState.allowMultipleSelections.of(true),
        cm.indentOnInput(),
        cm.syntaxHighlighting(colors),
        cm.bracketMatching(),
        cm.closeBrackets(),
        // Suggestions while typing: what the language knows (JS/TS names in scope, CSS properties
        // and values, HTML tags and attributes, keywords...) plus the words of the file (wordsOf).
        cm.autocompletion({ maxRenderedOptions: 60 }),
        cm.rectangularSelection(),
        cm.crosshairCursor(),
        cm.highlightActiveLine(),
        cm.highlightSelectionMatches(),
        cm.search({ top: true }),
        // The find and replace panel (⌘F) in the app's language.
        cm.EditorState.phrases.of(searchPhrases()),
        cm.keymap.of([
          { key: 'Mod-s', run: () => (save(), true), preventDefault: true },
          // Tab takes the suggestion when the list is open, else indents.
          { key: 'Tab', run: cm.acceptCompletion },
          ...cm.completionKeymap,
          ...cm.closeBracketsKeymap,
          ...cm.defaultKeymap,
          ...cm.searchKeymap,
          ...cm.historyKeymap,
          ...cm.foldKeymap,
          cm.indentWithTab,
        ]),
        cm.EditorState.tabSize.of(4),
        theme,
        cm.EditorView.updateListener.of((u) => u.docChanged && docChanged()),
      ];
    }

    // The words already in the file as suggestions, in code (in Markdown and plain text they
    // would pop up on every word you write).
    function wordsOf(key) {
      if (!key || key === 'md') return [];
      const cm = lib.cm;
      // Without a type, so a name the language suggests too (a function, a variable) shows once.
      const words = (context) => {
        const found = cm.completeAnyWord(context);
        return found && { ...found, options: found.options.map((o) => ({ label: o.label })) };
      };
      return cm.EditorState.languageData.of(() => [{ autocomplete: words }]);
    }

    // The indent a file uses: tabs when its lines start with one, else 2 or 4 spaces.
    function indentOf(text) {
      const lines = text.split('\n', 400);
      if (lines.filter((l) => l.startsWith('\t')).length > lines.filter((l) => l.startsWith('  ')).length) return '\t';
      return lines.some((l) => /^ {4}\S/.test(l)) && !lines.some((l) => /^ {2}\S/.test(l)) ? '    ' : '  ';
    }

    function makeState(rel, text) {
      const cm = lib.cm;
      return cm.EditorState.create({
        doc: text,
        extensions: [lib.base, cm.indentUnit.of(indentOf(text)), language(langKey(rel)), wordsOf(langKey(rel))],
      });
    }

    // ---------- State (only while the screen is open, but drafts) ----------

    let body = null; // the screen body
    let cwd = null; // office shown
    let info = null; // { repos, readme } from main.js
    let dirs = new Map(); // folder rel -> { items, more } (or 'loading')
    let open = new Set(); // folders open in the tree
    let showIgnored = false;
    let tabs = []; // { rel, loaded, kind: 'text'|'image'|'binary'|'error', state, saved, mtime, crlf, mode, error, scroll, dirty, image }
    let active = null; // rel of the tab shown
    let back = [];
    let ahead = [];
    let view = null; // the one CodeMirror view, its state swapped per tab
    let viewTab = null; // the tab whose state the view holds
    let shown = 0; // bumps on every office change, so a late answer doesnt land in another one
    // Unsaved text per office, kept when the screen closes or the office changes:
    // cwd -> Map(rel -> { text, saved, mtime }).
    const drafts = new Map();

    const globalOffice = typeof ext.offices.current === 'function';
    function pickOffice() {
      const list = ext.offices.list();
      const has = (c) => list.some((o) => o.cwd === c);
      if (globalOffice) {
        const c = ext.offices.current();
        return has(c) ? c : null;
      }
      const act = ext.agents.active()?.cwd;
      return has(cwd) ? cwd : has(act) ? act : list[0]?.cwd || null;
    }
    const officeName = (c) => ext.offices.get(c)?.name || c?.split(/[\\/]/).pop() || '';
    const tabOf = (rel) => tabs.find((x) => x.rel === rel) || null;
    const activeTab = () => tabOf(active);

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
    function repoOf(rel) {
      let best = '';
      for (const r of info?.repos || []) {
        if ((r === '' || rel === r || rel.startsWith(`${r}/`)) && r.length >= best.length) best = r;
      }
      return best;
    }
    // A link or picture path of the open file to a path of the office. "/x" is the repo's root.
    function resolveRef(href) {
      let raw = href;
      try {
        raw = decodeURIComponent(href);
      } catch {}
      const [pathPart, ...rest] = raw.split('#');
      const hash = rest.join('#');
      const clean = pathPart.split('?')[0];
      if (!clean) return { rel: active || '', hash };
      const base = clean.startsWith('/') ? repoOf(active || '') : dirOf(active || '');
      const rel = join(base, clean);
      return rel == null ? null : { rel, hash };
    }
    const isWeb = (href) => /^(https?:|mailto:)/i.test(href);
    const isOtherScheme = (href) => /^[a-z][a-z0-9+.-]*:/i.test(href) && !/^[a-z]:[\\/]/i.test(href);

    // ---------- Screen ----------

    const root = el('div');
    root.id = 'code-ext';
    root.innerHTML = `
      <div class="cd-tabs" role="tablist"></div>
      <div class="cd-bar">
        <button type="button" class="cd-nav cd-back">‹</button>
        <button type="button" class="cd-nav cd-fwd">›</button>
        <div class="cd-crumbs"></div>
        <span class="spacer"></span>
        <span class="cd-saved"></span>
        <button type="button" class="cd-tool cd-mode"></button>
        <button type="button" class="cd-tool cd-save"></button>
        <button type="button" class="cd-tool cd-reveal"></button>
      </div>
      <div class="cd-main">
        <div class="cd-editor"></div>
        <div class="cd-scroll"><article class="cd-page"></article></div>
      </div>`;
    const q = (s) => root.querySelector(s);
    const tabsEl = q('.cd-tabs');
    const editorHost = q('.cd-editor');
    const scroller = q('.cd-scroll');
    const page = q('.cd-page');

    q('.cd-back').onclick = () => goHistory(-1);
    q('.cd-fwd').onclick = () => goHistory(1);
    q('.cd-save').onclick = () => save();
    q('.cd-reveal').onclick = () => active != null && ext.invoke('reveal', cwd, active);
    q('.cd-mode').onclick = () => toggleMode();
    root.addEventListener('mouseup', (e) => {
      if (e.button === 3) goHistory(-1);
      else if (e.button === 4) goHistory(1);
    });
    root.addEventListener('keydown', (e) => {
      const mod = e.metaKey || e.ctrlKey;
      // ⌘S outside the editor (the preview, a tab) saves too.
      if (mod && e.key.toLowerCase() === 's' && !e.defaultPrevented) {
        e.preventDefault();
        save();
      }
      // Esc in the search box closes it; the app takes the focus away, give it back to the text.
      if (e.key === 'Escape' && e.target.closest?.('.cm-panels')) setTimeout(() => view?.focus());
      // ⌘[ and ⌘] indent in the editor; the app would take them for Back/Forward.
      if (mod && (e.key === '[' || e.key === ']') && e.target.closest?.('.cm-editor')) e.stopPropagation();
    });

    // CodeMirror's phrase keys of the find and replace panel -> our texts.
    function searchPhrases() {
      const keys = {
        Find: 'find', Replace: 'replace', next: 'next', previous: 'previous', all: 'all',
        'match case': 'matchCase', regexp: 'regexp', 'by word': 'byWord', replace: 'replaceOne',
        'replace all': 'replaceAll', close: 'close', 'current match': 'currentMatch', 'on line': 'onLine',
        'replaced match on line $': 'replacedOne', 'replaced $ matches': 'replacedAll',
      };
      return Object.fromEntries(Object.entries(keys).map(([k, key]) => [k, t(`search.${key}`)]));
    }

    function label() {
      q('.cd-back').title = t('back');
      q('.cd-fwd').title = t('forward');
      q('.cd-save').textContent = t('save');
      q('.cd-save').title = t('saveTitle');
      q('.cd-reveal').textContent = t('reveal');
    }

    // ---------- Tabs ----------

    function drawTabs() {
      tabsEl.textContent = '';
      // Two tabs with the same name show their folder too.
      const names = new Map();
      for (const tab of tabs) names.set(baseName(tab.rel), (names.get(baseName(tab.rel)) || 0) + 1);
      for (const tab of tabs) {
        const item = el('div', `cd-tab${tab.rel === active ? ' on' : ''}${tab.dirty ? ' dirty' : ''}`);
        item.title = tab.rel;
        item.append(el('span', 'cd-tab-name', baseName(tab.rel)));
        if (names.get(baseName(tab.rel)) > 1) item.append(el('span', 'cd-tab-dir', dirOf(tab.rel).split('/').pop() || officeName(cwd)));
        const close = button('cd-tab-close', '×', (e) => {
          e.stopPropagation();
          closeTab(tab.rel);
        }, t('closeTab'));
        item.append(close);
        item.onclick = () => activate(tab.rel);
        item.onauxclick = (e) => e.button === 1 && closeTab(tab.rel);
        tabsEl.append(item);
      }
      tabsEl.querySelector('.cd-tab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }

    function drawBar() {
      const tab = activeTab();
      q('.cd-back').disabled = !back.length;
      q('.cd-fwd').disabled = !ahead.length;
      q('.cd-reveal').hidden = !tab || tab.kind === 'error';
      const text = tab?.kind === 'text';
      q('.cd-save').hidden = !text;
      q('.cd-save').disabled = !tab?.dirty;
      const md = text && isMarkdown(tab.rel);
      q('.cd-mode').hidden = !md;
      q('.cd-mode').textContent = tab?.mode === 'preview' ? t('edit') : t('preview');
      const crumbs = q('.cd-crumbs');
      crumbs.textContent = '';
      crumbs.append(el('span', 'cd-crumb', officeName(cwd)));
      const parts = active ? active.split('/') : [];
      parts.forEach((part, i) => {
        crumbs.append(el('span', 'cd-sep', '/'));
        const last = i === parts.length - 1;
        const rel = parts.slice(0, i + 1).join('/');
        if (last) crumbs.append(el('span', 'cd-crumb cd-here', part));
        else crumbs.append(button('cd-crumb', part, () => revealInTree(rel)));
      });
    }

    function flashSaved() {
      const s = q('.cd-saved');
      s.textContent = t('saved');
      s.classList.add('on');
      clearTimeout(flashSaved.timer);
      flashSaved.timer = setTimeout(() => s.classList.remove('on'), 1500);
    }

    // Keeps the editor's state in the tab it belongs to (before the view shows another one).
    function stashView() {
      const tab = viewTab;
      if (!view || !tab || !tabs.includes(tab)) return;
      tab.state = view.state;
      tab.scroll = view.scrollDOM.scrollTop;
    }

    function docChanged() {
      const tab = viewTab;
      if (!tab || !view) return;
      tab.state = view.state;
      const dirty = !view.state.doc.eq(tab.saved);
      if (dirty !== tab.dirty) {
        tab.dirty = dirty;
        drawTabs();
        drawBar();
      }
    }

    function saveSession() {
      if (!cwd) return;
      ext.invoke('setSession', cwd, { tabs: tabs.map((x) => x.rel), active });
    }

    // Opens rel in a tab (or goes to its tab). A folder opens its README, or unfolds in the tree.
    async function navigate(rel, { hash = '', push = true } = {}) {
      if (!cwd || rel == null) return;
      const id = shown;
      if (!tabOf(rel)) {
        const got = await ext.invoke('read', cwd, rel).catch(() => ({ error: 'notFound' }));
        if (id !== shown || !body) return;
        if (got.dir) {
          if (got.readme) return navigate(got.readme, { hash, push });
          return revealInTree(got.rel, true);
        }
        if (!tabOf(rel)) {
          const at = tabs.findIndex((x) => x.rel === active);
          tabs.splice(at < 0 ? tabs.length : at + 1, 0, await fillTab({ rel, loaded: false }, got));
        }
      }
      if (id !== shown || !body) return;
      await activate(rel, { push, hash });
    }

    // Turns what main.js read into the tab's content.
    async function fillTab(tab, got) {
      tab.loaded = true;
      tab.dirty = false;
      if (got.error) Object.assign(tab, { kind: 'error', error: got.error });
      else if (got.image) Object.assign(tab, { kind: 'image' });
      else if (got.binary) Object.assign(tab, { kind: 'binary' });
      else {
        if (!lib) await loadLib();
        const crlf = /\r\n/.test(got.text);
        const text = crlf ? got.text.replace(/\r\n/g, '\n') : got.text;
        const draft = drafts.get(cwd)?.get(tab.rel);
        const state = makeState(tab.rel, draft ? draft.text : text);
        Object.assign(tab, {
          kind: 'text',
          state,
          saved: draft ? lib.cm.Text.of(draft.saved.split('\n')) : state.doc,
          mtime: draft ? draft.mtime : got.mtime,
          crlf,
          mode: tab.mode || (isMarkdown(tab.rel) ? 'preview' : 'edit'),
          scroll: 0,
        });
        if (draft) {
          drafts.get(cwd).delete(tab.rel);
          tab.dirty = !tab.state.doc.eq(tab.saved);
        }
      }
      return tab;
    }

    async function activate(rel, { push = true, hash = '' } = {}) {
      const tab = tabOf(rel);
      if (!tab) return;
      if (rel !== active) {
        stashView();
        if (push && active != null) {
          back.push(active);
          ahead = [];
        }
        active = rel;
      }
      if (!tab.loaded) {
        const id = shown;
        const got = await ext.invoke('read', cwd, rel).catch(() => ({ error: 'notFound' }));
        if (id !== shown || !body || active !== rel) return;
        await fillTab(tab, got);
      } else refreshTab(tab);
      expandTo(rel);
      drawTabs();
      drawBar();
      await showTab(tab, hash);
      ext.side.rerender();
      saveSession();
    }

    function ensureView() {
      if (view) return view;
      view = new lib.cm.EditorView({ parent: editorHost });
      return view;
    }

    async function showTab(tab, hash = '') {
      const editing = tab.kind === 'text' && tab.mode === 'edit';
      editorHost.hidden = !editing;
      scroller.hidden = editing;
      if (editing) {
        const v = ensureView();
        if (viewTab !== tab || v.state !== tab.state) {
          stashView();
          viewTab = tab;
          v.setState(tab.state);
          const top = tab.scroll || 0;
          requestAnimationFrame(() => (v.scrollDOM.scrollTop = top));
        }
        const line = /^L(\d+)/.exec(hash);
        if (line) goToLine(+line[1]);
        return;
      }
      if (tab.kind === 'text') return renderPreview(tab, hash);
      if (tab.kind === 'image') {
        const src = await ext.invoke('image', cwd, tab.rel);
        if (active !== tab.rel || !body) return;
        page.className = 'cd-page cd-picture';
        page.textContent = '';
        if (!src) return page.append(el('p', 'hint', t('tooBig')));
        const img = el('img');
        img.src = src;
        img.alt = tab.rel;
        return page.append(img);
      }
      page.className = 'cd-page cd-message';
      page.textContent = '';
      if (tab.kind === 'binary') {
        page.append(el('p', 'hint', t('binary')), button('', t('openDefault'), () => ext.invoke('openPath', cwd, tab.rel)));
      } else {
        page.append(el('p', 'hint', t(tab.error === 'tooBig' ? 'tooBig' : 'notFound', { file: tab.rel })));
        if (tab.error === 'tooBig') page.append(button('', t('openDefault'), () => ext.invoke('openPath', cwd, tab.rel)));
      }
    }

    function goToLine(n) {
      if (!view) return;
      const line = view.state.doc.line(Math.max(1, Math.min(n, view.state.doc.lines)));
      view.dispatch({ selection: { anchor: line.from }, effects: lib.cm.EditorView.scrollIntoView(line.from, { y: 'center' }) });
      view.focus();
    }

    function toggleMode() {
      const tab = activeTab();
      if (tab?.kind !== 'text') return;
      stashView();
      tab.mode = tab.mode === 'preview' ? 'edit' : 'preview';
      drawBar();
      showTab(tab);
      if (tab.mode === 'edit') view?.focus();
    }

    function goHistory(step) {
      const from = step < 0 ? back : ahead;
      const to = step < 0 ? ahead : back;
      const next = from.pop();
      if (next == null) return;
      if (active != null) to.push(active);
      stashView();
      active = null; // so navigate doesnt push it again
      navigate(next, { push: false });
    }

    async function closeTab(rel) {
      const tab = tabOf(rel);
      if (!tab) return;
      if (rel === active) stashView();
      if (tab.dirty && !(await ext.ui.confirm(t('discard', { file: baseName(rel) })))) return;
      const at = tabs.indexOf(tab);
      tabs.splice(at, 1);
      back = back.filter((x) => x !== rel);
      ahead = ahead.filter((x) => x !== rel);
      if (rel === active) {
        active = null;
        const next = tabs[at] || tabs[at - 1];
        if (next) return activate(next.rel, { push: false });
        drawEmpty();
      }
      drawTabs();
      drawBar();
      saveSession();
    }

    function drawEmpty(text) {
      editorHost.hidden = true;
      scroller.hidden = false;
      page.className = 'cd-page cd-message';
      page.textContent = '';
      page.append(el('p', 'hint', text || t('pick')));
      drawTabs();
      drawBar();
      ext.side.rerender();
    }

    // ---------- Saving ----------

    async function save(tab = activeTab()) {
      if (!tab || tab.kind !== 'text' || !cwd) return;
      if (tab.rel === active) stashView();
      if (!tab.dirty) return; // nothing to save
      const doc = tab.state.doc;
      let text = doc.toString();
      if (tab.crlf) text = text.replace(/\n/g, '\r\n');
      const id = shown;
      let got = await ext.invoke('write', cwd, tab.rel, text, { mtime: tab.mtime }).catch(() => ({ error: 'failed' }));
      if (got.conflict) {
        if (!(await ext.ui.confirm(t('conflict', { file: baseName(tab.rel) })))) return;
        got = await ext.invoke('write', cwd, tab.rel, text, { force: true }).catch(() => ({ error: 'failed' }));
      }
      if (id !== shown || !tabs.includes(tab)) return;
      if (!got.ok) return toast(t(got.error === 'readOnly' ? 'readOnly' : got.error === 'notFound' ? 'notFound' : 'saveFailed', { file: tab.rel }), 'error');
      tab.saved = doc;
      tab.mtime = got.mtime;
      tab.dirty = !(viewTab === tab && view ? view.state.doc : tab.state.doc).eq(doc);
      drawTabs();
      drawBar();
      flashSaved();
    }

    function toast(text, tone = 'info') {
      if (typeof ext.ui.toast === 'function') ext.ui.toast({ text, tone });
    }

    // ---------- Markdown preview ----------

    function slug(text, seen) {
      const base = text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
      const n = seen.get(base) || 0;
      seen.set(base, n + 1);
      return n ? `${base}-${n}` : base;
    }

    function renderPreview(tab, hash) {
      page.className = 'cd-page cd-md';
      const src = tab.state.doc.toString().replace(/^---\n[\s\S]*?\n---\n/, ''); // front matter
      page.innerHTML = lib.purify.sanitize(lib.marked.parse(src), {
        FORBID_TAGS: ['style', 'form', 'button', 'textarea', 'select', 'iframe', 'object', 'embed'],
        FORBID_ATTR: ['style'],
        SANITIZE_NAMED_PROPS: true, // ids and names become user-content-<id>, as on GitHub
      });
      const seen = new Map();
      for (const h of page.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
        if (!h.id) h.id = `user-content-${slug(h.textContent, seen)}`;
      }
      for (const input of page.querySelectorAll('input')) {
        if (input.type === 'checkbox') input.disabled = true;
        else input.remove();
      }
      for (const img of page.querySelectorAll('img')) {
        const s = img.getAttribute('src') || '';
        img.removeAttribute('src');
        img.loading = 'lazy';
        if (/^data:image\//i.test(s)) img.src = s;
        else if (isWeb(s) || isOtherScheme(s) || s.startsWith('//')) {
          // The window only loads pictures of the app: a web picture shows its text (badges...).
          const chip = el('span', 'cd-web-img', img.getAttribute('alt') || '🖼');
          chip.title = `${t('webImage')}\n${s}`;
          img.replaceWith(chip);
        } else {
          const ref = resolveRef(s);
          if (ref) ext.invoke('image', cwd, ref.rel).then((url) => url && active === tab.rel && (img.src = url));
        }
      }
      for (const a of page.querySelectorAll('a[href]')) a.title ||= a.getAttribute('href');
      if (hash) jump(hash);
      else scroller.scrollTop = tab.previewScroll || 0;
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

    scroller.addEventListener('scroll', () => {
      const tab = activeTab();
      if (tab?.kind === 'text' && tab.mode === 'preview') tab.previewScroll = scroller.scrollTop;
    });
    page.addEventListener('dblclick', () => activeTab()?.kind === 'text' && activeTab().mode === 'preview' && toggleMode());
    page.addEventListener('click', (e) => {
      const a = e.target.closest('a[href]');
      if (!a || !page.contains(a)) return;
      e.preventDefault();
      const href = a.getAttribute('href');
      if (href.startsWith('#')) return jump(href.slice(1));
      if (isWeb(href)) return ext.ui.openExternal(href);
      if (isOtherScheme(href) || href.startsWith('//')) return;
      const ref = resolveRef(href);
      if (!ref) return toast(t('outside'));
      if (ref.rel === active) return ref.hash && jump(ref.hash);
      navigate(ref.rel, { hash: ref.hash });
    });

    // ---------- Office ----------

    // Keeps the unsaved text of the office's tabs, so it is there when the screen opens again.
    function stashDrafts() {
      if (!cwd) return;
      stashView();
      const keep = new Map();
      for (const tab of tabs) {
        if (tab.kind === 'text' && tab.dirty) keep.set(tab.rel, { text: tab.state.doc.toString(), saved: tab.saved.toString(), mtime: tab.mtime });
      }
      if (keep.size) drafts.set(cwd, keep);
      else drafts.delete(cwd);
    }

    function resetOffice() {
      shown++;
      tabs = [];
      active = null;
      back = [];
      ahead = [];
      dirs = new Map();
      open = new Set();
      info = null;
      if (view) {
        view.destroy();
        view = null;
      }
      viewTab = null;
    }

    async function loadOffice() {
      stashDrafts();
      resetOffice();
      const id = shown;
      cwd = pickOffice();
      if (!cwd) return drawEmpty(t('noOffice'));
      drawEmpty(t('loading'));
      const [got, session, prefs] = await Promise.all([
        ext.invoke('scan', cwd).catch(() => null),
        ext.invoke('session', cwd).catch(() => null),
        ext.invoke('prefs').catch(() => null),
        loadLib().catch(() => null),
      ]);
      if (id !== shown || !body) return;
      if (!lib) return drawEmpty(t('libFailed'));
      info = got || { repos: [], readme: null };
      showIgnored = !!prefs?.ignored;
      if (info.missing) return drawEmpty(t('missing'));
      // Several repos: the folders on the way to each one start open, so they are all in sight.
      if (info.repos.length > 1) for (const r of info.repos) expandTo(r);
      loadDir('');
      // The tabs of last time (they load when picked), plus the ones with unsaved text.
      const rels = [...(session?.tabs || [])];
      for (const rel of drafts.get(cwd)?.keys() || []) if (!rels.includes(rel)) rels.push(rel);
      tabs = rels.map((rel) => ({ rel, loaded: false }));
      const start = tabOf(session?.active) ? session.active : tabs[0]?.rel ?? info.readme;
      if (start != null) await navigate(start, { push: false });
      else drawEmpty(t('pick'));
    }

    // A file changed on disk while you were away from the window: tabs without unsaved text show
    // the new text, and the open folders list again. A tab is checked again when it is picked too.
    async function onFocus() {
      if (!body || !cwd || !lib) return;
      for (const dir of [...dirs.keys()]) if (dir === '' || open.has(dir)) loadDir(dir, true);
      for (const tab of tabs) await refreshTab(tab);
    }

    async function refreshTab(tab) {
      if (tab.kind !== 'text' || tab.dirty || !lib) return;
      const id = shown;
      const got = await ext.invoke('read', cwd, tab.rel).catch(() => null);
      if (id !== shown || !body || !tabs.includes(tab) || tab.dirty || got?.text == null || got.mtime === tab.mtime) return;
      const text = got.text.replace(/\r\n/g, '\n');
      tab.mtime = got.mtime;
      if (text === tab.state.doc.toString()) return;
      if (viewTab === tab && view) {
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
        tab.state = view.state;
        tab.saved = view.state.doc;
        tab.dirty = false;
        drawTabs();
        drawBar();
      } else {
        tab.state = makeState(tab.rel, text);
        tab.saved = tab.state.doc;
      }
      if (tab.rel === active && tab.mode === 'preview') renderPreview(tab);
    }

    // ---------- Tree ----------

    async function loadDir(rel, quiet = false) {
      if (!quiet && dirs.get(rel)) return;
      if (!dirs.has(rel)) dirs.set(rel, 'loading');
      const id = shown;
      const got = await ext.invoke('list', cwd, rel).catch(() => null);
      if (id !== shown || !body) return;
      if (!got || got.error) dirs.delete(rel);
      else dirs.set(rel, got);
      ext.side.rerender();
    }

    function expandTo(rel, withSelf = false) {
      const parts = rel ? rel.split('/') : [];
      const upto = withSelf ? parts.length : parts.length - 1;
      for (let i = 1; i <= upto; i++) open.add(parts.slice(0, i).join('/'));
    }

    function revealInTree(rel, unfold = true) {
      expandTo(rel, unfold);
      ext.side.rerender();
    }

    function toggleDir(rel) {
      if (open.has(rel)) open.delete(rel);
      else open.add(rel);
      ext.side.rerender();
    }

    const FILE_ICONS = { md: '📝', json: '{}', js: 'JS', jsx: 'JS', ts: 'TS', tsx: 'TS', py: 'Py', css: '#', html: '<>', shell: '$' };
    function fileIcon(rel) {
      if (/^readme(\.|$)/i.test(baseName(rel))) return '📘';
      if (/\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i.test(rel)) return '🖼';
      return FILE_ICONS[langKey(rel)] || '·';
    }

    function renderSide(side) {
      side.classList.add('cd-side');
      if (!cwd) return side.append(el('p', 'hint cd-side-hint', t('noOffice')));
      const head = el('div', 'cd-side-head');
      const name = el('span', 'cd-side-office', officeName(cwd));
      name.title = ext.ui.tildify?.(cwd) || cwd;
      const eye = button(`cd-side-btn${showIgnored ? ' on' : ''}`, '◐', () => {
        showIgnored = !showIgnored;
        ext.invoke('setPrefs', { ignored: showIgnored });
        ext.side.rerender();
      }, showIgnored ? t('hideIgnored') : t('showIgnored'));
      const reload = button('cd-side-btn', '↻', () => {
        for (const dir of [...dirs.keys()]) loadDir(dir, true);
      }, t('reload'));
      head.append(name, eye, reload);
      side.append(head);
      if (info?.repos.length > 1) side.append(el('p', 'hint cd-side-hint', t('repos', { n: info.repos.length })));
      const list = el('div', 'cd-tree');
      list.setAttribute('role', 'tree');
      drawDir(list, '', 0);
      side.append(list);
      list.querySelector('.side-item.on')?.scrollIntoView({ block: 'nearest' });
    }

    function drawDir(list, rel, depth) {
      const got = dirs.get(rel);
      if (!got || got === 'loading') {
        if (!got) loadDir(rel);
        const row = el('div', 'cd-tree-wait hint', '…');
        row.style.paddingLeft = `${22 + depth * 12}px`;
        return list.append(row);
      }
      for (const item of got.items) {
        if (item.ignored && !showIgnored) continue;
        const path = rel ? `${rel}/${item.name}` : item.name;
        const isOpen = item.dir && open.has(path);
        const cls = `side-item cd-row${item.ignored ? ' cd-ignored' : ''}${item.repo ? ' cd-repo' : ''}${path === active ? ' on' : ''}`;
        const row = button(cls, '', () => (item.dir ? toggleDir(path) : navigate(path)));
        row.style.paddingLeft = `${6 + depth * 12}px`;
        row.title = path;
        row.append(
          el('span', 'cd-twisty', item.dir ? (isOpen ? '▾' : '▸') : ''),
          el('span', 'cd-icon', item.dir ? (item.repo ? '📦' : '') : fileIcon(path)),
          el('span', 'side-item-label', item.name),
        );
        if (tabOf(path)?.dirty) row.append(el('span', 'cd-dot', '●'));
        list.append(row);
        if (isOpen) drawDir(list, path, depth + 1);
      }
      if (got.more) {
        const row = el('div', 'hint cd-tree-more', t('more', { n: got.more }));
        row.style.paddingLeft = `${22 + depth * 12}px`;
        list.append(row);
      }
    }

    // ---------- Registration ----------

    // Closing the screen drops the editor, the tabs' text, the tree and the library; only the
    // unsaved text stays (drafts), so nothing else of it stays in memory while it is closed.
    function teardown() {
      stashDrafts();
      saveSession();
      resetOffice();
      body = null;
      cwd = null;
      page.textContent = '';
      tabsEl.textContent = '';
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
        }
      },
      keep: () => !!body,
      leave: teardown,
      // Esc first closes the suggestions, then the search panel, then leaves the editor; the next
      // one closes the screen.
      escape() {
        if (!view) return false;
        if (lib?.cm.completionStatus(view.state)) {
          lib.cm.closeCompletion(view);
          return true;
        }
        if (lib?.cm.searchPanelOpen(view.state)) {
          lib.cm.closeSearchPanel(view);
          view.focus();
          return true;
        }
        if (view.hasFocus) {
          view.contentDOM.blur();
          return true;
        }
        return false;
      },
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
      return [{ icon: '⌨', label: t('palette', { office: officeName(c) }), run: () => ext.view.open() }];
    });

    return teardown;
  });
})();
