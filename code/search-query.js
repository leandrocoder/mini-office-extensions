// What the search box asks, as a function that finds its matches in a line. Same rules as the find
// box of the editor (CodeMirror): case, whole word and JavaScript regular expressions.

const WORD = '[\\p{L}\\p{N}_]';

// Throws a SyntaxError when the regular expression is wrong.
function matcher({ text, caseSensitive, wholeWord, regexp }) {
  let source = regexp ? text : text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
  if (wholeWord) source = `(?<!${WORD})(?:${source})(?!${WORD})`;
  const re = new RegExp(source, caseSensitive ? 'gu' : 'giu');
  return function* (line) {
    re.lastIndex = 0;
    for (let m = re.exec(line); m; m = re.exec(line)) {
      if (m[0]) yield [m.index, m[0].length];
      else re.lastIndex += line.codePointAt(re.lastIndex) > 0xffff ? 2 : 1; // an empty match: go on
    }
  };
}

module.exports = { matcher };
