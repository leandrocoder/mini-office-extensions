// Notes extension, window part: its own screen (icon on the left bar) with the offices on the
// side bar and the notes of the selected one in the center: the list on the left (filter by
// author), the open note on the right. A note opens rendered (tables, lists, code...); "Edit" (or
// a double click) switches to the Markdown editor (editor.js, the same as the Code extension's),
// and Esc or "View" goes back. An empty note opens in the editor. ⌘S (Ctrl+S) or the Save button
// saves; a dot marks the notes with unsaved text. ⌘F (Ctrl+F) opens find and replace (in the
// editor, so from the rendered note it switches to it), and the task list checkboxes of the
// rendered note can be clicked.
//
// Also: who can edit what (the agents' access) at the bottom of the side bar, a box on the office
// panel, "Notes…" in the agent's ⋯ menu, "Notes: <office>" in the palette (⌘P), and the offices
// with notes stay in the side list even without agents. The data is in main.js.
MiniOffice.extension((ext) => {
  const { el, button } = ext.ui;
  const t = ext.t;
  const SCRIPT_SRC = document.currentScript?.src || '';

  let notes = {}; // cwd -> [{ id, author, authorName, text, createdAt, updatedAt, local (not saved yet) }]
  let access = 'project';
  let loaded = false;

  let selected = null; // office shown on the screen
  let openId = null; // id of the open note
  let authorFilter = null; // only the notes of this author ('me' or an agent id)
  const drafts = new Map(); // unsaved text: note id -> { text, base (the saved text it started from) }
  let saving = false;
  let editor = null; // editor.js, loaded when the screen first opens
  let editing = false; // the open note is in the editor (else it shows rendered)
  let body = null; // the screen body while it is open

  const officeNotes = (cwd) => notes[cwd] || [];
  const openNote = () => officeNotes(selected).find((n) => n.id === openId) || null;
  const noteTitle = (note) => textOf(note).split('\n').find((l) => l.trim())?.replace(/^#+\s*/, '').trim() || t('untitled');

  function noteAuthor(note) {
    if (note.author === 'me') return { name: ext.me().name, avatar: ext.me().avatar };
    const agent = ext.agents.get(note.author);
    if (agent) return { name: agent.name, avatar: agent.avatar };
    return { name: note.authorName || '?', avatar: '' };
  }

  function keepOffices() {
    ext.offices.keep(
      Object.keys(notes).filter((cwd) => notes[cwd].length),
      { label: t('office.leftover'), open: (cwd) => openNotes({ cwd }) },
    );
  }

  async function loadState() {
    const s = await ext.invoke('state');
    notes = s.notes || {};
    access = s.access || 'project';
    loaded = true;
    keepOffices();
    ext.hub.refresh();
    if (isShown() && editor) selectNote(pickNote(), { focus: false });
    ext.side.rerender();
  }

  // ---------- Saving ----------
  // Nothing saves by itself: ⌘S or the Save button does, as in the Code extension. Unsaved text
  // stays in drafts while the app is open, also when you go to another note or screen.

  // main.js saves the text without the spaces and empty lines at its end: that is not a change.
  const sameText = (a, b) => a.trimEnd() === b.trimEnd();
  const textOf = (note) => drafts.get(note.id)?.text ?? note.text;

  function removeLocally(cwd, id) {
    drafts.delete(id);
    notes[cwd] = officeNotes(cwd).filter((n) => n.id !== id);
    if (!notes[cwd].length) delete notes[cwd];
  }

  async function save() {
    const note = openNote();
    const draft = note && drafts.get(note.id);
    if (!draft || saving) return;
    const cwd = selected;
    const { text } = draft;
    // A note that is only here and has no text: nothing to save.
    if (note.local && !text.trim()) return;
    if (!note.local && !sameText(draft.base, note.text) && !(await ext.ui.confirm(t('conflict', { title: noteTitle(note) })))) return;
    saving = true;
    let saved = null;
    try {
      if (!note.local) saved = await ext.invoke('update', cwd, note.id, text);
      // A new note, or one deleted while you were writing in it.
      if (!saved) {
        saved = await ext.invoke('create', cwd, text);
        if (saved && note.author !== 'me') saved = (await ext.invoke('setAuthor', cwd, saved.id, note.author)) || saved;
      }
    } catch (err) {
      console.error('[notes] save', err);
    }
    saving = false;
    if (!saved) return ext.ui.toast?.({ text: t('saveFailed', { title: noteTitle(note) }), tone: 'error' });

    // What was typed while it saved stays unsaved.
    const now = drafts.get(note.id);
    const wasOpen = openId === note.id;
    if (saved.id !== note.id) removeLocally(cwd, note.id);
    drafts.delete(note.id);
    if (now && !sameText(now.text, text)) drafts.set(saved.id, { text: now.text, base: saved.text });
    const at = officeNotes(cwd).findIndex((n) => n.id === saved.id);
    if (at < 0) (notes[cwd] ||= []).unshift(saved);
    else notes[cwd][at] = saved;
    if (wasOpen) openId = saved.id;
    keepOffices();
    ext.hub.refresh();
    ext.side.rerender();
    renderList();
    if (wasOpen) flashSaved();
  }

  function flashSaved() {
    const s = q('.nt-saved');
    s.textContent = t('saved');
    s.classList.add('on');
    clearTimeout(flashSaved.timer);
    flashSaved.timer = setTimeout(() => s.classList.remove('on'), 1500);
  }

  // Back to the saved text. A note that was never saved (or was deleted) goes away.
  async function discard() {
    const note = openNote();
    if (!note || !drafts.has(note.id)) return;
    if (!(await ext.ui.confirm(t('discardConfirm', { title: noteTitle(note) })))) return;
    if (note.local) {
      const cwd = selected;
      removeLocally(cwd, note.id);
      if (openId !== note.id) return renderList();
      openId = null;
      return selectNote(visibleNotes()[0]?.id || null, { focus: false });
    }
    drafts.delete(note.id);
    if (openId !== note.id) return renderList();
    editor.sync(officeNotes(selected).find((n) => n.id === note.id)?.text ?? note.text);
    if (!editing) renderView({ keepScroll: true });
    renderList();
  }

  // Left a note with nothing written in it: it goes away.
  function leaveNote() {
    const note = openNote();
    if (!note || textOf(note).trim()) return;
    if (!note.local) {
      if (drafts.has(note.id)) return; // the saved one still has text
      ext.invoke('delete', selected, note.id);
    }
    removeLocally(selected, note.id);
    openId = null;
  }

  // A change from an agent, the phone or a save. Text you did not save stays.
  ext.on('changed', ({ cwd, notes: list }) => {
    const next = [...(list || [])];
    for (const note of next) {
      if (drafts.has(note.id) && sameText(drafts.get(note.id).text, note.text)) drafts.delete(note.id);
    }
    // Notes that are only here: new ones, and the deleted ones with text you did not save.
    for (const note of officeNotes(cwd)) {
      if (next.some((n) => n.id === note.id)) continue;
      if (note.local || drafts.has(note.id)) next.unshift({ ...note, local: true });
    }
    if (next.length) notes[cwd] = next;
    else delete notes[cwd];
    keepOffices();
    ext.hub.refresh();
    ext.side.rerender();
    if (!isShown() || !editor || selected !== cwd) return;
    const note = openNote();
    if (!note) return selectNote(visibleNotes()[0]?.id || null, { focus: false });
    if (!drafts.has(note.id) && !sameText(editor.value, note.text)) {
      editor.sync(note.text);
      if (!editing) renderView({ keepScroll: true });
    }
    renderList();
  });

  // ---------- Screen ----------

  const root = el('div');
  root.id = 'notes';
  root.innerHTML = `
    <aside class="notes-side">
      <div class="notes-side-head"><button id="notes-new" type="button" class="primary"></button></div>
      <div id="notes-authors"></div>
      <ul id="notes-list"></ul>
      <p id="notes-none" class="hint" hidden></p>
    </aside>
    <section class="notes-main">
      <div class="notes-head">
        <img id="notes-avatar" alt="" draggable="false" hidden />
        <div class="notes-heading">
          <h2 id="notes-title"></h2>
          <div class="notes-sub-row">
            <label for="notes-owner" class="nt-owner-label"></label>
            <select id="notes-owner"></select>
            <span id="notes-sub"></span>
          </div>
        </div>
        <span class="spacer"></span>
        <span class="nt-saved" role="status"></span>
        <button id="notes-discard" type="button" hidden></button>
        <button id="notes-save" type="button"></button>
        <button id="notes-mode" type="button"></button>
        <button id="notes-delete" type="button">🗑</button>
      </div>
      <div id="notes-text"></div>
      <div id="notes-view" class="nt-md" tabindex="0"></div>
      <p id="notes-pick" class="hint" hidden></p>
    </section>`;
  const q = (sel) => root.querySelector(sel);
  const listEl = q('#notes-list');

  function loadScript(file) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = new URL(file, SCRIPT_SRC).href;
      script.onload = () => {
        script.remove();
        resolve();
      };
      script.onerror = () => {
        script.remove();
        reject(new Error(`${file} did not load`));
      };
      document.head.append(script);
    });
  }

  let editorLoad = null;
  function loadEditor() {
    editorLoad ||= Promise.all([loadScript('vendor/editor.min.js'), loadScript('editor.js')])
      .then(() => {
        editor = window.MiniOfficeNotesEditor.create(window.MiniOfficeNotesCM, q('#notes-text'), { ext, onChange: onInput, onSave: save });
      })
      .catch((err) => {
        editorLoad = null; // opening the screen again tries again
        throw err;
      });
    return editorLoad;
  }

  const isShown = () => body && ext.view.isOpen();
  // The app's office switcher (top bar): the screen shows the picked office. Older apps have
  // none, and then the side bar lists the offices.
  const globalOffice = typeof ext.offices.current === 'function';
  const globalPick = () => {
    const cwd = ext.offices.current();
    return ext.offices.list().some((o) => o.cwd === cwd) ? cwd : null;
  };

  function pickOffice() {
    if (globalOffice) return globalPick();
    const offices = ext.offices.list().map((o) => o.cwd);
    if (selected && offices.includes(selected)) return selected;
    const current = ext.agents.active()?.cwd;
    return offices.includes(current) ? current : offices[0] || null;
  }

  function visibleNotes() {
    const list = [...officeNotes(selected)].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return authorFilter ? list.filter((n) => n.author === authorFilter) : list;
  }

  const pickNote = () => (officeNotes(selected).some((n) => n.id === openId) ? openId : visibleNotes()[0]?.id || null);

  // Opens the screen on an office. With agentId, only that employee's notes; with noteId, that note.
  function openNotes({ cwd, agentId, noteId } = {}) {
    const target = cwd || ext.agents.get(agentId)?.cwd;
    if (!target) return;
    if (target !== selected) {
      leaveNote();
      openId = null;
    }
    if (agentId !== undefined || target !== selected) authorFilter = agentId || null;
    selected = target;
    if (globalOffice) ext.offices.set(target);
    if (noteId) {
      leaveNote();
      openId = noteId;
      if (authorFilter && !visibleNotes().some((n) => n.id === noteId)) authorFilter = null;
    }
    if (ext.view.isOpen()) {
      selectNote(pickNote(), { focus: false });
      ext.side.rerender();
    } else ext.view.open();
  }

  function labelScreen() {
    q('#notes-new').textContent = `+ ${t('new')}`;
    q('.nt-owner-label').textContent = t('owner');
    q('#notes-owner').title = t('ownerChange');
    q('#notes-save').textContent = t('save');
    q('#notes-save').title = t('saveTitle');
    q('#notes-discard').textContent = t('discard');
    q('#notes-delete').title = t('delete');
    q('#notes-delete').setAttribute('aria-label', t('delete'));
    q('#notes-pick').textContent = t('pick');
    q('#notes-view').title = t('viewHint');
    labelMode();
  }

  // ---------- Rendered view and editor ----------

  function labelMode() {
    const b = q('#notes-mode');
    b.textContent = editing ? `👁 ${t('view')}` : `✎ ${t('edit')}`;
    b.title = editing ? t('viewTitle') : t('editTitle');
  }

  // E-mail addresses get the color of the links (only the color: the app opens just web links).
  const EMAIL = /[\p{L}\p{N}._%+-]+@(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}/gu;
  function colorEmails(view) {
    const walker = document.createTreeWalker(view, NodeFilter.SHOW_TEXT);
    const found = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.data.includes('@') && !node.parentElement.closest('a, code, pre')) found.push(node);
    }
    for (const node of found) {
      const parts = [];
      let last = 0;
      for (const m of node.data.matchAll(EMAIL)) {
        parts.push(node.data.slice(last, m.index), el('span', 'nt-email', m[0]));
        last = m.index + m[0].length;
      }
      if (last) node.replaceWith(...parts, node.data.slice(last));
    }
  }

  function renderView({ keepScroll = false } = {}) {
    const view = q('#notes-view');
    const top = view.scrollTop;
    const note = openNote();
    // Older apps have no toggleTask: their checkboxes stay disabled.
    const opts = ext.ui.toggleTask ? { tasks: true } : undefined;
    view.innerHTML = note ? ext.ui.markdown(textOf(note), opts) : '';
    colorEmails(view);
    view.scrollTop = keepScroll ? top : 0;
  }

  function setEditing(on, { focus = true } = {}) {
    editing = on;
    root.classList.toggle('editing', on);
    labelMode();
    if (on) {
      if (focus) editor.focus();
    } else renderView();
  }

  q('#notes-mode').addEventListener('click', () => setEditing(!editing));
  q('#notes-save').addEventListener('click', save);
  q('#notes-discard').addEventListener('click', discard);
  q('#notes-view').addEventListener('dblclick', (ev) => {
    if (!ev.target.closest('.md-task')) setEditing(true);
  });
  // A task checkbox of the rendered note: the [ ] / [x] in the text changes, to be saved.
  q('#notes-view').addEventListener('change', (ev) => {
    const box = ev.target.closest('input[data-task]');
    const note = openNote();
    if (!box || !note || !ext.ui.toggleTask) return;
    const text = ext.ui.toggleTask(textOf(note), box.dataset.task, box.checked);
    if (text === null) return renderView({ keepScroll: true });
    editor.sync(text);
    onInput();
  });
  // While the screen is open: ⌘S / Ctrl+S saves, ⌘F / Ctrl+F finds and replaces in the editor.
  function onKey(ev) {
    const mod = ev.metaKey || ev.ctrlKey;
    const key = ev.key.toLowerCase();
    if (!mod || ev.altKey || ev.shiftKey || (key !== 'f' && key !== 's')) return;
    if (!isShown() || !editor || !openNote()) return;
    // In the editor CodeMirror handles them by itself.
    if (ev.target.closest?.('#notes .cm-editor')) return;
    ev.preventDefault();
    if (key === 's') return save();
    if (!editing) setEditing(true, { focus: false });
    editor.openSearch();
  }
  document.addEventListener('keydown', onKey);
  ext.onDispose(() => document.removeEventListener('keydown', onKey));
  // Esc closes the find panel, then goes back from the editor to the rendered note (the screen's
  // escape hook, below).
  function escape() {
    // The find panel closes first.
    if (editor?.closeSearch()) return true;
    const note = openNote();
    if (!editing || !note || !textOf(note).trim()) return false;
    setEditing(false);
    q('#notes-view').focus();
    return true;
  }
  // Links open in the browser, never inside the app.
  q('#notes-view').addEventListener('click', (ev) => {
    const a = ev.target.closest('a[href]');
    if (!a) return;
    ev.preventDefault();
    ext.ui.openExternal(a.href);
  });

  function renderScreen(container) {
    body = container;
    const cwd = pickOffice();
    if (!cwd) return container.replaceChildren(el('p', 'hint', t('noOffice')));
    labelScreen();
    container.replaceChildren(root);
    if (cwd !== selected) {
      leaveNote();
      selected = cwd;
      openId = null;
      authorFilter = null;
    }
    if (!editor) {
      loadEditor().then(
        () => isShown() && ext.view.rerender(),
        (err) => {
          console.error('[notes]', err);
          if (isShown()) body.replaceChildren(el('p', 'hint', t('editorFailed')));
        },
      );
      return;
    }
    if (!loaded) return;
    if (!openNote()) selectNote(pickNote(), { focus: false });
    else renderList();
  }

  function selectNote(id, { focus = true } = {}) {
    if (id !== openId) leaveNote();
    openId = id;
    const note = openNote();
    editor.open(note ? textOf(note) : '');
    editor.scrollTop = 0;
    renderList();
    // Empty notes (new ones) and the ones with unsaved text open in the editor; the others rendered.
    const edit = !!note && (drafts.has(note.id) || !note.text.trim());
    setEditing(edit, { focus: false });
    if (edit && focus) {
      editor.focus();
      editor.toEnd();
    }
  }

  function avatarNode(note, cls) {
    const who = noteAuthor(note);
    if (who.avatar) {
      const img = el('img', cls);
      img.alt = '';
      img.draggable = false;
      img.src = who.avatar;
      img.title = who.name;
      return img;
    }
    const letter = el('span', `${cls} letter`, who.name.slice(0, 1).toUpperCase());
    letter.title = who.name;
    return letter;
  }

  function renderList() {
    if (!isShown()) return;
    const all = officeNotes(selected);
    // Filter by author: a round button for each one who wrote here.
    const authors = [...new Map(all.map((n) => [n.author, n])).values()];
    if (authorFilter && !authors.some((n) => n.author === authorFilter) && !ext.agents.get(authorFilter)) authorFilter = null;
    const filter = q('#notes-authors');
    const allBtn = button('notes-author all', t('all'), () => setAuthorFilter(null));
    allBtn.setAttribute('aria-pressed', String(!authorFilter));
    filter.replaceChildren(
      allBtn,
      ...authors.map((n) => {
        const b = button('notes-author', '', () => setAuthorFilter(authorFilter === n.author ? null : n.author));
        b.setAttribute('aria-pressed', String(authorFilter === n.author));
        b.setAttribute('aria-label', t('byAuthor', { name: noteAuthor(n).name }));
        b.append(avatarNode(n, 'notes-author-img'));
        return b;
      }),
    );
    filter.hidden = authors.length < 2 && !authorFilter;

    const list = visibleNotes();
    listEl.replaceChildren(
      ...list.map((note) => {
        const li = el('li', 'note-row');
        li.dataset.id = note.id;
        li.setAttribute('aria-selected', String(note.id === openId));
        const text = el('div', 'note-row-text');
        text.append(el('div', 'note-row-title', noteTitle(note)), el('div', 'note-row-when', ext.ui.when(note.updatedAt)));
        li.title = `${noteTitle(note)}\n${noteAuthor(note).name}`;
        const dot = el('span', 'nt-dot', '●');
        dot.title = t('unsaved');
        dot.hidden = !drafts.has(note.id);
        li.append(avatarNode(note, 'note-row-avatar'), text, dot);
        li.addEventListener('click', () => note.id !== openId && selectNote(note.id));
        return li;
      }),
    );
    const none = q('#notes-none');
    none.hidden = list.length > 0;
    none.textContent = authorFilter ? t('noneBy', { name: noteAuthor({ author: authorFilter }).name }) : t('none');

    const note = openNote();
    const avatar = q('#notes-avatar');
    avatar.hidden = !note || !noteAuthor(note).avatar;
    if (note) {
      avatar.src = noteAuthor(note).avatar;
      avatar.title = noteAuthor(note).name;
    }
    q('#notes-title').textContent = note ? noteTitle(note) : '';
    q('#notes-sub').textContent = note ? `· ${t('createdWhen', { when: ext.ui.when(note.createdAt) })}` : '';
    renderOwner(note);
    drawSave();
    root.classList.toggle('no-note', !note);
    q('#notes-pick').hidden = !!note;
  }

  function drawSave() {
    const unsaved = drafts.has(openId);
    q('#notes-save').disabled = !unsaved;
    q('#notes-discard').hidden = !unsaved;
    if (unsaved) q('.nt-saved').classList.remove('on');
  }

  // Who owns the note: you and the agents of the office (and who it was, if they left).
  function renderOwner(note) {
    const select = q('#notes-owner');
    if (!note) return select.replaceChildren();
    const options = [new Option(ext.me().name, 'me'), ...ext.agents.list(selected).map((a) => new Option(a.name, a.id))];
    if (!options.some((o) => o.value === note.author)) options.push(new Option(noteAuthor(note).name, note.author));
    select.replaceChildren(...options);
    select.value = note.author;
    select.disabled = !!note.local; // saved first
  }

  q('#notes-owner').addEventListener('change', async (ev) => {
    const note = openNote();
    if (!note) return;
    const saved = await ext.invoke('setAuthor', selected, note.id, ev.target.value);
    if (saved) Object.assign(note, { author: saved.author, authorName: saved.authorName });
    // With a filter by author, the note can leave the list: the filter goes back to all.
    if (authorFilter && authorFilter !== note.author) authorFilter = null;
    renderList();
    ext.hub.refresh();
  });

  function setAuthorFilter(author) {
    authorFilter = author;
    const list = visibleNotes();
    if (!list.some((n) => n.id === openId)) selectNote(list[0]?.id || null, { focus: false });
    else renderList();
  }

  function onInput() {
    const note = openNote();
    if (!note) return;
    const text = editor.value;
    // Text that matches the saved one again is not a draft.
    if (sameText(text, note.text) && !(note.local && text.trim())) drafts.delete(note.id);
    else drafts.set(note.id, { text, base: drafts.get(note.id)?.base ?? note.text });
    drawSave();
    // Only the title and the dot of the note's row change.
    const li = listEl.querySelector(`[data-id="${CSS.escape(note.id)}"]`);
    if (li) {
      li.querySelector('.note-row-title').textContent = noteTitle(note);
      li.querySelector('.nt-dot').hidden = !drafts.has(note.id);
    }
    q('#notes-title').textContent = noteTitle(note);
  }

  q('#notes-new').addEventListener('click', () => {
    if (!selected || !editor || !loaded) return;
    leaveNote();
    // Only here until you save it.
    const now = new Date().toISOString();
    const note = { id: `new-${crypto.randomUUID()}`, author: 'me', authorName: ext.me().name, text: '', createdAt: now, updatedAt: now, local: true };
    (notes[selected] ||= []).unshift(note);
    if (authorFilter && authorFilter !== 'me') authorFilter = null;
    openId = null;
    selectNote(note.id);
  });

  q('#notes-delete').addEventListener('click', () => {
    const note = openNote();
    if (!note) return;
    if (textOf(note).trim() && !confirm(t('confirmDelete', { title: noteTitle(note) }))) return;
    removeLocally(selected, note.id);
    if (!note.local) ext.invoke('delete', selected, note.id);
    openId = null;
    selectNote(visibleNotes()[0]?.id || null, { focus: false });
  });

  // ---------- Side bar: offices and the agents' access ----------

  function renderSide(container) {
    const offices = ext.offices.list();
    if (!offices.length) container.append(el('p', 'hint', t('noOffice')));
    const current = pickOffice();
    for (const office of offices) {
      const count = officeNotes(office.cwd).length;
      const row = button(`side-item${office.cwd === current ? ' on' : ''}`, '', () => openNotes({ cwd: office.cwd }), office.cwd);
      row.append(el('span', 'nt-side-icon', '✎'), el('span', 'side-item-label', office.name));
      if (count) row.append(el('span', 'side-item-count', String(count)));
      container.append(row);
    }
    const box = el('div', 'nt-access');
    const label = el('label', '', t('access'));
    const select = el('select');
    for (const value of ['self', 'project', 'all']) select.append(new Option(t(`access.${value}`), value));
    select.value = access;
    select.addEventListener('change', async () => {
      access = await ext.invoke('setAccess', select.value);
    });
    label.htmlFor = select.id = 'nt-access-select';
    box.append(label, select, el('p', 'hint', t('accessHint')));
    container.append(box);
  }

  // ---------- Registration ----------

  ext.view.set({
    title: () => t('title'),
    render: renderScreen,
    escape,
    leave() {
      leaveNote();
      body = null;
    },
  });
  if (globalOffice) ext.offices.onChange(() => isShown() && ext.view.rerender());
  else ext.side.set({ render: renderSide });

  // Agents changed (names, pictures, offices): the list and the owner picker.
  ext.agents.onChange(() => {
    renderList();
    ext.side.rerender();
  });

  ext.agentMenu.add(() => [{ label: t('menu'), run: (agentId) => openNotes({ agentId }) }]);
  ext.palette.add(() => ext.offices.list().map((o) => ({ icon: '📝', label: t('palette', { office: o.name }), run: () => openNotes({ cwd: o.cwd }) })));

  // Office panel: the latest notes.
  ext.hub.section((cwd) => {
    const box = ext.ui.section(`📝 ${t('hub.title')}`, button('link', t('hub.open'), () => openNotes({ cwd })));
    const list = officeNotes(cwd).filter((n) => !n.local).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    if (!list.length) {
      box.append(el('p', 'hint', t('hub.empty')));
      return box;
    }
    const ul = el('ul', 'hub-cards hub-note-list');
    for (const note of list.slice(0, 5)) {
      const who = noteAuthor(note);
      const li = el('li');
      const img = el('img', 'hub-note-avatar');
      img.alt = '';
      img.src = who.avatar;
      img.title = who.name;
      img.hidden = !who.avatar;
      li.append(img, el('span', 'hub-card-title', noteTitle(note)), el('span', 'hub-card-col', ext.ui.when(note.updatedAt)));
      li.title = `${noteTitle(note)}\n${who.name}`;
      li.addEventListener('click', () => openNotes({ cwd, noteId: note.id }));
      ul.append(li);
    }
    if (list.length > 5) ul.append(el('li', 'hint', t('hub.more', { n: list.length - 5 })));
    box.append(ul);
    return box;
  });

  loadState();
});
