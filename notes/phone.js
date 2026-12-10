// The office's notes on the phone: the list with a search, a note shown as Markdown, and the
// editor that saves by itself. Talks to main.js through ext.call ('notes' and 'setNote').
/* global MiniOfficePhone */
(() => {
  const SAVE_MS = 800;

  const known = (ext) => ext.offices().some((o) => o.cwd === ext.office);
  const loadNotes = async (ext) => (await ext.call('notes', ext.office, known(ext)))?.notes || [];
  const firstLine = (text) => (text || '').split('\n').find((l) => l.trim()) || '';
  const noteTitle = (ext, note) => firstLine(note?.text).replace(/^#+\s*/, '').trim() || ext.t('phone.untitled');
  const preview = (note) =>
    (note.text || '')
      .split('\n')
      .filter((l) => l.trim() && !/^[\s|:-]+$/.test(l))
      .slice(1)
      .join(' ')
      .replace(/[#>*_`|]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 160);

  // ---------- Markdown, built as DOM (no HTML from the note reaches the page) ----------

  function inline(el, text) {
    const out = [];
    const re = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(~~[^~\n]+~~)|(\*[^*\n]+\*|_[^_\n]+_)|(\[[^\]\n]+\]\((https?:\/\/[^)\s]+)\))/g;
    let last = 0;
    for (const m of text.matchAll(re)) {
      if (m.index > last) out.push(text.slice(last, m.index));
      const bit = m[0];
      if (m[1]) out.push(el('code', { text: bit.slice(1, -1) }));
      else if (m[2]) out.push(el('strong', {}, inline(el, bit.slice(2, -2))));
      else if (m[3]) out.push(el('s', {}, inline(el, bit.slice(2, -2))));
      else if (m[4]) out.push(el('em', {}, inline(el, bit.slice(1, -1))));
      else out.push(el('a', { href: m[6], target: '_blank', rel: 'noopener noreferrer', text: bit.slice(1, bit.indexOf('](')) }));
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
            { class: 'notes-table' },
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
      // A line break in the note is a line break on the screen, like in the editor.
      out.push(el('p', {}, para.flatMap((l, j) => (j ? [el('br'), ...inline(el, l)] : inline(el, l)))));
    }
    return out;
  }

  // ---------- The list ----------

  async function renderList(ext) {
    const { el, fill, root } = ext;
    ext.setTitle(ext.t('title'));
    ext.action({ label: ext.t('phone.new'), onclick: () => ext.go('edit', { id: '' }) });
    let notes = null;
    let query = ext.params.q || '';
    const search = el('input', { type: 'search', placeholder: ext.t('phone.search'), 'aria-label': ext.t('phone.search'), autocomplete: 'off' });
    search.value = query;
    const list = el('div', { class: 'notes-list' });
    search.addEventListener('input', () => {
      query = search.value;
      paint();
    });

    const paint = () => {
      if (!ext.live() || !notes) return;
      const q = query.trim().toLowerCase();
      const shown = notes.filter((n) => !q || (n.text || '').toLowerCase().includes(q));
      fill(
        list,
        shown.length
          ? shown.map((n) =>
              el(
                'button',
                { type: 'button', class: 'notes-row', onclick: () => ext.go('note', { id: n.id }) },
                el('span', { class: 'notes-row-title', text: noteTitle(ext, n) }),
                preview(n) ? el('span', { class: 'notes-row-preview', text: preview(n) }) : null,
                el('span', { class: 'notes-row-meta', text: `${n.authorName} · ${ext.timeAgo(new Date(n.updatedAt).toISOString())}` }),
              ),
            )
          : ext.empty(notes.length ? ext.t('phone.noMatch') : ext.t('phone.empty')),
      );
    };

    const load = async () => {
      try {
        notes = await loadNotes(ext);
      } catch (err) {
        return ext.live() && fill(list, ext.empty(ext.errorText(err)));
      }
      paint();
    };
    fill(root, el('label', { class: 'notes-search' }, search), list);
    fill(list, ext.spinner());
    ext.on('notes', (p) => (!p?.cwd || p.cwd === ext.office) && load());
    ext.on('connected', load);
    await load();
  }

  // ---------- One note, shown as Markdown ----------

  async function renderNote(ext) {
    const { el, fill, root } = ext;
    const id = ext.params.id;
    ext.setTitle(ext.t('phone.note'));
    const load = async () => {
      let notes;
      try {
        notes = await loadNotes(ext);
      } catch (err) {
        return ext.live() && fill(root, ext.empty(ext.errorText(err)));
      }
      if (!ext.live()) return;
      const note = notes.find((n) => n.id === id);
      if (!note) {
        ext.toast(ext.t('phone.gone'));
        return ext.back();
      }
      ext.setTitle(noteTitle(ext, note));
      fill(
        root,
        el('article', { class: 'notes-md' }, markdown(el, note.text)),
        el('p', { class: 'muted notes-by', text: ext.t('phone.by', { name: note.authorName, when: ext.timeAgo(new Date(note.updatedAt).toISOString()) }) }),
        el('button', { type: 'button', class: 'primary notes-edit', onclick: () => ext.go('edit', { id }), text: ext.t('phone.edit') }),
      );
    };
    fill(root, ext.spinner());
    ext.on('notes', (p) => (!p?.cwd || p.cwd === ext.office) && load());
    ext.on('connected', load);
    await load();
  }

  // ---------- The editor ----------
  // Saves a moment after you stop typing, and when you leave. Text that comes from the computer
  // does not overwrite what you have not saved yet.

  async function renderEdit(ext) {
    const { el, fill, root } = ext;
    const dom = { id: ext.params.id || '', dirty: false, timer: null };
    ext.setTitle(dom.id ? ext.t('phone.editing') : ext.t('phone.new'));
    ext.action(null);
    const text = el('textarea', { class: 'notes-text', placeholder: ext.t('phone.placeholder') });
    const status = el('div', { class: 'notes-status' });

    const save = async () => {
      clearTimeout(dom.timer);
      dom.timer = null;
      if (!dom.dirty) return;
      dom.dirty = false;
      try {
        const res = await ext.call('setNote', ext.office, dom.id, text.value, known(ext));
        if (res?.error || res === null) throw new Error(ext.t('phone.gone'));
        if (res.id) dom.id = res.id;
        if (!dom.dirty) status.textContent = ext.t('phone.saved');
      } catch (err) {
        dom.dirty = true;
        status.textContent = '';
        ext.toast(ext.errorText(err), true);
      }
    };
    text.addEventListener('input', () => {
      dom.dirty = true;
      status.textContent = ext.t('phone.saving');
      clearTimeout(dom.timer);
      dom.timer = setTimeout(save, SAVE_MS);
    });
    text.addEventListener('blur', save);
    ext.onLeave(save);

    if (dom.id) {
      fill(root, ext.spinner());
      try {
        const note = (await loadNotes(ext)).find((n) => n.id === dom.id);
        if (!ext.live()) return;
        if (!note) {
          ext.toast(ext.t('phone.gone'));
          return ext.back();
        }
        text.value = note.text;
      } catch (err) {
        return ext.live() && fill(root, ext.empty(ext.errorText(err)));
      }
    }
    ext.on('notes', async (p) => {
      if (dom.dirty || !dom.id || (p?.cwd && p.cwd !== ext.office)) return;
      const note = (await loadNotes(ext)).find((n) => n.id === dom.id);
      if (note && !dom.dirty && text.value !== note.text) text.value = note.text;
    });
    fill(root, el('div', { class: 'notes-editor' }, text, status, el('button', { type: 'button', class: 'primary', onclick: () => ext.back(), text: ext.t('phone.done') })));
    if (!dom.id) text.focus();
  }

  MiniOfficePhone.extension({
    render(ext) {
      if (ext.view === 'note') return renderNote(ext);
      if (ext.view === 'edit') return renderEdit(ext);
      return renderList(ext);
    },

    async summary(ext) {
      const n = (await loadNotes(ext)).length;
      return n ? ext.t(n === 1 ? 'phone.sumOne' : 'phone.sumMany', { n }) : '';
    },
  });
})();
