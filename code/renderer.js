// Code extension, window part: a code editor for the office picked on the top bar. The app's side
// bar shows every file of the office folder as a tree (git repos marked, what git ignores hidden),
// and the screen edits the files picked there, in tabs.
//
// - Text files open in CodeMirror, with the language's colors, search (⌘F), and ⌘S to save. A file
//   that changed on disk since it was read asks before it is overwritten.
// - Markdown opens rendered, with Edit/Preview. Its links open here (#anchors scroll, #L12 goes to
//   a line, web links go to the browser), and Back/Forward walk the history.
// - Pictures show as pictures.
// - ⇧⌘F searches in every file: the side bar shows the search in place of the tree.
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

    // ---------- Icons (loaded with the screen) ----------
    // VS Code's: Codicons for the buttons, and the Seti theme (a font) for the files.

    let icons = null; // { codicons: name -> path, seti: { file, icons, names, exts } }
    let iconFont = null;
    async function loadIcons() {
      if (icons) return;
      const got = await ext.invoke('icons');
      const bytes = Uint8Array.from(atob(got.font), (c) => c.charCodeAt(0));
      const font = await new FontFace('code-ext-seti', bytes).load();
      if (icons) return;
      iconFont = font;
      document.fonts.add(font);
      icons = { codicons: got.codicons, seti: got.seti };
      // The buttons made before the icons came.
      for (const path of root.querySelectorAll('path[data-icon]')) path.setAttribute('d', icons.codicons[path.dataset.icon]);
    }
    function unloadIcons() {
      if (iconFont) document.fonts.delete(iconFont);
      iconFont = null;
      icons = null;
    }

    const SVG = 'http://www.w3.org/2000/svg';
    function codicon(name) {
      const svg = document.createElementNS(SVG, 'svg');
      svg.setAttribute('viewBox', '0 0 16 16');
      svg.setAttribute('class', 'cd-codicon');
      svg.setAttribute('aria-hidden', 'true');
      const path = document.createElementNS(SVG, 'path');
      path.dataset.icon = name;
      path.setAttribute('fill-rule', 'evenodd');
      path.setAttribute('d', icons?.codicons[name] || '');
      svg.append(path);
      return svg;
    }
    function iconButton(cls, name, title, onclick) {
      const b = button(cls, '', onclick, title);
      b.setAttribute('aria-label', title);
      b.append(codicon(name));
      return b;
    }

    // The icon of a file, picked as VS Code does: by its name, then by its longest extension.
    function fileIcon(rel) {
      const node = el('span', 'cd-icon');
      node.setAttribute('aria-hidden', 'true');
      if (!icons) return node;
      const { seti } = icons;
      const has = (map, key) => (Object.hasOwn(map, key) ? map[key] : null);
      const name = baseName(rel).toLowerCase();
      let id = has(seti.names, name);
      for (let dot = name.indexOf('.'); !id && dot >= 0; dot = name.indexOf('.', dot + 1)) id = has(seti.exts, name.slice(dot + 1));
      const [char, color] = seti.icons[id || seti.file];
      node.textContent = String.fromCodePoint(char);
      node.style.color = color;
      return node;
    }

    // The Seti theme has no folder icons, so these are Codicons.
    function folderIcon(isOpen) {
      const node = el('span', 'cd-folder');
      node.append(codicon(isOpen ? 'folder-opened' : 'folder'));
      return node;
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
        { tag: [tg.keyword, tg.operatorKeyword, tg.modifier, tg.controlKeyword], color: 'var(--syn-keyword, #c792ea)' },
        { tag: [tg.string, tg.special(tg.string), tg.regexp], color: 'var(--syn-string, #a5d6a7)' },
        { tag: [tg.number, tg.bool, tg.null, tg.atom], color: 'var(--syn-number, #f78c6c)' },
        { tag: [tg.comment, tg.lineComment, tg.blockComment, tg.docComment], color: 'var(--syn-muted, #6b7280)', fontStyle: 'italic' },
        { tag: [tg.function(tg.variableName), tg.function(tg.propertyName)], color: 'var(--syn-function, #82aaff)' },
        { tag: [tg.definition(tg.variableName), tg.definition(tg.function(tg.variableName))], color: 'var(--syn-text, #e6e8ec)' },
        { tag: [tg.typeName, tg.className, tg.namespace], color: 'var(--syn-type, #ffcb6b)' },
        { tag: [tg.propertyName, tg.attributeName], color: 'var(--syn-property, #7fdbca)' },
        { tag: [tg.tagName], color: 'var(--syn-tag, #f07178)' },
        { tag: [tg.operator, tg.punctuation, tg.separator], color: 'var(--syn-muted, #a3a7b1)' },
        { tag: [tg.meta, tg.annotation, tg.processingInstruction], color: 'var(--syn-keyword, #c3a6ff)' },
        { tag: tg.heading, color: 'var(--syn-heading, #e8a07f)', fontWeight: '700' },
        { tag: tg.strong, fontWeight: '700' },
        { tag: tg.emphasis, fontStyle: 'italic' },
        { tag: tg.strikethrough, textDecoration: 'line-through' },
        { tag: [tg.link, tg.url], color: 'var(--syn-link, #7fb4ff)' },
        { tag: tg.monospace, color: 'var(--syn-string, #8fd6a9)' },
        { tag: tg.quote, color: 'var(--syn-muted, #a3a7b1)' },
        { tag: tg.inserted, color: 'var(--syn-string, #8fd6a9)' },
        { tag: tg.deleted, color: 'var(--syn-tag, #f07178)' },
        { tag: tg.invalid, color: 'var(--syn-tag, #ff5370)' },
      ]);
      const theme = cm.EditorView.theme(
        {
          '&': { height: '100%', color: 'var(--text)', backgroundColor: 'var(--bg)', fontSize: '12px' },
          '.cm-scroller': { fontFamily: "'SF Mono', Menlo, Consolas, monospace", lineHeight: '1.55' },
          '.cm-content': { caretColor: 'var(--syn-text, #e6e8ec)' },
          '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--syn-text, #e6e8ec)' },
          // The whole path, as in CodeMirror's own rule: a shorter one loses to its fixed dark gray.
          '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': { backgroundColor: 'var(--syn-selection, #3a4a6b)' },
          '.cm-activeLine': { backgroundColor: 'color-mix(in srgb, var(--text, #d8dae0) 3%, transparent)' },
          '.cm-gutters': { backgroundColor: 'var(--bg)', color: 'var(--syn-muted, #5c616d)', border: 'none' },
          '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--syn-text, #c9ccd4)' },
          '.cm-foldPlaceholder': { backgroundColor: 'var(--raised, #2a2d33)', border: 'none', color: 'var(--syn-muted, #a3a7b1)' },
          '.cm-selectionMatch': { backgroundColor: 'color-mix(in srgb, var(--text, #d8dae0) 8%, transparent)' },
          '&.cm-focused .cm-matchingBracket': { backgroundColor: 'color-mix(in srgb, var(--text, #d8dae0) 12%, transparent)', outline: '1px solid color-mix(in srgb, var(--text, #d8dae0) 19%, transparent)' },
          // VS Code's colors for the matches.
          '.cm-searchMatch': { backgroundColor: '#ea5c0055' },
          '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'color-mix(in srgb, var(--warn, #9e6a03) 60%, transparent)' },
          '.cm-searchMatch .cm-selectionMatch': { backgroundColor: 'transparent' },
          '.cd-find-scope': { backgroundColor: '#3a3d4166' },
          // The find box floats over the text, at the top right.
          '.cm-panels.cm-panels-top': { position: 'absolute', top: '0', left: 'auto', right: '18px', backgroundColor: 'transparent', color: 'var(--text)', border: 'none' },
          '.cm-tooltip': { backgroundColor: 'var(--panel, #1e2024)', border: '1px solid var(--border)' },
          '.cm-tooltip.cm-tooltip-autocomplete > ul': { fontFamily: "'SF Mono', Menlo, Consolas, monospace", fontSize: '12px', maxHeight: '16em' },
          '.cm-tooltip.cm-tooltip-autocomplete > ul > li': { padding: '2px 8px' },
          '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: 'var(--syn-selection, #3a4a6b)', color: 'var(--syn-text, #e6e8ec)' },
          '.cm-completionMatchedText': { textDecoration: 'none', color: 'var(--syn-heading, #e8a07f)' },
          '.cm-completionDetail': { color: 'var(--syn-muted, #7d828d)', fontStyle: 'normal', marginLeft: '8px' },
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
        cm.search({ top: true, createPanel: findPanel }),
        findScope(cm).field,
        // What the search tells screen readers, in the app's language.
        cm.EditorState.phrases.of(searchPhrases()),
        cm.keymap.of([
          { key: 'Mod-s', run: () => (save(), true), preventDefault: true },
          // Tab takes the suggestion when the list is open, else indents.
          { key: 'Tab', run: cm.acceptCompletion },
          ...cm.completionKeymap,
          { key: 'Mod-f', run: (v) => openFind(v), scope: 'editor search-panel', preventDefault: true },
          { key: 'Ctrl-h', mac: 'Mod-Alt-f', run: (v) => openFind(v, true), scope: 'editor search-panel', preventDefault: true },
          { key: 'F3', mac: 'Mod-g', run: (v) => stepFind(v, 1), shift: (v) => stepFind(v, -1), scope: 'editor search-panel', preventDefault: true },
          { key: 'Escape', run: closeFind, scope: 'editor search-panel' },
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

    // ---------- Find and replace ----------
    // VS Code's find box, in the place of CodeMirror's search panel. CodeMirror keeps the query of
    // each tab and paints the matches; the box counts them, walks them and replaces.

    const MAC = /mac/i.test(navigator.platform);
    const MAX_COUNT = 19999; // matches counted, as in VS Code
    const FIND_SPACE = 36; // room over the first line, so the box doesnt hide it (see .cd-find in style.css)
    let findBox = null; // the box on the screen: { dom, open(), step() }
    let lastFind = null; // the last query, for a tab that had none
    let replaceOpen = false;
    let preserveCase = false;

    // "Find in selection": the part of the text the search stays in, kept as the text changes.
    let scopeParts = null;
    function findScope(cm) {
      if (scopeParts?.cm === cm) return scopeParts;
      const set = cm.StateEffect.define();
      const mark = cm.Decoration.mark({ class: 'cd-find-scope' });
      const field = cm.StateField.define({
        create: () => null,
        update(range, tr) {
          if (range && tr.docChanged) range = { from: tr.changes.mapPos(range.from, -1), to: tr.changes.mapPos(range.to, 1) };
          for (const e of tr.effects) if (e.is(set)) range = e.value;
          return range && range.from < range.to ? range : null;
        },
        provide: (f) => cm.EditorView.decorations.from(f, (r) => (r ? cm.Decoration.set([mark.range(r.from, r.to)]) : cm.Decoration.none)),
      });
      const test = (match, state, from, to) => {
        const range = state.field(field, false);
        return !range || (from >= range.from && to <= range.to);
      };
      scopeParts = { cm, set, field, test };
      return scopeParts;
    }

    // The replacement with the case of what it replaces: foo -> bar, Foo -> Bar, FOO -> BAR, and
    // part by part in foo-bar and foo_bar.
    function withCaseOf(found, text) {
      for (const sep of ['-', '_']) {
        const a = found.split(sep);
        const b = text.split(sep);
        if (a.length > 1 && a.length === b.length) return b.map((part, i) => withCaseOf(a[i], part)).join(sep);
      }
      const upper = found.toUpperCase();
      const lower = found.toLowerCase();
      if (!found || !text || upper === lower) return text;
      if (found === upper) return text.toUpperCase();
      if (found === lower) return text.toLowerCase();
      if (found[0] !== lower[0]) return text[0].toUpperCase() + text.slice(1);
      if (found[0] !== upper[0]) return text[0].toLowerCase() + text.slice(1);
      return text;
    }

    // What a match turns into. With a regular expression: $1, $& (or $0), $$, \n and \t.
    function replacementOf(query, match, found) {
      let text = query.replace;
      if (query.regexp) {
        text = text.replace(/\\([nrt\\])|\$([$&]|\d\d?)/g, (all, esc, ref) => {
          if (esc) return { n: '\n', r: '\r', t: '\t', '\\': '\\' }[esc];
          if (ref === '$') return '$';
          if (ref === '&' || +ref === 0) return found;
          if (+ref < match.length) return match[+ref] ?? '';
          if (ref.length > 1 && +ref[0] && +ref[0] < match.length) return (match[+ref[0]] ?? '') + ref[1];
          return all;
        });
      }
      return preserveCase ? withCaseOf(found, text) : text;
    }

    // Opens the box (or goes to it), looking for the selection or the word at the cursor.
    function openFind(v, replace = false) {
      const cm = lib.cm;
      const { main } = v.state.selection;
      let seed = '';
      if (!findBox?.dom.contains(document.activeElement)) {
        const word = main.empty ? v.state.wordAt(main.head) : main;
        if (word && v.state.doc.lineAt(word.from).to >= word.to) seed = v.state.sliceDoc(word.from, word.to);
      }
      if (!cm.searchPanelOpen(v.state)) {
        const top = v.scrollDOM.scrollTop;
        cm.openSearchPanel(v);
        if (top) v.scrollDOM.scrollTop = top + FIND_SPACE;
      }
      findBox?.open(seed, replace);
      return true;
    }

    function closeFind(v) {
      const cm = lib.cm;
      if (!cm.searchPanelOpen(v.state)) return false;
      const top = v.scrollDOM.scrollTop;
      v.dispatch({ effects: findScope(cm).set.of(null) });
      cm.closeSearchPanel(v);
      if (top) v.scrollDOM.scrollTop = Math.max(0, top - FIND_SPACE);
      return true;
    }

    // ⌘G / F3: the next match, opening the box when it is closed.
    function stepFind(v, dir) {
      if (!lib.cm.searchPanelOpen(v.state)) openFind(v);
      findBox?.step(dir);
      return true;
    }

    function findPanel(v) {
      const cm = lib.cm;
      const scope = findScope(cm);
      const start = cm.getSearchQuery(v.state);
      const on = { caseSensitive: start.caseSensitive, wholeWord: start.wholeWord, regexp: start.regexp };
      let matches = []; // [{ from, to }], MAX_COUNT at most
      let more = false;
      let timer = null;
      const current = () => cm.getSearchQuery(v.state);

      const dom = el('div', 'cd-find');
      dom.setAttribute('role', 'dialog');
      dom.setAttribute('aria-label', t('search.find'));
      const keys = (mac, other) => ` (${MAC ? mac : other})`;

      const field = (text) => {
        const box = el('div', 'cd-find-box');
        const input = el('input');
        input.type = 'text';
        input.placeholder = text;
        input.spellcheck = false;
        input.autocomplete = 'off';
        input.setAttribute('aria-label', text);
        box.append(input);
        return { box, input };
      };
      const press = (b, value) => {
        b.classList.toggle('on', value);
        b.setAttribute('aria-pressed', value);
      };
      const find = field(t('search.find'));
      find.input.setAttribute('main-field', 'true'); // what CodeMirror focuses
      find.input.value = start.search;
      const replace = field(t('search.replace'));
      replace.input.value = start.replace;

      const option = (key, icon, title) => {
        const b = iconButton('cd-find-opt', icon, title, () => {
          on[key] = !on[key];
          press(b, on[key]);
          commit(true);
        });
        press(b, on[key]);
        find.box.append(b);
        return b;
      };
      const options = {
        caseSensitive: option('caseSensitive', 'case-sensitive', t('search.matchCase') + keys('⌥⌘C', 'Alt+C')),
        wholeWord: option('wholeWord', 'whole-word', t('search.byWord') + keys('⌥⌘W', 'Alt+W')),
        regexp: option('regexp', 'regex', t('search.regexp') + keys('⌥⌘R', 'Alt+R')),
      };
      const caseBtn = iconButton('cd-find-opt', 'preserve-case', t('search.preserveCase') + keys('⌥⌘P', 'Alt+P'), () => {
        preserveCase = !preserveCase;
        press(caseBtn, preserveCase);
      });
      press(caseBtn, preserveCase);
      replace.box.append(caseBtn);

      const count = el('div', 'cd-find-count');
      count.setAttribute('role', 'status');
      const prevBtn = iconButton('cd-find-btn', 'arrow-up', t('search.previous') + keys('⇧Enter', 'Shift+Enter'), () => step(-1));
      const nextBtn = iconButton('cd-find-btn', 'arrow-down', t('search.next') + keys('Enter', 'Enter'), () => step(1));
      const scopeBtn = iconButton('cd-find-btn', 'list-selection', t('search.inSelection') + keys('⌥⌘L', 'Alt+L'), toggleScope);
      const closeBtn = iconButton('cd-find-btn', 'close', t('search.close') + keys('Escape', 'Escape'), () => {
        closeFind(v);
        v.focus();
      });
      const oneBtn = iconButton('cd-find-btn', 'replace', t('search.replaceOne') + keys('Enter', 'Enter'), replaceOne);
      const allBtn = iconButton('cd-find-btn', 'replace-all', t('search.replaceAll') + keys('⌘Enter', 'Ctrl+Alt+Enter'), replaceAll);
      const toggle = iconButton('cd-find-toggle', 'chevron-right', t('search.toggleReplace'), () => showReplace(!replaceOpen));

      const findRow = el('div', 'cd-find-row');
      findRow.append(find.box, count, prevBtn, nextBtn, scopeBtn, closeBtn);
      const replaceRow = el('div', 'cd-find-row');
      replaceRow.append(replace.box, oneBtn, allBtn);
      const rows = el('div', 'cd-find-rows');
      rows.append(findRow, replaceRow);
      dom.append(toggle, rows);

      function showReplace(value) {
        replaceOpen = value;
        replaceRow.hidden = !value;
        toggle.replaceChildren(codicon(value ? 'chevron-down' : 'chevron-right'));
        toggle.setAttribute('aria-expanded', value);
      }

      // The fields and buttons as CodeMirror's query. jump: go to the first match from the cursor.
      function commit(jump) {
        const query = new cm.SearchQuery({
          search: find.input.value,
          replace: replace.input.value,
          literal: !on.regexp,
          test: scope.test,
          ...on,
        });
        lastFind = query;
        v.dispatch({ effects: cm.setSearchQuery.of(query) });
        if (jump) goTo(v.state.selection.main.from);
      }

      // Selects the first match from pos on, or from the top when there is none after it.
      function goTo(pos, skip = null) {
        const query = current();
        if (!query.valid) return;
        const first = (from) => {
          const cursor = query.getCursor(v.state, from);
          for (let got = cursor.next(); !got.done; got = cursor.next()) {
            const { from: a, to: b } = got.value;
            if (!(skip && skip.empty && a === skip.from && b === skip.to)) return { anchor: a, head: b };
          }
          return null;
        };
        const hit = first(pos) || first(0);
        if (hit) v.dispatch({ selection: hit, effects: cm.EditorView.scrollIntoView(hit.anchor, { y: 'nearest', yMargin: 80 }), userEvent: 'select.search' });
      }

      function step(dir) {
        const { main } = v.state.selection;
        if (dir > 0) return goTo(main.to, main);
        if (!current().valid) return;
        // CodeMirror selects the field's text after it moves: keep the cursor where it was.
        const { selectionStart, selectionEnd } = find.input;
        cm.findPrevious(v);
        if (document.activeElement === find.input) find.input.setSelectionRange(selectionStart, selectionEnd);
      }

      function toggleScope() {
        const { main } = v.state.selection;
        let range = null;
        if (!v.state.field(scope.field)) {
          range = { from: main.from, to: main.to };
          if (main.empty) range = { from: v.state.doc.lineAt(main.from).from, to: v.state.doc.lineAt(main.from).to };
        }
        v.dispatch({ effects: scope.set.of(range) });
        commit(false);
      }

      function replaceOne() {
        const query = current();
        if (!query.valid) return;
        const { main } = v.state.selection;
        const got = query.getCursor(v.state, main.from).next();
        if (got.done || got.value.from !== main.from || got.value.to !== main.to) return goTo(main.from);
        const insert = v.state.toText(replacementOf(query, got.value.match, v.state.sliceDoc(main.from, main.to)));
        v.dispatch({ changes: { from: main.from, to: main.to, insert }, selection: { anchor: main.from + insert.length }, userEvent: 'input.replace' });
        goTo(main.from + insert.length);
      }

      function replaceAll() {
        const query = current();
        if (!query.valid) return;
        const changes = [];
        const cursor = query.getCursor(v.state);
        for (let got = cursor.next(); !got.done; got = cursor.next()) {
          const { from, to, match } = got.value;
          changes.push({ from, to, insert: v.state.toText(replacementOf(query, match, v.state.sliceDoc(from, to))) });
        }
        if (!changes.length) return;
        v.dispatch({ changes, effects: cm.EditorView.announce.of(t('search.replacedAll', { n: changes.length })), userEvent: 'input.replace.all' });
      }

      function recount() {
        clearTimeout(timer);
        timer = null;
        matches = [];
        more = false;
        const query = current();
        if (query.valid) {
          const cursor = query.getCursor(v.state);
          for (let got = cursor.next(); !got.done; got = cursor.next()) {
            if (matches.length === MAX_COUNT) {
              more = true;
              break;
            }
            matches.push({ from: got.value.from, to: got.value.to });
          }
        }
        drawCount();
      }

      function drawCount() {
        const query = current();
        const none = !matches.length;
        const { main } = v.state.selection;
        // The match selected, by its place in the list (in order of position).
        let lo = 0;
        let hi = matches.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (matches[mid].from < main.from) lo = mid + 1;
          else hi = mid;
        }
        const at = matches[lo]?.from === main.from && matches[lo].to === main.to ? lo + 1 : '?';
        const invalid = !!query.search && !query.valid;
        count.textContent = none ? t('search.none') : t('search.count', { n: at, total: `${matches.length}${more ? '+' : ''}` });
        count.classList.toggle('none', none && !!query.search);
        find.box.classList.toggle('invalid', invalid);
        find.input.title = invalid ? t('search.badRegexp') : '';
        for (const b of [prevBtn, nextBtn, oneBtn, allBtn]) b.disabled = none;
        const scoped = !!v.state.field(scope.field, false);
        press(scopeBtn, scoped);
      }

      find.input.addEventListener('input', () => commit(true));
      replace.input.addEventListener('input', () => commit(false));
      dom.addEventListener('keydown', (e) => {
        if (e.isComposing) return;
        if (e.key === 'Escape') {
          // The app takes the focus off the field on Esc: give it to the text.
          closeFind(v);
          v.focus();
          e.preventDefault();
          return e.stopPropagation();
        }
        const combo = e.altKey && !e.shiftKey && (MAC ? e.metaKey && !e.ctrlKey : !e.ctrlKey && !e.metaKey);
        const hit = combo && { KeyC: options.caseSensitive, KeyW: options.wholeWord, KeyR: options.regexp, KeyL: scopeBtn, KeyP: caseBtn }[e.code];
        if (hit) hit.click();
        else if (e.key === 'Enter' && e.target === find.input) step(e.shiftKey ? -1 : 1);
        else if (e.key === 'Enter' && e.target === replace.input) {
          if (MAC ? e.metaKey : e.ctrlKey && e.altKey) replaceAll();
          else replaceOne();
        } else if (!cm.runScopeHandlers(v, e, 'search-panel')) return;
        e.preventDefault();
        e.stopPropagation();
      });

      showReplace(replaceOpen);
      const box = {
        dom,
        step,
        open(seed, withReplace) {
          if (withReplace) showReplace(true);
          if (!current().search && lastFind) {
            find.input.value = lastFind.search;
            replace.input.value = lastFind.replace;
            for (const key of Object.keys(on)) press(options[key], (on[key] = lastFind[key]));
          }
          if (seed) {
            find.input.value = on.regexp ? seed.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&') : seed;
          }
          commit(false);
          const target = withReplace && find.input.value ? replace.input : find.input;
          target.focus();
          target.select();
        },
      };
      return {
        dom,
        top: true,
        mount() {
          findBox = box;
          recount();
        },
        update(u) {
          const query = u.transactions.some((tr) => tr.effects.some((e) => e.is(cm.setSearchQuery)));
          if (query) recount();
          else if (u.docChanged) {
            // Typing in the text: count again when it stops for a moment.
            clearTimeout(timer);
            timer = setTimeout(recount, 100);
          } else if (u.selectionSet && !timer) drawCount();
        },
        destroy() {
          clearTimeout(timer);
          if (findBox === box) findBox = null;
        },
      };
    }

    // ---------- State (only while the screen is open, but drafts) ----------

    let body = null; // the screen body
    let cwd = null; // office shown
    let info = null; // { repos, readme } from main.js
    let dirs = new Map(); // folder rel -> { items, more } (or 'loading')
    let open = new Set(); // folders open in the tree
    let showIgnored = false;
    let revealRow = null; // the tree scrolls to this row the next time it draws it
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
        <button type="button" class="cd-nav cd-back"></button>
        <button type="button" class="cd-nav cd-fwd"></button>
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
      // ⌘[ and ⌘] indent in the editor; the app would take them for Back/Forward.
      if (mod && (e.key === '[' || e.key === ']') && e.target.closest?.('.cm-editor')) e.stopPropagation();
    });

    const searchPhrases = () => ({ 'current match': t('search.currentMatch'), 'on line': t('search.onLine') });

    function label() {
      for (const [sel, name, text] of [['.cd-back', 'arrow-left', t('back')], ['.cd-fwd', 'arrow-right', t('forward')]]) {
        q(sel).replaceChildren(codicon(name));
        q(sel).title = text;
        q(sel).setAttribute('aria-label', text);
      }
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
        item.append(fileIcon(tab.rel), el('span', 'cd-tab-name', baseName(tab.rel)));
        if (names.get(baseName(tab.rel)) > 1) item.append(el('span', 'cd-tab-dir', dirOf(tab.rel).split('/').pop() || officeName(cwd)));
        const close = iconButton('cd-tab-close', 'close', t('closeTab'), (e) => {
          e.stopPropagation();
          closeTab(tab.rel);
        });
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
      q('.cd-reveal').hidden = !!ext.remote || !tab || tab.kind === 'error'; // in a browser it would open on the computer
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
        const sep = el('span', 'cd-sep');
        sep.append(codicon('chevron-right'));
        crumbs.append(sep);
        const last = i === parts.length - 1;
        const rel = parts.slice(0, i + 1).join('/');
        if (last) crumbs.append(fileIcon(rel), el('span', 'cd-crumb cd-here', part));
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
      revealRow = rel;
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
        page.append(el('p', 'hint', t('binary')));
        if (!ext.remote) page.append(button('', t('openDefault'), () => ext.invoke('openPath', cwd, tab.rel)));
      } else {
        page.append(el('p', 'hint', t(tab.error === 'tooBig' ? 'tooBig' : 'notFound', { file: tab.rel })));
        if (tab.error === 'tooBig' && !ext.remote) page.append(button('', t('openDefault'), () => ext.invoke('openPath', cwd, tab.rel)));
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
      if (searchGot) runSearch();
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
      closeMenu();
      clearTimeout(unfoldTimer);
      dragged = null;
      naming = null;
      dropSearch();
      tabs = [];
      active = null;
      back = [];
      ahead = [];
      dirs = new Map();
      open = new Set();
      revealRow = null;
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
        loadIcons().catch((err) => console.warn('[code] icons', err)),
      ]);
      if (id !== shown || !body) return;
      if (!lib) return drawEmpty(t('libFailed'));
      info = got || { repos: [], readme: null };
      showIgnored = !!prefs?.ignored;
      if (info.missing) return drawEmpty(t('missing'));
      if (sideMode === 'search') {
        labelSearch();
        runSearch();
      }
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
      if (searchGot) runSearch();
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
      revealRow = rel;
      ext.side.rerender();
    }

    function toggleDir(rel) {
      if (open.has(rel)) open.delete(rel);
      else open.add(rel);
      ext.side.rerender();
    }

    // The explorer, as in VS Code: a header with the folder's name and its buttons, then the rows.
    function renderSide(side) {
      side.classList.add('cd-side');
      if (sideMode === 'search') {
        labelSearch();
        drawSearch();
        return side.append(searchPanel().dom);
      }
      if (!cwd) return side.append(el('p', 'hint cd-side-hint', t('noOffice')));
      const head = el('div', 'cd-side-head');
      const name = el('span', 'cd-side-office', officeName(cwd));
      name.title = ext.ui.tildify?.(cwd) || cwd;
      head.append(
        name,
        iconButton('cd-side-btn', showIgnored ? 'eye' : 'eye-closed', showIgnored ? t('hideIgnored') : t('showIgnored'), () => {
          showIgnored = !showIgnored;
          ext.invoke('setPrefs', { ignored: showIgnored });
          ext.side.rerender();
        }),
        iconButton('cd-side-btn', 'refresh', t('reload'), () => {
          for (const dir of [...dirs.keys()]) loadDir(dir, true);
        }),
        iconButton('cd-side-btn', 'collapse-all', t('collapseAll'), () => {
          open.clear();
          ext.side.rerender();
        }),
        // Last, so it sits in the corner while the others are hidden.
        iconButton('cd-side-btn cd-side-stay', 'search', `${t('find.open')} (${MAC ? '⇧⌘F' : 'Ctrl+Shift+F'})`, showSearch),
      );
      side.append(head);
      const list = el('div', 'cd-tree');
      list.setAttribute('role', 'tree');
      // Outside the rows, the menu is the office folder's.
      list.addEventListener('contextmenu', (e) => openMenu(e, null));
      head.addEventListener('contextmenu', (e) => openMenu(e, null));
      dropsOn(list);
      drawDir(list, '', 0);
      side.append(list);
      if (naming) focusNaming();
      const row = revealRow != null && [...list.querySelectorAll('.cd-row')].find((r) => r.title === revealRow);
      if (row) {
        revealRow = null;
        // After the app puts the side bar's scroll back.
        requestAnimationFrame(() => row.scrollIntoView({ block: 'nearest' }));
      }
    }

    // A line of the tree, with the vertical guides of the folders it is in.
    function treeRow(row, depth) {
      row.style.setProperty('--depth', depth);
      if (depth) row.append(el('span', 'cd-guides'));
      return row;
    }

    function drawDir(list, rel, depth) {
      const got = dirs.get(rel);
      if (!got || got === 'loading') {
        if (!got) loadDir(rel);
        const row = treeRow(el('div', 'cd-line hint'), depth);
        row.append('…');
        return list.append(row);
      }
      if (naming && !naming.item && naming.dir === rel) list.append(nameRow(depth));
      for (const item of got.items) {
        if (item.ignored && !showIgnored) continue;
        const path = rel ? `${rel}/${item.name}` : item.name;
        const isOpen = item.dir && open.has(path);
        if (naming?.item && naming.path === path) {
          list.append(nameRow(depth));
          if (isOpen) drawDir(list, path, depth + 1);
          continue;
        }
        const cls = `side-item cd-line cd-row${item.ignored ? ' cd-ignored' : ''}${path === active ? ' on' : ''}`;
        const row = treeRow(button(cls, '', () => (item.dir ? toggleDir(path) : navigate(path))), depth);
        row.title = path;
        row.addEventListener('contextmenu', (e) => openMenu(e, { ...item, path }, row));
        row.draggable = true;
        row.setAttribute('role', 'treeitem');
        row.setAttribute('aria-level', depth + 1);
        if (item.dir) {
          row.setAttribute('aria-expanded', isOpen);
          const twisty = el('span', 'cd-twisty');
          twisty.append(codicon(isOpen ? 'chevron-down' : 'chevron-right'));
          row.append(twisty, folderIcon(isOpen));
        } else row.append(el('span', 'cd-twisty'), fileIcon(path));
        row.append(el('span', 'side-item-label', item.name));
        if (item.repo) row.append(codicon('repo'));
        if (tabOf(path)?.dirty) row.append(el('span', 'cd-dot', '●'));
        list.append(row);
        if (isOpen) drawDir(list, path, depth + 1);
      }
      if (got.more) {
        const row = treeRow(el('div', 'cd-line hint'), depth);
        row.append(t('more', { n: got.more }));
        list.append(row);
      }
    }

    // ---------- The tree's menu ----------

    let menu = null; // { dom, row } of the menu open
    let naming = null; // the name being typed in the tree: { dir, isDir, input } for a new one, plus { item, path } to rename

    // item: { path, name, dir } of the row, or null for the office's folder.
    function menuItems(item) {
      const path = item?.path ?? '';
      const folder = !item || item.dir ? path : dirOf(path);
      const here = !ext.remote; // in a browser, these would open on the computer
      const full = path ? `${cwd}/${path}` : cwd;
      return [
        // false: not for this one; null: a line between groups.
        !!item && !item.dir && [t('menu.open'), () => navigate(path)],
        here && !!item && !item.dir && [t('openDefault'), () => ext.invoke('openPath', cwd, path)],
        here && [t('reveal'), () => ext.invoke('reveal', cwd, path)],
        null,
        [t('menu.newFile'), () => startNaming({ dir: folder, isDir: false })],
        [t('menu.newFolder'), () => startNaming({ dir: folder, isDir: true })],
        null,
        [t('menu.copyPath'), () => copyText(cwd.includes('\\') ? full.replace(/\//g, '\\') : full)],
        !!item && [t('menu.copyRelative'), () => copyText(path)],
        null,
        !!item && [t('menu.rename'), () => startNaming({ dir: dirOf(path), isDir: item.dir, item, path })],
        !!item && !item.dir && [t('menu.duplicate'), () => duplicate(path)],
        !!item && [t('menu.trash'), () => trash(item), 'danger'],
      ];
    }

    function openMenu(e, item, row = null) {
      e.preventDefault();
      e.stopPropagation();
      closeMenu();
      if (!cwd || info?.missing || naming) return;
      const dom = el('div', 'menu cd-menu');
      dom.setAttribute('role', 'menu');
      let gap = false; // a line only between two groups that have something
      for (const entry of menuItems(item)) {
        if (entry === null) gap = !!dom.childElementCount;
        if (!entry) continue;
        if (gap) dom.append(el('div', 'menu-sep'));
        gap = false;
        const [text, run, cls = ''] = entry;
        const b = button(cls, text, () => {
          closeMenu();
          run();
        });
        b.setAttribute('role', 'menuitem');
        dom.append(b);
      }
      dom.addEventListener('contextmenu', (ev) => ev.preventDefault());
      dom.addEventListener('keydown', (ev) => {
        const items = [...dom.querySelectorAll('button')];
        const at = items.indexOf(document.activeElement);
        if (ev.key === 'Tab') closeMenu(); // Esc: the view's escape()
        else if (ev.key === 'ArrowDown') items[(at + 1) % items.length].focus();
        else if (ev.key === 'ArrowUp') items[(at <= 0 ? items.length : at) - 1].focus();
        else return;
        ev.preventDefault();
        ev.stopPropagation();
      });
      document.body.append(dom);
      // From the keyboard the event has no place of its own: under the row.
      const box = row?.getBoundingClientRect();
      const [x, y] = e.clientX || e.clientY || !box ? [e.clientX, e.clientY] : [box.left + 24, box.bottom];
      dom.style.left = `${Math.max(4, Math.min(x, innerWidth - dom.offsetWidth - 4))}px`;
      dom.style.top = `${Math.max(4, Math.min(y, innerHeight - dom.offsetHeight - 4))}px`;
      row?.classList.add('cd-menu-on');
      menu = { dom, row };
      document.addEventListener('pointerdown', menuOutside, true);
      document.addEventListener('wheel', menuOutside, true);
      window.addEventListener('blur', closeMenu);
      window.addEventListener('resize', closeMenu);
      dom.querySelector('button').focus();
    }

    function menuOutside(e) {
      if (!menu?.dom.contains(e.target)) closeMenu();
    }

    function closeMenu() {
      if (!menu) return;
      menu.dom.remove();
      menu.row?.classList.remove('cd-menu-on');
      menu = null;
      document.removeEventListener('pointerdown', menuOutside, true);
      document.removeEventListener('wheel', menuOutside, true);
      window.removeEventListener('blur', closeMenu);
      window.removeEventListener('resize', closeMenu);
    }

    async function copyText(text) {
      try {
        await navigator.clipboard.writeText(text);
        toast(t('menu.copied'), 'ok');
      } catch {
        toast(t('menu.copyFailed'), 'error');
      }
    }

    function changeFailed(error, file) {
      const key = { exists: 'menu.exists', badName: 'menu.badName', trash: 'menu.trashFailed', intoItself: 'move.intoItself', notFound: 'notFound', readOnly: 'menu.readOnly' }[error] || 'menu.failed';
      toast(t(key, { file }), 'error');
    }

    // A field in the tree, where the new name goes. Enter or leaving it takes the name, Esc drops it.
    async function startNaming(what) {
      const id = shown;
      if (!what.item && what.dir) {
        expandTo(what.dir, true);
        await loadDir(what.dir);
        if (id !== shown || !body) return;
      }
      const input = el('input', 'cd-name');
      input.type = 'text';
      input.spellcheck = false;
      input.autocomplete = 'off';
      input.value = what.item?.name || '';
      input.setAttribute('aria-label', t(what.item ? 'menu.rename' : what.isDir ? 'menu.newFolder' : 'menu.newFile'));
      const mine = (naming = { ...what, input });
      input.addEventListener('keydown', (e) => {
        if (e.isComposing) return;
        e.stopPropagation(); // the app's shortcuts
        if (e.key !== 'Enter') return; // Esc: the view's escape()
        e.preventDefault();
        finishNaming(mine);
      });
      // Still the focused element: it was the window that lost the focus.
      input.addEventListener('blur', () => document.activeElement !== input && input.isConnected && finishNaming(mine));
      ext.side.rerender();
    }

    function nameRow(depth) {
      const row = treeRow(el('div', 'cd-line cd-naming'), depth);
      const { input, isDir, item } = naming;
      const icon = () => (isDir ? folderIcon(false) : fileIcon(input.value || 'x'));
      let shownIcon = icon();
      input.oninput = () => {
        const next = icon();
        shownIcon.replaceWith(next);
        shownIcon = next;
      };
      const twisty = el('span', 'cd-twisty');
      if (isDir) twisty.append(codicon(item && open.has(naming.path) ? 'chevron-down' : 'chevron-right'));
      row.append(twisty, shownIcon, input);
      return row;
    }

    function focusNaming() {
      const { input, item, isDir } = naming;
      // After the app puts the side bar's scroll back.
      requestAnimationFrame(() => {
        if (naming?.input !== input) return;
        input.focus();
        input.scrollIntoView({ block: 'nearest' });
        // A file's name without its extension, as in VS Code.
        const dot = item && !isDir ? input.value.lastIndexOf('.') : 0;
        input.setSelectionRange(0, dot > 0 ? dot : input.value.length);
      });
    }

    function cancelNaming() {
      naming = null;
      ext.side.rerender();
    }

    async function finishNaming(what) {
      if (naming !== what) return; // Enter already took it
      const name = what.input.value.trim();
      const id = shown;
      cancelNaming();
      if (!name || name === what.item?.name) return;
      const got = await (what.item ? ext.invoke('rename', cwd, what.path, name) : ext.invoke('create', cwd, what.dir, name, what.isDir)).catch(() => ({ error: 'failed' }));
      if (id !== shown || !body) return;
      if (got.error) return changeFailed(got.error, name);
      if (what.item) await movedInTree(what.path, got.rel);
      await loadDir(what.dir, true);
      if (id !== shown || !body) return;
      if (what.item) return;
      if (what.isDir) return revealInTree(got.rel);
      await navigate(got.rel);
      editNow(got.rel);
    }

    // Straight to typing, Markdown too (it would open rendered, and it is empty).
    function editNow(rel) {
      const tab = activeTab();
      if (tab?.rel !== rel || tab.kind !== 'text') return;
      if (tab.mode !== 'edit') toggleMode();
      view?.focus();
    }

    const isIn = (rel, dir) => rel === dir || rel.startsWith(`${dir}/`);

    // from (a file, or a folder with all it has) is now called to: the tabs follow it, with their
    // unsaved text.
    async function movedInTree(from, to) {
      const moved = (rel) => (rel != null && isIn(rel, from) ? to + rel.slice(from.length) : rel);
      stashView();
      const hit = active != null && isIn(active, from);
      for (const tab of tabs) {
        if (!isIn(tab.rel, from)) continue;
        const before = tab.rel;
        tab.rel = moved(before);
        if (!tab.loaded || baseName(before) === baseName(tab.rel)) continue;
        // Another extension can be another language, or not be text anymore.
        if (viewTab === tab) viewTab = null;
        if (tab.dirty) {
          if (langKey(before) !== langKey(tab.rel)) tab.state = makeState(tab.rel, tab.state.doc.toString());
          if (!isMarkdown(tab.rel)) tab.mode = 'edit';
        } else {
          tab.loaded = false;
          if (isMarkdown(before) !== isMarkdown(tab.rel)) tab.mode = undefined;
        }
      }
      const kept = drafts.get(cwd);
      if (kept) drafts.set(cwd, new Map([...kept].map(([rel, d]) => [moved(rel), d])));
      active = moved(active);
      back = back.map(moved);
      ahead = ahead.map(moved);
      open = new Set([...open].map(moved));
      for (const rel of [...dirs.keys()]) if (isIn(rel, from)) dirs.delete(rel);
      if (info) info.repos = info.repos.map(moved);
      if (hit) return activate(active, { push: false });
      drawTabs();
      saveSession();
    }

    async function duplicate(rel) {
      const id = shown;
      const got = await ext.invoke('duplicate', cwd, rel).catch(() => ({ error: 'failed' }));
      if (id !== shown || !body) return;
      if (got.error) return changeFailed(got.error, baseName(rel));
      await loadDir(dirOf(rel), true);
      if (id === shown && body) navigate(got.rel);
    }

    async function trash({ path: rel, name, dir }) {
      const id = shown;
      stashView();
      const unsaved = tabs.some((x) => x.dirty && isIn(x.rel, rel)) || [...(drafts.get(cwd)?.keys() || [])].some((x) => isIn(x, rel));
      const ask = t(dir ? 'menu.trashFolder' : 'menu.trashFile', { file: name });
      if (!(await ext.ui.confirm(unsaved ? `${ask}\n\n${t('menu.trashUnsaved')}` : ask))) return;
      const got = await ext.invoke('trash', cwd, rel).catch(() => ({ error: 'failed' }));
      if (id !== shown || !body) return;
      if (got.error) return changeFailed(got.error === 'failed' ? 'trash' : got.error, name);
      const at = tabs.findIndex((x) => x.rel === active);
      const gone = (x) => isIn(x, rel);
      const next = active != null && gone(active) ? tabs.slice(at).find((x) => !gone(x.rel)) || tabs.slice(0, at).reverse().find((x) => !gone(x.rel)) : null;
      tabs = tabs.filter((x) => !gone(x.rel));
      back = back.filter((x) => !gone(x));
      ahead = ahead.filter((x) => !gone(x));
      for (const x of [...(drafts.get(cwd)?.keys() || [])]) if (gone(x)) drafts.get(cwd).delete(x);
      for (const x of [...dirs.keys()]) if (gone(x)) dirs.delete(x);
      for (const x of [...open]) if (gone(x)) open.delete(x);
      if (info) info.repos = info.repos.filter((x) => !gone(x));
      if (active != null && gone(active)) {
        active = null;
        if (next) await activate(next.rel, { push: false });
        else drawEmpty();
      } else drawTabs();
      saveSession();
      loadDir(dirOf(rel), true);
    }

    // ---------- Dragging in the tree ----------
    // A row dropped on a folder goes into it; on a file, next to it; on the empty space, to the
    // office's folder. The tree can be drawn again in the middle of it (a folder unfolds), so the
    // events are the list's, and dragend may never come: the type tells our own drags.

    const DRAG_TYPE = 'application/x-mini-office-code';
    const UNFOLD_WAIT = 700; // over a closed folder
    let dragged = null; // rel of what is being dragged
    let unfoldTimer = null;

    function dropsOn(list) {
      list.addEventListener('dragstart', (e) => {
        const row = e.target.closest?.('.cd-row');
        if (!row) return;
        closeMenu();
        dragged = row.title;
        e.dataTransfer.setData(DRAG_TYPE, dragged);
        e.dataTransfer.effectAllowed = 'move';
      });
      list.addEventListener('dragover', (e) => {
        if (!ourDrag(e)) return;
        const row = e.target.closest?.('.cd-row');
        const dir = folderUnder(row);
        const ok = dir !== dirOf(dragged) && !isIn(dir, dragged);
        markDrop(list, ok ? dir : null);
        waitUnfold(row);
        if (!ok) return;
        e.preventDefault(); // it can drop here
        e.dataTransfer.dropEffect = 'move';
      });
      list.addEventListener('dragleave', (e) => {
        if (!list.contains(e.relatedTarget)) endHover(list);
      });
      list.addEventListener('dragend', () => {
        endHover(list);
        dragged = null;
      });
      list.addEventListener('drop', (e) => {
        if (!ourDrag(e)) return;
        e.preventDefault();
        e.stopPropagation();
        const from = dragged;
        const dir = folderUnder(e.target.closest?.('.cd-row'));
        endHover(list);
        dragged = null;
        if (dir !== dirOf(from) && !isIn(dir, from)) moveTo(from, dir);
      });
    }

    const ourDrag = (e) => dragged != null && e.dataTransfer.types.includes(DRAG_TYPE);
    const isFolderRow = (row) => row.hasAttribute('aria-expanded');
    const folderUnder = (row) => (!row ? '' : isFolderRow(row) ? row.title : dirOf(row.title));

    // Marks the folder it would go to, with everything in it.
    function markDrop(list, dir) {
      list.classList.toggle('cd-drop', dir === '');
      for (const r of list.querySelectorAll('.cd-row')) r.classList.toggle('cd-drop', !!dir && isIn(r.title, dir));
    }

    function waitUnfold(row) {
      const rel = row && isFolderRow(row) && !open.has(row.title) && row.title !== dragged ? row.title : null;
      if (waitUnfold.rel === rel) return;
      clearTimeout(unfoldTimer);
      waitUnfold.rel = rel;
      if (rel == null) return;
      unfoldTimer = setTimeout(() => {
        waitUnfold.rel = null;
        if (!body || open.has(rel)) return;
        open.add(rel);
        ext.side.rerender();
      }, UNFOLD_WAIT);
    }

    function endHover(list) {
      clearTimeout(unfoldTimer);
      waitUnfold.rel = null;
      markDrop(list, null);
    }

    async function moveTo(from, dir, undo = false) {
      const id = shown;
      const name = baseName(from);
      const got = await ext.invoke('move', cwd, from, dir).catch(() => ({ error: 'failed' }));
      if (id !== shown || !body) return;
      if (got.error) return changeFailed(got.error, name);
      await movedInTree(from, got.rel);
      await Promise.all([loadDir(dirOf(from), true), loadDir(dir, true)]);
      if (undo || id !== shown || !body || typeof ext.ui.toast !== 'function') return;
      ext.ui.toast({
        text: t('move.done', { file: name, folder: dir || officeName(cwd) }),
        tone: 'ok',
        // Only while this office is on the screen: the paths are of this one.
        actions: [{ label: t('move.undo'), run: () => id === shown && body && moveTo(got.rel, dirOf(from), true) }],
      });
    }

    // ---------- Search in every file ----------
    // VS Code's search, in the side bar in place of the tree. main.js reads the files; a match
    // opens its file with the text selected.

    const SEARCH_WAIT = 250; // after the last key typed
    const searchKey = crypto.randomUUID(); // this window, for main.js: a new search stops its last one
    const searchOn = { caseSensitive: false, wholeWord: false, regexp: false };
    let sideMode = 'files'; // or 'search'
    let searchUi = null; // { dom, input, box, options, status, list }, made the first time
    let searchGot = null; // what main.js answered: { files, more, slow } or { error }
    let searchTimer = null;
    let searchRun = 0;
    const searchClosed = new Set(); // files folded in the results

    function searchPanel() {
      if (searchUi) return searchUi;
      const dom = el('div', 'cd-search');
      const form = el('div', 'cd-search-form');
      const box = el('div', 'cd-find-box');
      const input = el('input');
      input.type = 'text';
      input.spellcheck = false;
      input.autocomplete = 'off';
      box.append(input);
      const options = {};
      const option = (key, icon) => {
        const b = iconButton('cd-find-opt', icon, '', () => {
          searchOn[key] = !searchOn[key];
          labelSearch();
          runSearch();
        });
        options[key] = b;
        box.append(b);
      };
      option('caseSensitive', 'case-sensitive');
      option('wholeWord', 'whole-word');
      option('regexp', 'regex');
      form.append(box);
      const status = el('div', 'cd-search-status');
      status.setAttribute('role', 'status');
      const list = el('div', 'cd-tree');
      list.setAttribute('role', 'tree');
      const head = el('div', 'cd-side-head');
      const top = el('div', 'cd-search-top');
      top.append(head, form, status);
      dom.append(top, list);

      input.addEventListener('input', () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(runSearch, SEARCH_WAIT);
      });
      dom.addEventListener('keydown', (e) => {
        if (e.isComposing) return;
        const combo = e.altKey && !e.shiftKey && (MAC ? e.metaKey && !e.ctrlKey : !e.ctrlKey && !e.metaKey);
        const hit = combo && { KeyC: options.caseSensitive, KeyW: options.wholeWord, KeyR: options.regexp }[e.code];
        if (hit) hit.click();
        else if (e.key === 'Enter' && e.target === input) runSearch();
        else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          const rows = [...list.querySelectorAll('.cd-row')];
          const at = rows.indexOf(e.target);
          if (at < 0 && e.target !== input) return;
          if (e.key === 'ArrowUp' && at <= 0) input.focus();
          else rows[at + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
        } else return;
        e.preventDefault();
        e.stopPropagation();
      });
      searchUi = { dom, head, input, box, options, status, list };
      return searchUi;
    }

    // The texts and the state of the buttons (the language can change while the app is open).
    function labelSearch() {
      const { head, input, options } = searchPanel();
      const name = el('span', 'cd-side-office', t('find.title', { office: officeName(cwd) }));
      name.title = ext.ui.tildify?.(cwd) || cwd || '';
      head.replaceChildren(
        name,
        iconButton('cd-side-btn', 'refresh', t('find.again'), runSearch),
        iconButton('cd-side-btn', 'collapse-all', t('find.collapse'), () => {
          for (const f of searchGot?.files || []) searchClosed.add(f.rel);
          drawSearch();
        }),
        iconButton('cd-side-btn cd-side-stay', 'close', `${t('find.close')} (Esc)`, showFiles),
      );
      input.placeholder = t('find.placeholder');
      input.setAttribute('aria-label', t('find.placeholder'));
      const titles = {
        caseSensitive: t('search.matchCase') + (MAC ? ' (⌥⌘C)' : ' (Alt+C)'),
        wholeWord: t('search.byWord') + (MAC ? ' (⌥⌘W)' : ' (Alt+W)'),
        regexp: t('search.regexp') + (MAC ? ' (⌥⌘R)' : ' (Alt+R)'),
      };
      for (const [key, b] of Object.entries(options)) {
        b.title = titles[key];
        b.setAttribute('aria-label', titles[key]);
        b.setAttribute('aria-pressed', searchOn[key]);
        b.classList.toggle('on', searchOn[key]);
      }
    }

    // Shows the search, looking for the text selected in the editor (if any).
    function showSearch() {
      if (!body) return;
      const main = view?.hasFocus ? view.state.selection.main : null;
      const picked = main && !main.empty ? view.state.sliceDoc(main.from, main.to) : '';
      const { dom, input } = searchPanel();
      sideMode = 'search';
      if (!ext.side.isShown()) ext.view.open();
      if (!dom.isConnected) ext.side.rerender();
      if (picked && !picked.includes('\n')) {
        input.value = searchOn.regexp ? picked.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&') : picked;
        runSearch();
      } else if (input.value && !searchGot) runSearch();
      input.focus();
      input.select();
    }

    function showFiles() {
      dropSearch();
      sideMode = 'files';
      searchUi?.dom.remove(); // the side bar keeps the search while it is there
      ext.side.rerender();
    }

    // Forgets the results (not the text) and stops the search going on.
    function dropSearch() {
      clearTimeout(searchTimer);
      if (searchRun && searchUi?.dom.classList.contains('busy')) ext.invoke('stopSearch', searchKey).catch(() => {});
      searchRun++;
      searchGot = null;
      searchClosed.clear();
      searchUi?.dom.classList.remove('busy');
      searchUi?.list.replaceChildren();
    }

    // The text typed and not saved, searched in place of what is on the disk.
    function unsavedTexts() {
      stashView();
      const out = {};
      for (const [rel, draft] of drafts.get(cwd) || []) out[rel] = draft.text;
      for (const tab of tabs) if (tab.kind === 'text' && tab.dirty) out[tab.rel] = tab.state.doc.toString();
      return out;
    }

    async function runSearch() {
      clearTimeout(searchTimer);
      if (!cwd || info?.missing || sideMode !== 'search') return;
      const { dom, input } = searchPanel();
      if (!input.value) {
        dropSearch();
        return drawSearch();
      }
      const run = ++searchRun;
      dom.classList.add('busy');
      drawStatus();
      const got = await ext
        .invoke('search', cwd, { text: input.value, ...searchOn }, { key: searchKey, unsaved: unsavedTexts() })
        .catch(() => ({ error: 'failed' }));
      if (run !== searchRun || !body) return;
      dom.classList.remove('busy');
      searchGot = got;
      drawSearch();
    }

    function drawStatus() {
      const { dom, input, box, status } = searchPanel();
      const bad = searchGot?.error === 'badRegexp';
      box.classList.toggle('invalid', bad);
      status.classList.toggle('bad', !!searchGot?.error);
      if (!input.value) return void (status.textContent = '');
      if (!searchGot) return void (status.textContent = dom.classList.contains('busy') ? t('find.searching') : '');
      if (searchGot.error) return void (status.textContent = t(bad ? 'search.badRegexp' : 'find.failed'));
      const files = searchGot.files?.length || 0;
      const n = (searchGot.files || []).reduce((sum, f) => sum + f.matches.length, 0);
      const lines = [n ? t('find.count', { n, files }) : t('search.none')];
      if (searchGot.slow) lines.push(t('find.slow'));
      else if (searchGot.more) lines.push(t('find.more'));
      status.textContent = lines.join(' ');
    }

    function drawSearch() {
      const { list } = searchPanel();
      // Drawing again keeps the row with the focus.
      const focused = list.contains(document.activeElement) ? document.activeElement.dataset.key : null;
      drawStatus();
      list.replaceChildren();
      for (const file of searchGot?.files || []) {
        const isOpen = !searchClosed.has(file.rel);
        const head = treeRow(
          button('side-item cd-line cd-row', '', () => {
            if (isOpen) searchClosed.add(file.rel);
            else searchClosed.delete(file.rel);
            drawSearch();
          }),
          0,
        );
        head.title = file.rel;
        head.dataset.key = file.rel;
        head.setAttribute('role', 'treeitem');
        head.setAttribute('aria-level', 1);
        head.setAttribute('aria-expanded', isOpen);
        const twisty = el('span', 'cd-twisty');
        twisty.append(codicon(isOpen ? 'chevron-down' : 'chevron-right'));
        const names = el('span', 'side-item-label', baseName(file.rel));
        names.append(el('span', 'cd-hit-dir', dirOf(file.rel)));
        head.append(twisty, fileIcon(file.rel), names, el('span', 'side-item-count', String(file.matches.length)));
        list.append(head);
        if (!isOpen) continue;
        for (const m of file.matches) {
          const row = treeRow(button('side-item cd-line cd-row cd-hit', '', () => openMatch(file.rel, m)), 1);
          row.title = `${file.rel}:${m.line}`;
          row.dataset.key = `${file.rel}:${m.line}:${m.col}`;
          row.setAttribute('role', 'treeitem');
          row.setAttribute('aria-level', 2);
          const text = el('span', 'side-item-label');
          text.append(m.before, el('mark', '', m.text), m.after);
          row.append(text, el('span', 'cd-hit-line', String(m.line)));
          list.append(row);
        }
      }
      if (focused) [...list.children].find((r) => r.dataset.key === focused)?.focus();
    }

    // Opens the file at the match, in the editor (Markdown too, which would open rendered).
    async function openMatch(rel, m) {
      await navigate(rel);
      const tab = activeTab();
      if (tab?.rel !== rel || tab.kind !== 'text' || !body) return;
      if (tab.mode !== 'edit') {
        tab.mode = 'edit';
        drawBar();
        await showTab(tab);
      }
      // After showTab puts the tab's scroll back.
      requestAnimationFrame(() => {
        if (!view || viewTab !== tab) return;
        const { doc } = view.state;
        const line = doc.line(Math.min(m.line, doc.lines)); // the file can be shorter by now
        const from = Math.min(line.from + m.col, line.to);
        const to = Math.min(from + m.length, line.to);
        view.dispatch({ selection: { anchor: from, head: to }, effects: lib.cm.EditorView.scrollIntoView(from, { y: 'center' }) });
        view.focus();
      });
    }

    // ⇧⌘F, from anywhere while the screen is open (the side bar is outside of it).
    function onKey(e) {
      const mod = MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (!mod || !e.shiftKey || e.altKey || e.code !== 'KeyF' || document.querySelector('.modal:not(.hidden)')) return;
      e.preventDefault();
      e.stopPropagation();
      showSearch();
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
      document.removeEventListener('keydown', onKey, true);
      sideMode = 'files';
      unloadLib();
      unloadIcons();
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
          document.addEventListener('keydown', onKey, true);
          loadOffice();
        }
      },
      keep: () => !!body,
      leave: teardown,
      // Esc closes the tree's menu or drops the name being typed. In the search of every file it
      // goes back to the tree. Else it first closes the
      // suggestions, then the search panel, then leaves the editor; the next one closes the screen.
      escape() {
        if (menu) {
          const { row } = menu;
          closeMenu();
          if (row?.isConnected) row.focus();
          return true;
        }
        if (naming) {
          cancelNaming();
          return true;
        }
        if (sideMode === 'search' && searchUi.dom.contains(document.activeElement)) {
          showFiles();
          view?.focus();
          return true;
        }
        if (!view) return false;
        if (lib?.cm.completionStatus(view.state)) {
          lib.cm.closeCompletion(view);
          return true;
        }
        if (lib?.cm.searchPanelOpen(view.state)) {
          closeFind(view);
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
    // Repainting would take the focus off the search and its results (it draws itself) and off a name
    // being typed.
    ext.side.set({ render: renderSide, keep: () => (sideMode === 'search' ? !!searchUi?.dom.isConnected : !!naming?.input.isConnected) });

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
      return [
        { icon: '⌨', label: t('palette', { office: officeName(c) }), run: () => ext.view.open() },
        {
          icon: '🔍',
          label: t('palette.find', { office: officeName(c) }),
          run() {
            ext.view.open();
            showSearch();
          },
        },
      ];
    });

    return teardown;
  });
})();
