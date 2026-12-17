// Open project extension, window part: two buttons (on the top bar, see "bar" in extension.json)
// and two palette commands that open the current office's folder in VS Code or in the file manager.
MiniOffice.extension((ext) => {
  if (ext.remote) return; // a window in a browser: these apps would open on the computer
  const platform = document.documentElement.classList;
  const filesApp = platform.contains('platform-darwin') ? 'Finder' : platform.contains('platform-win32') ? 'Explorer' : ext.t('files');

  const CODE_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8 7-5 5 5 5M16 7l5 5-5 5M13.5 4.5l-3 15"/></svg>';
  const FOLDER_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4.2l2 2h8.8A1.5 1.5 0 0 1 21 9.5v8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/></svg>';

  // The office picked on the top bar; older apps: the open agent's.
  const project = () => (typeof ext.offices.current === 'function' && ext.offices.current()) || ext.agents.active()?.cwd || null;
  const projectName = () => {
    const cwd = project();
    return cwd ? ext.offices.get(cwd).name || ext.ui.tildify(cwd) : '';
  };

  const toast = (opts) => (typeof ext.ui.toast === 'function' ? ext.ui.toast(opts) : console.warn('[open-project]', opts.text, opts.detail || ''));

  async function open(channel, app) {
    const cwd = project();
    if (!cwd) return toast({ text: ext.t('error.noProject'), tone: 'error' });
    const res = await ext.invoke(channel, cwd).catch((err) => ({ error: String(err?.message || err) }));
    if (res?.error) toast({ text: ext.t('error.failed', { app }), detail: res.error, tone: 'error' });
  }

  const title = (app) => () => (project() ? ext.t('open', { name: projectName(), app }) : ext.t('error.noProject'));
  const openEditor = () => open('editor', 'VS Code');
  const openFiles = () => open('reveal', filesApp);

  ext.buttons.add({ icon: CODE_SVG, title: title('VS Code'), run: openEditor });
  ext.buttons.add({ icon: FOLDER_SVG, title: title(filesApp), run: openFiles });

  ext.palette.add(() =>
    project()
      ? [
          { icon: '🧑‍💻', label: ext.t('open', { name: projectName(), app: 'VS Code' }), run: openEditor },
          { icon: '📂', label: ext.t('open', { name: projectName(), app: filesApp }), run: openFiles },
        ]
      : [],
  );

  // The titles name the office: they follow the one picked on the top bar.
  if (typeof ext.offices.onChange === 'function') ext.offices.onChange(() => ext.buttons.refresh());
});
