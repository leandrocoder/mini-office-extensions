// What the Code extension's main process needs to color code for the phone, built into
// vendor/highlight.js: the same Lezer grammars as the editor, without the editor.
import { highlightTree, tagHighlighter, tags as t } from '@lezer/highlight';
import { StreamLanguage } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { markdown } from '@codemirror/lang-markdown';
import { python } from '@codemirror/lang-python';
import { xml } from '@codemirror/lang-xml';
import { yaml } from '@codemirror/lang-yaml';
import { sql } from '@codemirror/lang-sql';
import { rust } from '@codemirror/lang-rust';
import { go } from '@codemirror/lang-go';
import { java } from '@codemirror/lang-java';
import { cpp } from '@codemirror/lang-cpp';
import { php } from '@codemirror/lang-php';
import { shell } from '@codemirror/legacy-modes/mode/shell';
import { ruby } from '@codemirror/legacy-modes/mode/ruby';
import { swift } from '@codemirror/legacy-modes/mode/swift';
import { toml } from '@codemirror/legacy-modes/mode/toml';
import { dockerFile } from '@codemirror/legacy-modes/mode/dockerfile';
import { kotlin, csharp, dart, scala } from '@codemirror/legacy-modes/mode/clike';
import { lua } from '@codemirror/legacy-modes/mode/lua';
import { diff } from '@codemirror/legacy-modes/mode/diff';
import { properties } from '@codemirror/legacy-modes/mode/properties';
import { powerShell } from '@codemirror/legacy-modes/mode/powershell';

// The color groups of the editor (renderer.js), as class names the phone styles.
const groups = tagHighlighter([
  { tag: [t.keyword, t.operatorKeyword, t.modifier, t.controlKeyword], class: 'k' },
  { tag: [t.string, t.special(t.string), t.regexp], class: 's' },
  { tag: [t.number, t.bool, t.null, t.atom], class: 'n' },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], class: 'c' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], class: 'f' },
  { tag: [t.typeName, t.className, t.namespace], class: 't' },
  { tag: [t.propertyName, t.attributeName], class: 'p' },
  { tag: [t.tagName], class: 'g' },
  { tag: [t.operator, t.punctuation, t.separator], class: 'o' },
  { tag: [t.meta, t.annotation, t.processingInstruction], class: 'm' },
  { tag: t.heading, class: 'h' },
  { tag: [t.link, t.url], class: 'l' },
  { tag: [t.inserted], class: 'i' },
  { tag: [t.deleted, t.invalid], class: 'd' },
]);

const stream = (mode) => StreamLanguage.define(mode);
const LANGS = {
  js: () => javascript(),
  jsx: () => javascript({ jsx: true }),
  ts: () => javascript({ typescript: true }),
  tsx: () => javascript({ typescript: true, jsx: true }),
  json: () => json(),
  css: () => css(),
  html: () => html(),
  md: () => markdown(),
  py: () => python(),
  xml: () => xml(),
  yaml: () => yaml(),
  sql: () => sql(),
  rust: () => rust(),
  go: () => go(),
  java: () => java(),
  cpp: () => cpp(),
  php: () => php(),
  shell: () => stream(shell),
  ruby: () => stream(ruby),
  swift: () => stream(swift),
  toml: () => stream(toml),
  docker: () => stream(dockerFile),
  kotlin: () => stream(kotlin),
  csharp: () => stream(csharp),
  dart: () => stream(dart),
  scala: () => stream(scala),
  lua: () => stream(lua),
  diff: () => stream(diff),
  props: () => stream(properties),
  ps: () => stream(powerShell),
};
const parsers = new Map();

function parserFor(key) {
  if (!LANGS[key]) return null;
  if (!parsers.has(key)) {
    const lang = LANGS[key]();
    parsers.set(key, (lang.language || lang).parser);
  }
  return parsers.get(key);
}

// The colored stretches of `text` in language `key`: a flat list [from, to, class, ...], or null
// when the language is not known.
export function highlight(key, text) {
  const parser = parserFor(key);
  if (!parser) return null;
  const out = [];
  highlightTree(parser.parse(text), groups, (from, to, cls) => {
    const last = out.length - 3;
    if (last >= 0 && out[last + 1] === from && out[last + 2] === cls) out[last + 1] = to;
    else out.push(from, to, cls);
  });
  return out;
}
