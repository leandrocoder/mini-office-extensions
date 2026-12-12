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

  // ---------- The editor ----------
  // A plain text box. Save writes the file; when it changed on the computer since you opened it,
  // it asks before writing over it.

  async function renderEdit(ext) {
    const { el, fill, root } = ext;
    const rel = ext.params.rel || '';
    const key = draftKey(ext, rel);
    ext.setTitle(baseName(rel));
    ext.action(null);
    fill(root, ext.spinner());

    let file;
    try {
      file = await readFile(ext, rel);
    } catch (err) {
      return ext.live() && fill(root, ext.empty(ext.errorText(err)));
    }
    if (!ext.live()) return;
    if (file?.text == null) return fill(root, ext.empty(ext.t(file?.error === 'tooBig' ? 'phone.tooBig' : file?.binary ? 'phone.binary' : 'phone.gone')));

    const draft = drafts.get(key);
    const base = draft || { text: file.text, mtime: file.mtime, crlf: file.crlf };
    const text = el('textarea', { class: 'cdp-editor', spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', wrap: 'off' });
    text.value = draft ? draft.text : file.text;
    const status = el('div', { class: 'muted cdp-status' });
    let saved = file.text; // what the file has, as far as this screen knows
    let mtime = base.mtime;

    const dirty = () => text.value !== saved;
    const paintStatus = () => {
      status.textContent = dirty() ? ext.t('phone.unsaved') : '';
      saveBtn.disabled = !dirty();
    };
    // A draft that matches the file again is not a draft.
    const keep = () => (dirty() ? drafts.set(key, { text: text.value, mtime, crlf: base.crlf }) : drafts.delete(key));

    async function save(force = false) {
      saveBtn.disabled = true;
      const out = base.crlf ? text.value.replace(/\n/g, '\r\n') : text.value;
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
      saved = text.value;
      mtime = res.mtime;
      drafts.delete(key);
      ext.toast(ext.t('phone.saved'));
      paintStatus();
    }

    const saveBtn = el('button', { type: 'button', class: 'primary', text: ext.t('phone.save'), onclick: () => save() });
    const discard = el('button', {
      type: 'button',
      text: ext.t('phone.discard'),
      onclick: () => {
        if (dirty() && !ext.confirm(ext.t('phone.discardConfirm'))) return;
        text.value = saved = file.text;
        mtime = file.mtime;
        drafts.delete(key);
        paintStatus();
        ext.back();
      },
    });
    text.addEventListener('input', () => {
      keep();
      paintStatus();
    });
    ext.onLeave(keep);
    fill(root, el('div', { class: 'muted cdp-path', text: rel }), el('div', { class: 'cdp-edit' }, text, status, el('div', { class: 'cdp-buttons' }, discard, saveBtn)));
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
