// The office's artifacts on the phone: pages published on claude.ai open in the browser, local
// HTML pages show here in a sandboxed frame, and "New artifact" asks an agent to make one.
/* global MiniOfficePhone */
(() => {
  const known = (ext) => ext.offices().some((o) => o.cwd === ext.office);

  async function renderList(ext) {
    const { el, fill, root } = ext;
    ext.action({ label: ext.t('phone.new'), onclick: () => ext.go('new') });
    const load = async () => {
      let res;
      try {
        res = await ext.call('artifacts', ext.office, known(ext));
      } catch (err) {
        return ext.live() && fill(root, ext.empty(ext.errorText(err)));
      }
      if (!ext.live()) return;
      const items = res?.items || [];
      if (!items.length) return fill(root, ext.empty(ext.t('phone.empty')));
      const row = (a) =>
        el(
          'button',
          {
            type: 'button',
            class: 'artifacts-row',
            onclick: () => (a.kind === 'online' ? window.open(a.url, '_blank', 'noopener') : ext.go('page', { key: a.key, name: a.name })),
          },
          el('span', { class: `artifacts-kind ${a.kind}`, text: a.kind === 'online' ? '🌐' : '📄' }),
          el(
            'span',
            { class: 'artifacts-text' },
            el('span', { class: 'artifacts-name', text: a.name }),
            el('span', {
              class: 'artifacts-meta',
              text: [a.kind === 'online' ? ext.t('phone.online') : a.fromPhone ? ext.t('phone.fromPhone') : ext.t('phone.local'), a.agentName, a.at ? ext.timeAgo(new Date(a.at).toISOString()) : '']
                .filter(Boolean)
                .join(' · '),
            }),
          ),
          el('span', { class: 'artifacts-chev', text: '›' }),
        );
      fill(root, el('section', { class: 'group' }, items.map(row)));
    };
    fill(root, ext.spinner());
    ext.on('pageOpen', load);
    ext.on('connected', load);
    await load();
  }

  // A local page: its HTML runs in view.html, a page of the same site loaded in a sandboxed frame
  // without allow-same-origin, so its scripts can't reach the phone page (or the pairing saved there).
  async function renderPage(ext) {
    const { el, fill, root } = ext;
    ext.setTitle(ext.params.name || '');
    fill(root, ext.spinner());
    let res;
    try {
      res = await ext.call('artifactHtml', ext.params.key);
    } catch (err) {
      return ext.live() && fill(root, ext.empty(ext.errorText(err)));
    }
    if (!ext.live()) return;
    if (!res || res.error) return fill(root, ext.empty(ext.errorText(res || { error: 'notFound' })));
    const frame = el('iframe', {
      class: 'artifacts-frame',
      src: 'view.html',
      sandbox: 'allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals',
      referrerpolicy: 'no-referrer',
      title: res.name || '',
    });
    const onMessage = (ev) => {
      if (ev.source !== frame.contentWindow || ev.data?.type !== 'view-ready') return;
      window.removeEventListener('message', onMessage);
      frame.contentWindow.postMessage({ type: 'view-html', html: res.html }, '*');
    };
    window.addEventListener('message', onMessage);
    ext.onLeave(() => window.removeEventListener('message', onMessage));
    ext.fullBleed(true);
    fill(root, frame);
  }

  function renderNew(ext) {
    const { el, root } = ext;
    ext.setTitle(ext.t('phone.new'));
    const team = ext.agents();
    if (!team.length) return root.replaceChildren(ext.empty(ext.t('phone.noAgents')));
    const who = el('select', {}, team.map((a) => new Option(a.running ? a.name : `${a.name} (${ext.t('phone.away')})`, a.id)));
    const kind = el('select', {}, new Option(ext.t('phone.kindLocal'), 'local'), new Option(ext.t('phone.kindOnline'), 'online'));
    const text = el('textarea', { rows: 6, placeholder: ext.t('phone.placeholder') });
    const send = el('button', { type: 'submit', class: 'primary', text: ext.t('phone.ask') });
    const form = el(
      'form',
      {
        class: 'agent-form',
        onsubmit: async (ev) => {
          ev.preventDefault();
          const what = text.value.trim();
          if (!what) {
            text.focus();
            return ext.toast(ext.t('phone.err.empty'), true);
          }
          send.disabled = true;
          try {
            const req = await ext.call('artifactRequest', who.value, kind.value, what);
            if (!req?.text) throw new Error(ext.t('phone.err.left'));
            await ext.message(who.value, req.text);
            ext.toast(ext.t('phone.asked', { name: who.selectedOptions[0]?.textContent || '' }));
            ext.openAgent(who.value);
          } catch (err) {
            send.disabled = false;
            ext.toast(ext.errorText(err), true);
          }
        },
      },
      ext.field(ext.t('phone.who'), who),
      ext.field(ext.t('phone.kind'), kind, ext.t('phone.kindHint')),
      ext.field(ext.t('phone.what'), text),
      el('div', { class: 'form-actions' }, el('button', { type: 'button', text: ext.t('phone.cancel'), onclick: () => ext.back() }), send),
    );
    root.replaceChildren(form);
    text.focus();
  }

  MiniOfficePhone.extension({
    render(ext) {
      if (ext.view === 'page') return renderPage(ext);
      if (ext.view === 'new') return renderNew(ext);
      return renderList(ext);
    },

    async summary(ext) {
      const items = (await ext.call('artifacts', ext.office, known(ext)))?.items || [];
      return items.length ? ext.t(items.length === 1 ? 'phone.sumOne' : 'phone.sumMany', { n: items.length }) : '';
    },
  });
})();
