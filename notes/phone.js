// The office's notes on the phone: the list with a search, a note shown as Markdown, and the
// editor, which saves when you tap Save. Talks to main.js through ext.call ('notes' and 'setNote').
/* global MiniOfficePhone */
(() => {
  // Text you did not save, while the page is open: `${office}\n${note id}` -> { text, base (the
  // saved text it started from) }. The id is empty for a new note.
  const drafts = new Map();
  const draftKey = (ext, id) => `${ext.office}\n${id}`;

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
                el('span', { class: 'notes-row-title', text: `${drafts.has(draftKey(ext, n.id)) ? '● ' : ''}${noteTitle(ext, n)}` }),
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
  // Saves when you tap Save. Text you did not save stays in drafts while the page is open.

  async function renderEdit(ext) {
    const { el, fill, root } = ext;
    const id = ext.params.id || '';
    const key = draftKey(ext, id);
    ext.setTitle(id ? ext.t('phone.editing') : ext.t('phone.new'));
    ext.action(null);
    ext.actions?.(null);
    let saved = ''; // the note's text, as far as this screen knows
    if (id) {
      fill(root, ext.spinner());
      try {
        const note = (await loadNotes(ext)).find((n) => n.id === id);
        if (!ext.live()) return;
        if (!note && !drafts.has(key)) {
          ext.toast(ext.t('phone.gone'));
          return ext.back();
        }
        saved = note ? note.text : drafts.get(key).base;
      } catch (err) {
        return ext.live() && fill(root, ext.empty(ext.errorText(err)));
      }
    }
    const draft = drafts.get(key);
    let base = draft ? draft.base : saved;
    let busy = false;
    const text = el('textarea', { class: 'notes-text', placeholder: ext.t('phone.placeholder') });
    text.value = draft ? draft.text : saved;
    const status = el('div', { class: 'notes-status' });
    const dirty = () => text.value.trimEnd() !== base.trimEnd();
    let setSaveEnabled = () => {};

    const changed = () => {
      if (dirty()) drafts.set(key, { text: text.value, base });
      else drafts.delete(key);
      status.textContent = dirty() ? ext.t('phone.unsaved') : '';
      setSaveEnabled(dirty() && !busy);
    };
    text.addEventListener('input', changed);

    const save = async () => {
      if (busy || !dirty()) return;
      busy = true;
      setSaveEnabled(false);
      const sent = text.value;
      try {
        let target = id;
        if (id) {
          // Changed since you opened it (on the computer or by an agent): ask first.
          const note = (await loadNotes(ext)).find((n) => n.id === id);
          if (!note) target = ''; // deleted meanwhile: your text becomes a new note
          else if (note.text.trimEnd() !== base.trimEnd() && note.text.trimEnd() !== sent.trimEnd() && !ext.confirm(ext.t('phone.conflict'))) return;
        }
        const res = await ext.call('setNote', ext.office, target, sent, known(ext));
        if (!res || res.error) throw new Error(ext.t('phone.gone'));
        base = sent;
        // Typed while it saved: that stays unsaved, in the same note.
        if (dirty()) {
          if (res.id && res.id !== id) {
            drafts.delete(key);
            drafts.set(draftKey(ext, res.id), { text: text.value, base });
            if (ext.live()) ext.replace('edit', { id: res.id });
          }
          return;
        }
        drafts.delete(key);
        ext.toast(ext.t('phone.saved'));
        if (ext.live()) ext.back();
      } catch (err) {
        ext.toast(ext.errorText(err), true);
      } finally {
        busy = false;
        if (ext.live()) changed();
      }
    };
    const cancel = () => {
      if (dirty() && !ext.confirm(ext.t('phone.discardConfirm'))) return;
      drafts.delete(key);
      ext.back();
    };

    // Cancel and Save sit in the top bar (ext.actions). A Remote without it gets them below.
    let buttons = null;
    if (typeof ext.actions === 'function') {
      const [, saveTop] = ext.actions([
        { label: ext.t('phone.cancel'), onclick: cancel },
        { label: ext.t('phone.save'), primary: true, disabled: true, onclick: save },
      ]);
      setSaveEnabled = (on) => saveTop && (saveTop.disabled = !on);
    } else {
      const saveBtn = el('button', { type: 'button', class: 'primary', onclick: save, text: ext.t('phone.save') });
      setSaveEnabled = (on) => (saveBtn.disabled = !on);
      buttons = el('div', { class: 'notes-buttons' }, el('button', { type: 'button', onclick: cancel, text: ext.t('phone.cancel') }), saveBtn);
    }

    ext.on('notes', async (p) => {
      if (busy || dirty() || !id || (p?.cwd && p.cwd !== ext.office)) return;
      const note = (await loadNotes(ext)).find((n) => n.id === id);
      if (!note || busy || dirty() || text.value === note.text) return;
      text.value = note.text;
      base = note.text;
    });
    fill(root, el('div', { class: 'notes-editor' }, text, status, buttons));
    changed();
    if (!id) text.focus();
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
