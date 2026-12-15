const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { codicons, seti } = require('../code/vendor/icons.json');

const src = fs.readFileSync(path.join(__dirname, '..', 'code', 'renderer.js'), 'utf8');

test('every button icon the window uses is in icons.json', () => {
  const used = [
    ...src.matchAll(/iconButton\('[^']*', '([a-z-]+)'/g),
    ...src.matchAll(/codicon\('([a-z-]+)'\)/g),
    ...src.matchAll(/option\('\w+', '([a-z-]+)'/g),
    ...src.matchAll(/'((?:arrow|chevron|eye)[a-z-]*)'/g),
  ].map((m) => m[1]);
  assert.ok(used.length > 15);
  for (const name of used) assert.ok(codicons[name], name);
});

test('every file name and extension has an icon with a character', () => {
  for (const id of [seti.file, ...Object.values(seti.names), ...Object.values(seti.exts)]) {
    const [char, color] = seti.icons[id];
    assert.ok(char >= 0xe000, id);
    if (color) assert.match(color, /^#[0-9a-f]{6}$/i, id); // without one it takes the text's color
  }
  assert.strictEqual(seti.exts.js, 'javascript');
  assert.strictEqual(seti.names.dockerfile, 'docker');
});
