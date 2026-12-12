const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createRemoteUi, MIN_LOADER } = require('../remote/ui');

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'remote-ui-'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<main id="view"></main>');
  fs.writeFileSync(path.join(dir, 'styles.css'), 'main{}');
  fs.writeFileSync(path.join(dir, 'app.js'), 'var app = 1;');
  return { dir, avatar: () => 'var avatar = 1;', version: '1.0.0' };
}

test('sends the files when the phone has no copy or an old one', () => {
  const ui = createRemoteUi(fixture());
  const first = ui.get({ have: '', loader: MIN_LOADER });
  assert.match(first.hash, /^[0-9a-f]{24}$/);
  assert.deepStrictEqual(first.files, { html: '<main id="view"></main>', css: 'main{}', js: ['var avatar = 1;', 'var app = 1;'] });
  assert.strictEqual(first.build.commit, 'Remote 1.0.0');
  assert.ok(ui.get({ have: 'old', loader: MIN_LOADER }).files);
});

test('sends only the hash when the phone already has this version', () => {
  const ui = createRemoteUi(fixture());
  const { hash, build } = ui.get({ loader: MIN_LOADER });
  assert.deepStrictEqual(ui.get({ have: hash, loader: MIN_LOADER }), { hash, build });
});

test('changes the hash when a file, the avatar or the version changes', async () => {
  const f = fixture();
  const before = createRemoteUi(f).get({ loader: MIN_LOADER }).hash;
  await new Promise((r) => setTimeout(r, 20)); // a different mtime
  fs.writeFileSync(path.join(f.dir, 'app.js'), 'var app = 2;');
  const after = createRemoteUi(f).get({ loader: MIN_LOADER });
  assert.notStrictEqual(after.hash, before);
  assert.deepStrictEqual(after.files.js, ['var avatar = 1;', 'var app = 2;']);
  assert.notStrictEqual(createRemoteUi({ ...f, avatar: () => 'var avatar = 22;' }).get({ loader: MIN_LOADER }).hash, after.hash);
  assert.notStrictEqual(createRemoteUi({ ...f, version: '1.0.1' }).get({ loader: MIN_LOADER }).hash, after.hash);
});

test('refuses a loader older than the UI needs', () => {
  const ui = createRemoteUi(fixture());
  assert.deepStrictEqual(ui.get({ have: '', loader: 0 }), { error: 'loaderOld' });
  assert.deepStrictEqual(ui.get({ have: '' }), { error: 'loaderOld' });
});

test('serves the real phone UI files of the extension', () => {
  const res = createRemoteUi().get({ loader: MIN_LOADER });
  assert.match(res.files.html, /id="view"/);
  assert.match(res.files.js[1], /MoLoader\.onReady/);
});
