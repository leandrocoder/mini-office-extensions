const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { langKey } = require('../code/langs');
const { highlight } = require('../code/vendor/highlight');

// The maps of renderer.js (the window), read from its source.
function rendererMaps() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'code', 'renderer.js'), 'utf8');
  const take = (name) => new Function(`return ${src.match(new RegExp(`const ${name} = (\\{[\\s\\S]*?\\});`))[1]}`)();
  return { EXT_LANG: take('EXT_LANG'), NAME_LANG: take('NAME_LANG') };
}

test('the main process and the window give files the same language', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'code', 'langs.js'), 'utf8');
  const mine = (name) => new Function(`return ${src.match(new RegExp(`const ${name} = (\\{[\\s\\S]*?\\});`))[1]}`)();
  const theirs = rendererMaps();
  assert.deepStrictEqual(mine('EXT_LANG'), theirs.EXT_LANG);
  assert.deepStrictEqual(mine('NAME_LANG'), theirs.NAME_LANG);
});

test('langKey reads the name and the extension', () => {
  assert.strictEqual(langKey('src/app.tsx'), 'tsx');
  assert.strictEqual(langKey('Dockerfile'), 'docker');
  assert.strictEqual(langKey('.env.local'), 'shell');
  assert.strictEqual(langKey('notes.unknown'), null);
});

test('every language of the map has colors', () => {
  const keys = new Set([...Object.values(rendererMaps().EXT_LANG), ...Object.values(rendererMaps().NAME_LANG)]);
  for (const key of keys) assert.ok(Array.isArray(highlight(key, 'a = "b" # c\n')), key);
  assert.strictEqual(highlight('nope', 'x'), null);
});

test('colors are [from, to, class] stretches in order', () => {
  const text = 'const a = 1; // hi\nfunction f(x) { return "s"; }';
  const spans = highlight('js', text);
  assert.strictEqual(spans.length % 3, 0);
  const at = (word, after = '') => {
    const from = text.indexOf(after + word) + after.length;
    for (let i = 0; i < spans.length; i += 3) if (spans[i] === from && spans[i + 1] === from + word.length) return spans[i + 2];
    return null;
  };
  assert.strictEqual(at('const'), 'k');
  assert.strictEqual(at('// hi'), 'c');
  assert.strictEqual(at('"s"'), 's');
  assert.strictEqual(at('f', 'function '), 'f');
  for (let i = 3; i < spans.length; i += 3) assert.ok(spans[i] >= spans[i - 2]);
});
