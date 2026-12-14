// Remote extension, window part: its own screen (icon on the left bar) to turn the phone access on
// and off, with the QR code that pairs a phone, the state of the connection and "Generate new
// code". The badge on the icon counts the phones connected now. The rest is in main.js.

// The scripts of every extension share the page's global scope: keep this one's names inside.
(() => {
  MiniOffice.extension((ext) => {
    const { el, button } = ext.ui;
    const t = ext.t;
    let status = null;
    let body = null;

    function badge() {
      ext.view.setBadge(status?.clients ? String(status.clients) : '');
    }

    function stateLine(s) {
      const line = el('div', 'rm-state');
      if (s.signal === 'online') {
        line.classList.add('on');
        line.textContent = s.clients ? t('remote.onWithClients', { count: s.clients }) : t('remote.on');
      } else if (s.signal === 'offline' || s.signal === 'idTaken') {
        line.classList.add('error');
        line.textContent = t(`remote.signal.${s.signal}`);
      } else line.textContent = s.enabled ? t('remote.starting') : t('remote.off');
      return line;
    }

    function render(b) {
      body = b;
      b.textContent = '';
      const page = el('div', 'rm-page');
      page.append(el('p', 'rm-intro', t('remote.intro')));
      const toggle = el('label', 'check rm-toggle');
      const box = el('input');
      box.type = 'checkbox';
      box.checked = !!status?.enabled;
      box.disabled = !status;
      box.onchange = async () => {
        box.disabled = true;
        status = await ext.invoke('setEnabled', box.checked);
        paint();
      };
      toggle.append(box, el('span', '', t('remote.enable')));
      page.append(toggle);
      if (status) {
        page.append(stateLine(status));
        if (status.qr) {
          const link = el('div', 'rm-link');
          const img = el('img');
          img.src = status.qr;
          img.alt = t('remote.qrAlt');
          const copy = button('rm-copy', t('remote.copyLink'), async () => {
            const res = await ext.invoke('copyLink');
            const ok = res?.ok;
            if (typeof ext.ui.toast === 'function') ext.ui.toast({ text: t(ok ? 'remote.linkCopied' : 'remote.copyFailed'), tone: ok ? undefined : 'error' });
          });
          copy.title = t('remote.copyHint');
          link.append(img, el('span', 'rm-addr', status.page.replace(/^https?:\/\//, '')), copy);
          page.append(link);
        }
      }
      page.append(el('p', 'hint', t('remote.howHint')), el('p', 'hint', t('remote.securityHint')));
      const rotate = button('rm-rotate', t('remote.rotate'), async () => {
        if (!(await ext.ui.confirm(t('remote.rotateConfirm')))) return;
        status = await ext.invoke('rotate');
        paint();
      });
      rotate.disabled = !status?.enabled;
      page.append(rotate);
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

    ext.on('status', (s) => {
      status = s;
      paint();
    });
    ext.invoke('status').then((s) => {
      status = s;
      paint();
    });

    ext.palette.add(() => [{ icon: '📱', label: t('palette'), run: () => ext.view.open() }]);
  });
})();
