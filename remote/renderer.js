// Remote extension, window part: its own screen (icon on the left bar). One half turns the phone
// access on and off, with the QR code that pairs a phone and "Generate new code"; the other is the
// desktop mode: the link for a browser, the new ones waiting for an approval and the approved
// ones. The badge on the icon counts who is connected now ("!": someone waits). The rest is in
// main.js.

// The scripts of every extension share the page's global scope: keep this one's names inside.
(() => {
  MiniOffice.extension((ext) => {
    const { el, button } = ext.ui;
    const t = ext.t;
    let status = null;
    let body = null;

    function badge() {
      const pending = status?.desktop?.pending?.length;
      const count = (status?.clients || 0) + (status?.desktop?.clients || 0);
      ext.view.setBadge(pending ? '!' : count ? String(count) : '');
    }

    const toast = (opts) => typeof ext.ui.toast === 'function' && ext.ui.toast(opts);

    // Calls main.js and shows the status it returns.
    async function act(...args) {
      status = await ext.invoke(...args);
      paint();
    }

    function stateLine(s, texts = 'remote') {
      const line = el('div', 'rm-state');
      if (s.signal === 'online') {
        line.classList.add('on');
        line.textContent = s.clients ? t(`${texts}.onWithClients`, { count: s.clients }) : t(`${texts}.on`);
      } else if (s.signal === 'offline' || s.signal === 'idTaken') {
        line.classList.add('error');
        line.textContent = t(`remote.signal.${s.signal}`);
      } else line.textContent = s.enabled ? t('remote.starting') : t('remote.off');
      return line;
    }

    // run(on): what a click does; without it, calls the channel and shows the status it returns.
    function toggle(text, on, channel, { disabled = false, run = (v) => act(channel, v) } = {}) {
      const line = el('label', 'check rm-toggle');
      const box = el('input');
      box.type = 'checkbox';
      box.checked = !!on;
      box.disabled = disabled;
      box.onchange = () => {
        box.disabled = true;
        run(box.checked);
      };
      line.append(box, el('span', '', text));
      return line;
    }

    function phoneSection() {
      const page = el('section', 'rm-section');
      page.append(el('h3', '', t('desktop.phone')), el('p', 'rm-intro', t('remote.intro')), toggle(t('remote.enable'), status.enabled, 'setEnabled', { disabled: !!ext.remote }));
      if (status.enabled) page.append(stateLine(status));
      if (status.qr) {
        const link = el('div', 'rm-link');
        const img = el('img');
        img.src = status.qr;
        img.alt = t('remote.qrAlt');
        const copy = button('rm-copy', t('remote.copyLink'), async () => {
          const ok = (await ext.invoke('copyLink'))?.ok;
          toast({ text: t(ok ? 'remote.linkCopied' : 'remote.copyFailed'), tone: ok ? undefined : 'error' });
        });
        copy.title = t('remote.copyHint');
        link.append(img, el('span', 'rm-addr', status.page.replace(/^https?:\/\//, '')), copy);
        page.append(link);
      }
      page.append(el('p', 'hint', t('remote.howHint')), el('p', 'hint', t('remote.securityHint')));
      if (ext.remote) return page;
      const rotate = button('rm-rotate', t('remote.rotate'), async () => (await ext.ui.confirm(t('remote.rotateConfirm'))) && act('rotate'));
      rotate.disabled = !status.enabled;
      page.append(rotate);
      return page;
    }

    // ---------- The whole window in a browser ----------

    function asking(b) {
      const card = el('div', 'rm-ask');
      card.setAttribute('role', 'alert');
      const line = el('div', 'rm-ask-buttons');
      line.append(button('primary', t('desktop.allow'), () => act('answerBrowser', b.id, true)), button('', t('desktop.deny'), () => act('answerBrowser', b.id, false)));
      card.append(el('strong', '', t('desktop.asking', { name: b.name })), el('span', '', t('desktop.code')), el('span', 'rm-code', b.code), line);
      return card;
    }

    function browserRow(b) {
      const row = el('div', 'rm-browser');
      const when = b.online ? t('desktop.online') : t('desktop.lastAt', { when: ext.ui.when(new Date(b.lastAt).toISOString()) });
      row.append(el('span', `rm-dot${b.online ? ' on' : ''}`), el('span', 'rm-name', b.name), el('span', 'rm-when', when));
      if (!ext.remote) row.append(button('', t('desktop.revoke'), async () => (await ext.ui.confirm(t('desktop.revokeConfirm', { name: b.name }))) && act('revokeBrowser', b.id)));
      return row;
    }

    function desktopSection() {
      const d = status.desktop;
      const page = el('section', 'rm-section');
      page.append(el('h3', '', t('desktop.title')), el('p', 'rm-intro', t('desktop.intro')));
      if (!d.available) {
        page.append(el('p', 'hint', t('desktop.oldApp')));
        return page;
      }
      page.append(...(d.pending || []).map(asking), toggle(t('desktop.enable'), d.enabled, 'setDesktop', { disabled: !!ext.remote }));
      if (d.enabled) {
        page.append(stateLine({ ...status, enabled: true, clients: d.clients }, 'desktop'));
        // The link has the access code: only on the computer.
        const copy = !ext.remote && button('primary rm-copy', t('desktop.copy'), async () => {
          const ok = (await ext.invoke('copyDesktopLink'))?.ok;
          toast({ text: t(ok ? 'desktop.copied' : 'remote.copyFailed'), tone: ok ? undefined : 'error' });
        });
        if (copy) page.append(copy);
      }
      // The 'changed' event brings the new status.
      page.append(toggle(t('desktop.officeTitle'), d.officeTitle, 'setOfficeTitle', { run: (on) => ext.invoke('setOfficeTitle', on).catch(refresh) }));
      page.append(el('p', 'hint', t('desktop.how')), el('p', 'hint', t('desktop.security')));
      if (d.browsers.length) page.append(el('h4', '', t('desktop.browsers')), ...d.browsers.map(browserRow));
      if (ext.remote) return page;
      const rotate = button('rm-rotate', t('desktop.rotate'), async () => (await ext.ui.confirm(t('desktop.rotateConfirm'))) && act('rotateDesktop'));
      rotate.disabled = !d.enabled && !d.browsers.length;
      page.append(rotate);
      return page;
    }

    function render(b) {
      body = b;
      b.textContent = '';
      const page = el('div', 'rm-page');
      // In a browser: the same settings to look at, without the access codes and who gets in.
      if (ext.remote) page.append(el('p', 'rm-intro', t('desktop.inBrowser')));
      if (status) page.append(phoneSection(), desktopSection());
      b.append(page);
    }

    function paint() {
      badge();
      if (body && ext.view.isOpen()) ext.view.rerender();
    }

    ext.view.set({
      title: () => t('title'),
      render,
      leave: () => (body = null),
    });

    // In a browser, the tab's title: the office picked on the top bar, when the option is on.
    function paintTitle() {
      if (!ext.remote) return;
      const cwd = status?.desktop?.officeTitle && ext.offices.current();
      const title = cwd ? `${ext.offices.get(cwd).name} @ Mini Office` : 'Mini Office';
      const page = window.parent.document;
      if (page.title !== title) page.title = title;
    }
    // The app writes the office on this frame's own title, also when it is renamed.
    const titles = new MutationObserver(paintTitle);
    if (ext.remote) titles.observe(document.querySelector('title'), { childList: true });

    // A window in a browser gets only what it may know (main.js, view).
    async function refresh() {
      status = await ext.invoke(ext.remote ? 'view' : 'status');
      paint();
      paintTitle();
    }
    ext.on('changed', refresh);
    refresh();

    ext.on('asked', ({ name, code }) => {
      if (ext.remote || ext.view.isOpen()) return;
      toast({ text: t('desktop.asking', { name }), detail: `${t('desktop.code')} ${code}`, duration: 0, actions: [{ label: t('desktop.review'), run: () => ext.view.open() }] });
    });

    ext.palette.add(() => [{ icon: '📱', label: t('palette'), run: () => ext.view.open() }]);

    return () => titles.disconnect();
  });
})();
