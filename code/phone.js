// The office's files on the phone: the folders one screen at a time, a file shown (code with line
// numbers, Markdown rendered, pictures) and a plain editor that saves when you tap Save. Talks to
// main.js through ext.call ('list', 'read', 'write', 'image', 'scan'), the same calls as the
// window. Text you did not save stays here while the page is open, so you can look at another file
// and come back to it.
/* global MiniOfficePhone */
(() => {
  const drafts = new Map(); // `${cwd}\n${rel}` -> { text, mtime, crlf }
  const draftKey = (ext, rel) => `${ext.office}\n${rel}`;
  const showIgnored = { on: false };

  const baseName = (rel) => rel.split('/').pop() || rel;
  const dirName = (rel) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');
  const isMarkdown = (rel) => /\.(md|markdown|mdx)$/i.test(rel) || /^readme$/i.test(baseName(rel));

  // A path inside the office from a link in a file at `from`: null when it leaves the office.
  function resolve(from, href) {
    const target = href.split('#')[0].split('?')[0];
    if (!target) return null;
    const parts = target.startsWith('/') ? [] : dirName(from).split('/').filter(Boolean);
    for (const bit of decodeURIComponent(target).split('/')) {
      if (!bit || bit === '.') continue;
      if (bit === '..') {
        if (!parts.length) return null;
        parts.pop();
      } else parts.push(bit);
    }
    return parts.join('/');
  }

  let linkCtx = null; // { ext, from } while a Markdown file renders

  function link(el, href, label, inline) {
    const text = inline(el, label);
    if (/^(https?:|mailto:)/i.test(href)) return el('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);
    const ctx = linkCtx;
    if (href.startsWith('#') || /^[a-z][\w+.-]*:/i.test(href) || !ctx) return el('span', {}, text);
    const rel = resolve(ctx.from, href);
    if (rel == null) return el('span', {}, text);
    return el('a', { href: '#', onclick: (e) => (e.preventDefault(), ctx.ext.go('file', { rel })) }, text);
  }

  // ---------- Markdown, built as DOM (no HTML from the file reaches the page) ----------
  // The same renderer as the Notes phone screen, with links to the office's files.

  function inline(el, text) {
    const out = [];
    const re = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(~~[^~\n]+~~)|(\*[^*\n]+\*|_[^_\n]+_)|(\[[^\]\n]+\]\(([^)\s]+)\))/g;
    let last = 0;
    for (const m of text.matchAll(re)) {
      if (m.index > last) out.push(text.slice(last, m.index));
      const bit = m[0];
      if (m[1]) out.push(el('code', { text: bit.slice(1, -1) }));
      else if (m[2]) out.push(el('strong', {}, inline(el, bit.slice(2, -2))));
      else if (m[3]) out.push(el('s', {}, inline(el, bit.slice(2, -2))));
      else if (m[4]) out.push(el('em', {}, inline(el, bit.slice(1, -1))));
      else out.push(link(el, m[6], bit.slice(1, bit.indexOf('](')), inline));
      last = m.index + bit.length;
    }
    if (last < text.length) out.push(text.slice(last));
    return out;
  }

  const cells = (line) =>
    line
      .trim()
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((c) => c.trim());

  function markdown(el, text) {
    const lines = String(text || '').split('\n');
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) {
        i++;
        continue;
      }
      const fence = line.match(/^\s*```/);
      if (fence) {
        const code = [];
        i++;
        while (i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i++]);
        i++;
        out.push(el('pre', {}, el('code', { text: code.join('\n') })));
        continue;
      }
      const head = line.match(/^(#{1,6})\s+(.*)$/);
      if (head) {
        out.push(el(`h${Math.min(6, head[1].length + 1)}`, {}, inline(el, head[2])));
        i++;
        continue;
      }
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
        out.push(el('hr'));
        i++;
        continue;
      }
      if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1] || '')) {
        const header = cells(line);
        i += 2;
        const rows = [];
        while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(cells(lines[i++]));
        out.push(
          el(
            'div',
            { class: 'cdp-table' },
            el('table', {}, el('thead', {}, el('tr', {}, header.map((c) => el('th', {}, inline(el, c))))), el('tbody', {}, rows.map((r) => el('tr', {}, header.map((_, j) => el('td', {}, inline(el, r[j] || ''))))))),
          ),
        );
        continue;
      }
      if (/^\s*>/.test(line)) {
        const quote = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) quote.push(lines[i++].replace(/^\s*>\s?/, ''));
        out.push(el('blockquote', {}, markdown(el, quote.join('\n'))));
        continue;
      }
      const item = /^\s*([-*+]|\d+[.)])\s+/;
      if (item.test(line)) {
        const ordered = /^\s*\d/.test(line);
        const items = [];
        while (i < lines.length && item.test(lines[i])) {
          const body = lines[i++].replace(item, '');
          const task = body.match(/^\[([ xX])\]\s+(.*)$/);
          items.push(
            task
              ? el('li', { class: 'task' }, el('input', { type: 'checkbox', disabled: true, checked: task[1] !== ' ' }), ' ', inline(el, task[2]))
              : el('li', {}, inline(el, body)),
          );
        }
        out.push(el(ordered ? 'ol' : 'ul', {}, items));
        continue;
      }
      const para = [];
      while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|\s*```|\s*>|\s*([-*+]|\d+[.)])\s+|\s*\|)/.test(lines[i])) para.push(lines[i++].trim());
      if (!para.length) para.push(lines[i++].trim());
      // Lines of a paragraph wrap together, like on GitHub.
      out.push(el('p', {}, inline(el, para.join(' '))));
    }
    return out;
  }

  // ---------- A folder ----------

  async function renderDir(ext) {
    const { el, fill, root } = ext;
    const rel = ext.params.rel || '';
    ext.setTitle(rel ? baseName(rel) : ext.officeName());
    const list = el('div', { class: 'cdp-list' });
    const toggle = () => {
      showIgnored.on = !showIgnored.on;
      ext.replace(ext.view, ext.params);
    };
    ext.action({ label: showIgnored.on ? ext.t('phone.hideIgnored') : ext.t('phone.showIgnored'), icon: '◐', onclick: toggle });

    const load = async () => {
      let got;
      try {
        got = await ext.call('list', ext.office, rel);
      } catch (err) {
        return ext.live() && fill(list, ext.empty(ext.errorText(err)));
      }
      if (!ext.live()) return;
      if (got?.error) return fill(list, ext.empty(ext.t('phone.gone')));
      const items = got.items.filter((x) => showIgnored.on || !x.ignored);
      const at = (name) => (rel ? `${rel}/${name}` : name);
      const rows = items.map((x) =>
        el(
          'button',
          {
            type: 'button',
            class: `cdp-row${x.ignored ? ' ignored' : ''}${x.dir ? ' dir' : ''}`,
            onclick: () => ext.go(x.dir ? 'dir' : 'file', { rel: at(x.name) }),
          },
          el('span', { class: 'cdp-icon', text: x.repo ? '📦' : x.dir ? '📁' : fileIcon(x.name) }),
          el('span', { class: 'cdp-name', text: x.name }),
          drafts.has(draftKey(ext, at(x.name))) ? el('span', { class: 'cdp-dot', title: ext.t('phone.unsaved') }) : null,
          x.dir ? el('span', { class: 'cdp-chev', text: '›' }) : null,
        ),
      );
      if (got.more) rows.push(el('p', { class: 'muted cdp-more', text: ext.t('phone.more', { n: got.more }) }));
      fill(list, rows.length ? rows : ext.empty(ext.t('phone.emptyDir')));
    };
    fill(root, rel ? el('div', { class: 'muted cdp-path', text: rel }) : null, list);
    fill(list, ext.spinner());
    ext.on('connected', load);
    await load();
  }

  function fileIcon(name) {
    if (/\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i.test(name)) return '🖼';
    if (/\.(md|markdown|mdx|txt|rst)$/i.test(name) || /^readme$/i.test(name)) return '📝';
    return '📄';
  }

  // ---------- A file ----------

  // colored: with the colors of the code, worked out on the computer (main.js).
  async function readFile(ext, rel, colored = false) {
    const got = await ext.call('read', ext.office, rel, { colored });
    if (got?.text != null) {
      const crlf = /\r\n/.test(got.text);
      return { ...got, crlf, text: crlf ? got.text.replace(/\r\n/g, '\n') : got.text };
    }
    return got;
  }

  async function renderFile(ext) {
    const { el, fill, root } = ext;
    const rel = ext.params.rel || '';
    ext.setTitle(baseName(rel));
    ext.action(null);
    let source = !!ext.params.source;

    const show = async () => {
      let got;
      try {
        got = await readFile(ext, rel, !(isMarkdown(rel) && !source));
      } catch (err) {
        return ext.live() && fill(root, ext.empty(ext.errorText(err)));
      }
      if (!ext.live()) return;
      if (!got || got.error === 'notFound') return fill(root, ext.empty(ext.t('phone.gone')));
      // A folder (a link to one): its README, else the folder.
      if (got.dir) return got.readme ? ext.replace('file', { rel: got.readme }) : ext.replace('dir', { rel });
      const path = el('div', { class: 'muted cdp-path', text: rel });
      if (got.image) {
        const img = el('img', { class: 'cdp-image', alt: baseName(rel) });
        fill(root, path, img);
        try {
          const src = await ext.call('image', ext.office, rel);
          if (!ext.live()) return;
          if (src) img.src = src;
          else fill(root, path, ext.empty(ext.t('phone.tooBig')));
        } catch (err) {
          if (ext.live()) fill(root, path, ext.empty(ext.errorText(err)));
        }
        return;
      }
      if (got.error === 'tooBig') return fill(root, path, ext.empty(ext.t('phone.tooBig')));
      if (got.binary || got.text == null) return fill(root, path, ext.empty(ext.t('phone.binary')));

      const draft = drafts.get(draftKey(ext, rel));
      ext.fullBleed(true); // the code runs edge to edge; the path and buttons keep their own margin
      ext.action({ label: ext.t('phone.edit'), icon: '✎', onclick: () => ext.go('edit', { rel }) });
      const parts = [path];
      if (draft) {
        parts.push(
          el(
            'button',
            { type: 'button', class: 'cdp-draft', onclick: () => ext.go('edit', { rel }) },
            el('strong', { text: ext.t('phone.unsaved') }),
            ' ',
            el('span', { text: ext.t('phone.unsavedHint') }),
          ),
        );
      }
      if (isMarkdown(rel) && !source) {
        parts.push(el('button', { type: 'button', class: 'cdp-switch', text: ext.t('phone.source'), onclick: () => ext.replace('file', { rel, source: 1 }) }));
        linkCtx = { ext, from: rel };
        try {
          parts.push(el('article', { class: 'cdp-md' }, markdown(el, got.text)));
        } finally {
          linkCtx = null;
        }
      } else {
        if (isMarkdown(rel)) parts.push(el('button', { type: 'button', class: 'cdp-switch', text: ext.t('phone.rendered'), onclick: () => ext.replace('file', { rel }) }));
        parts.push(codeBlock(el, got.text, got.colors));
      }
      fill(root, ...parts);
    };
    fill(root, ext.spinner());
    ext.on('connected', show);
    await show();
  }

  // The text with line numbers, colored like the editor on the computer (colors: [from, to,
  // class, ...] or null). Long lines scroll sideways instead of wrapping.
  function codeBlock(el, text, colors) {
    const body = text.endsWith('\n') ? text.slice(0, -1) : text;
    const nums = body
      .split('\n')
      .map((_, i) => i + 1)
      .join('\n');
    const pieces = [];
    let at = 0;
    for (let i = 0; colors && i + 2 < colors.length; i += 3) {
      const from = colors[i];
      const to = Math.min(colors[i + 1], body.length);
      if (from < at || from >= to) continue;
      if (from > at) pieces.push(body.slice(at, from));
      pieces.push(el('span', { class: `cdp-${colors[i + 2]}`, text: body.slice(from, to) }));
      at = to;
    }
    if (at < body.length) pieces.push(body.slice(at));
    return el('div', { class: 'cdp-code' }, el('pre', { class: 'cdp-nums', 'aria-hidden': 'true', text: nums }), el('pre', { class: 'cdp-text' }, pieces));
  }

  // ---------- The editor library ----------
  // The same CodeMirror as the window (vendor/editor.min.js), sent by main.js the first time and
  // kept on the phone; later it only checks the hash. Without it the editor is a plain text box.

  const LIB_KEY = 'mini-office-code-editor';
  let libLoad = null;

  function runScript(code) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
      s.onload = () => (URL.revokeObjectURL(s.src), s.remove(), resolve());
      s.onerror = () => (URL.revokeObjectURL(s.src), s.remove(), reject(new Error('editor did not run')));
      document.head.append(s);
    });
  }

  function loadLib(ext) {
    libLoad ||= (async () => {
      let kept = null;
      try {
        kept = JSON.parse(localStorage.getItem(LIB_KEY) || 'null');
      } catch {}
      const got = await ext.call('editor', kept?.hash || '');
      if (got?.error || !got?.hash) throw new Error('no editor');
      const js = got.js || (kept?.hash === got.hash ? kept.js : null);
      if (!js) throw new Error('no editor');
      if (got.js) {
        try {
          localStorage.setItem(LIB_KEY, JSON.stringify({ hash: got.hash, js: got.js }));
        } catch {
          localStorage.removeItem(LIB_KEY); // full: it downloads again next time
        }
      }
      await runScript(js);
      if (!window.MiniOfficeCode) throw new Error('no editor');
      return window.MiniOfficeCode;
    })().catch((err) => {
      libLoad = null;
      throw err;
    });
    return libLoad;
  }

  function language(cm, key) {
    const stream = (mode) => cm.StreamLanguage.define(mode);
    const langs = {
      js: () => cm.javascript(),
      jsx: () => cm.javascript({ jsx: true }),
      ts: () => cm.javascript({ typescript: true }),
      tsx: () => cm.javascript({ typescript: true, jsx: true }),
      json: () => cm.json(),
      css: () => cm.css(),
      html: () => cm.html(),
      md: () => cm.markdown(),
      py: () => cm.python(),
      xml: () => cm.xml(),
      yaml: () => cm.yaml(),
      sql: () => cm.sql(),
      rust: () => cm.rust(),
      go: () => cm.go(),
      java: () => cm.java(),
      cpp: () => cm.cpp(),
      php: () => cm.php(),
      shell: () => stream(cm.shell),
      ruby: () => stream(cm.ruby),
      swift: () => stream(cm.swift),
      toml: () => stream(cm.toml),
      docker: () => stream(cm.dockerFile),
      kotlin: () => stream(cm.kotlin),
      csharp: () => stream(cm.csharp),
      dart: () => stream(cm.dart),
      scala: () => stream(cm.scala),
      lua: () => stream(cm.lua),
      diff: () => stream(cm.diff),
      props: () => stream(cm.properties),
      ps: () => stream(cm.powerShell),
    };
    return langs[key] ? langs[key]() : [];
  }

  // The indent a file uses: tabs when its lines start with one, else 2 or 4 spaces.
  function indentOf(text) {
    const lines = text.split('\n', 400);
    if (lines.filter((l) => l.startsWith('\t')).length > lines.filter((l) => l.startsWith('  ')).length) return '\t';
    return lines.some((l) => /^ {4}\S/.test(l)) && !lines.some((l) => /^ {2}\S/.test(l)) ? '    ' : '  ';
  }

  // A CodeMirror editor in `parent`, with the colors of the file view (phone.css) and the same
  // suggestions as on the computer. Returns { get(), set(text), focus(), destroy() }.
  //
  // It lives in a shadow root: the phone page's CSP takes no <style> tags, which is where
  // CodeMirror puts its CSS on a page, while in a shadow root it uses constructed style sheets,
  // which the CSP allows. So the theme and the colors go through CodeMirror (EditorView.theme,
  // HighlightStyle), not phone.css, which does not reach inside.
  function codeEditor(cm, parent, { text, lang, onChange }) {
    const t = cm.tags;
    const colors = cm.HighlightStyle.define([
      { tag: [t.keyword, t.operatorKeyword, t.modifier, t.controlKeyword], color: 'var(--syn-keyword, #c792ea)' },
      { tag: [t.string, t.special(t.string), t.regexp], color: 'var(--syn-string, #a5d6a7)' },
      { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--syn-number, #f78c6c)' },
      { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: 'var(--syn-muted, #6b7280)', fontStyle: 'italic' },
      { tag: [t.function(t.variableName), t.function(t.propertyName)], color: 'var(--syn-function, #82aaff)' },
      { tag: [t.typeName, t.className, t.namespace], color: 'var(--syn-type, #ffcb6b)' },
      { tag: [t.propertyName, t.attributeName], color: 'var(--syn-property, #7fdbca)' },
      { tag: [t.tagName], color: 'var(--syn-tag, #f07178)' },
      { tag: [t.operator, t.punctuation, t.separator], color: 'var(--syn-muted, #a3a7b1)' },
      { tag: [t.meta, t.annotation, t.processingInstruction], color: 'var(--syn-keyword, #c3a6ff)' },
      { tag: t.heading, color: 'var(--syn-heading, #e8a07f)', fontWeight: '700' },
      { tag: [t.link, t.url], color: 'var(--syn-link, #7fb4ff)' },
      { tag: t.inserted, color: 'var(--syn-string, #8fd6a9)' },
      { tag: [t.deleted, t.invalid], color: 'var(--syn-tag, #f07178)' },
    ]);
    // 16px: iPhone zooms into smaller text fields.
    const theme = cm.EditorView.theme(
      {
        '&': { height: '100%', color: 'var(--text, #e6e8ec)', backgroundColor: 'var(--panel, #1e2024)', fontSize: '16px' },
        '&.cm-focused': { outline: 'none' },
        '.cm-scroller': { fontFamily: 'ui-monospace, Menlo, monospace', lineHeight: '1.5' },
        '.cm-content': { caretColor: 'var(--text, #e6e8ec)' },
        '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--text, #e6e8ec)' },
        '.cm-gutters': { color: 'var(--muted, #7d828d)', backgroundColor: 'var(--panel, #1e2024)', border: 'none' },
        '.cm-activeLine': { backgroundColor: 'color-mix(in srgb, var(--text, #e6e8ec) 4%, transparent)' },
        '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--text, #e6e8ec)' },
        '&.cm-focused .cm-matchingBracket': { backgroundColor: 'color-mix(in srgb, var(--text, #e6e8ec) 13%, transparent)', outline: '1px solid color-mix(in srgb, var(--text, #e6e8ec) 20%, transparent)' },
        '.cm-tooltip': { color: 'var(--text, #e6e8ec)', backgroundColor: 'var(--panel, #1e2024)', border: '1px solid var(--border, #33363d)', borderRadius: '8px' },
        '.cm-tooltip.cm-tooltip-autocomplete > ul': { fontFamily: 'ui-monospace, Menlo, monospace', fontSize: '15px', maxHeight: '12em' },
        '.cm-tooltip.cm-tooltip-autocomplete > ul > li': { padding: '6px 10px' },
        '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: 'var(--syn-selection, #3a4a6b)', color: 'var(--syn-text, #e6e8ec)' },
        '.cm-completionMatchedText': { textDecoration: 'none', color: 'var(--syn-heading, #e8a07f)' },
      },
      { dark: true },
    );
    // The words of the file as suggestions in code, without a type so a name the language
    // suggests too shows once (like renderer.js). None in Markdown and plain text.
    const words = (context) => {
      const found = cm.completeAnyWord(context);
      return found && { ...found, options: found.options.map((o) => ({ label: o.label })) };
    };
    const shadow = parent.shadowRoot || parent.attachShadow({ mode: 'open' });
    const view = new cm.EditorView({
      root: shadow,
      parent: shadow,
      state: cm.EditorState.create({
        doc: text,
        extensions: [
          cm.lineNumbers(),
          cm.highlightActiveLine(),
          cm.highlightActiveLineGutter(),
          cm.history(),
          cm.indentOnInput(),
          cm.syntaxHighlighting(colors),
          cm.bracketMatching(),
          cm.closeBrackets(),
          cm.autocompletion({ maxRenderedOptions: 30 }),
          cm.keymap.of([{ key: 'Tab', run: cm.acceptCompletion }, ...cm.completionKeymap, ...cm.closeBracketsKeymap, ...cm.defaultKeymap, ...cm.historyKeymap, cm.indentWithTab]),
          cm.EditorState.tabSize.of(4),
          cm.indentUnit.of(indentOf(text)),
          language(cm, lang),
          lang && lang !== 'md' ? cm.EditorState.languageData.of(() => [{ autocomplete: words }]) : [],
          cm.EditorView.updateListener.of((u) => u.docChanged && onChange()),
          cm.EditorView.contentAttributes.of({ autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' }),
          theme,
        ],
      }),
    });
    return {
      get: () => view.state.doc.toString(),
      set: (next) => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next } }),
      focus: () => view.focus(),
      destroy: () => view.destroy(),
    };
  }

  // The plain text box, when the editor library could not load.
  function plainEditor(el, parent, { text, onChange }) {
    const box = el('textarea', { class: 'cdp-editor', spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', wrap: 'off' });
    box.value = text;
    box.addEventListener('input', onChange);
    parent.append(box);
    return {
      get: () => box.value,
      set: (next) => (box.value = next),
      focus: () => box.focus(),
      destroy: () => box.remove(),
    };
  }

  // ---------- The editor ----------
  // Save writes the file; when it changed on the computer since you opened it, it asks before
  // writing over it.

  async function renderEdit(ext) {
    const { el, fill, root } = ext;
    const rel = ext.params.rel || '';
    const key = draftKey(ext, rel);
    ext.setTitle(baseName(rel));
    ext.action(null);
    ext.actions?.(null);
    fill(root, ext.spinner());

    let file;
    let cm = null;
    const lib = loadLib(ext).catch(() => null); // in parallel with the file
    try {
      file = await readFile(ext, rel);
    } catch (err) {
      return ext.live() && fill(root, ext.empty(ext.errorText(err)));
    }
    if (!ext.live()) return;
    if (file?.text == null) return fill(root, ext.empty(ext.t(file?.error === 'tooBig' ? 'phone.tooBig' : file?.binary ? 'phone.binary' : 'phone.gone')));
    if (!window.MiniOfficeCode) fill(root, el('div', { class: 'muted cdp-loading', text: ext.t('phone.loadingEditor') }), ext.spinner());
    cm = await lib;
    if (!ext.live()) return;

    const draft = drafts.get(key);
    const base = draft || { text: file.text, mtime: file.mtime, crlf: file.crlf };
    const status = el('div', { class: 'muted cdp-status' });
    let saved = file.text; // what the file has, as far as this screen knows
    let mtime = base.mtime;
    const host = el('div', { class: `cdp-edit-host${cm ? ' cm' : ''}` });
    let editor = null;

    const dirty = () => editor.get() !== saved;
    const paintStatus = () => {
      status.textContent = dirty() ? ext.t('phone.unsaved') : '';
      setSaveEnabled(dirty());
    };
    // A draft that matches the file again is not a draft.
    const keep = () => (dirty() ? drafts.set(key, { text: editor.get(), mtime, crlf: base.crlf }) : drafts.delete(key));
    const changed = () => {
      keep();
      paintStatus();
    };

    async function save(force = false) {
      setSaveEnabled(false);
      const text = editor.get();
      const out = base.crlf ? text.replace(/\n/g, '\r\n') : text;
      let res;
      try {
        res = await ext.call('write', ext.office, rel, out, { mtime, force });
      } catch (err) {
        ext.toast(ext.errorText(err), true);
        return paintStatus();
      }
      if (res?.conflict) {
        if (ext.confirm(ext.t('phone.conflict'))) return save(true);
        return paintStatus();
      }
      if (!res?.ok) {
        ext.toast(ext.t(res?.error === 'readOnly' ? 'phone.readOnly' : 'phone.saveFailed'), true);
        return paintStatus();
      }
      saved = text;
      mtime = res.mtime;
      drafts.delete(key);
      ext.toast(ext.t('phone.saved'));
      paintStatus();
    }

    const onDiscard = () => {
      if (dirty() && !ext.confirm(ext.t('phone.discardConfirm'))) return;
      saved = file.text;
      editor.set(file.text);
      drafts.delete(key);
      ext.back();
    };
    // Cancel and Save sit in the top bar, where Edit was (ext.actions). A Remote without it gets
    // them under the editor, as before.
    let setSaveEnabled;
    let buttons = null;
    if (typeof ext.actions === 'function') {
      ext.fullBleed(true);
      const [, saveTop] = ext.actions([
        { label: ext.t('phone.discard'), onclick: onDiscard },
        { label: ext.t('phone.save'), primary: true, disabled: true, onclick: () => save() },
      ]);
      setSaveEnabled = (on) => saveTop && (saveTop.disabled = !on);
    } else {
      const saveBtn = el('button', { type: 'button', class: 'primary', text: ext.t('phone.save'), onclick: () => save() });
      setSaveEnabled = (on) => (saveBtn.disabled = !on);
      buttons = el('div', { class: 'cdp-buttons' }, el('button', { type: 'button', text: ext.t('phone.discard'), onclick: onDiscard }), saveBtn);
    }
    fill(root, el('div', { class: 'muted cdp-path', text: rel }), el('div', { class: `cdp-edit${buttons ? '' : ' top'}` }, status, host, buttons));
    const start = { text: draft ? draft.text : file.text, lang: file.lang, onChange: changed };
    editor = cm ? codeEditor(cm, host, start) : plainEditor(el, host, start);
    // Without the buttons under it, the editor runs to the bottom of the screen.
    const fit = () => {
      if (buttons) return;
      const top = host.getBoundingClientRect().top + window.scrollY;
      host.style.height = `${Math.max(200, window.innerHeight - top)}px`;
    };
    fit();
    window.addEventListener('resize', fit);
    ext.onLeave(() => {
      window.removeEventListener('resize', fit);
      keep();
      editor.destroy();
    });
    paintStatus();
    // The file changed on the computer after this draft was written: saving will ask.
    if (draft && draft.mtime !== file.mtime) status.textContent = ext.t('phone.changedSince');
  }

  MiniOfficePhone.extension({
    render(ext) {
      if (ext.view === 'file') return renderFile(ext);
      if (ext.view === 'edit') return renderEdit(ext);
      return renderDir(ext);
    },

    async summary(ext) {
      const got = await ext.call('scan', ext.office);
      const n = got?.repos?.length || 0;
      return n ? ext.t(n === 1 ? 'phone.sumOne' : 'phone.sumMany', { n }) : '';
    },
  });
})();
