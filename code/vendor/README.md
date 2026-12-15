# The editor for the Code extension

`renderer.js` runs in the page and cannot import npm packages, so CodeMirror 6 (with its languages),
marked and DOMPurify come as one plain script: `editor.min.js` sets `window.MiniOfficeCode`, and
`renderer.js` loads it when the screen opens. The phone's editor (`phone.js`) uses the same file: `main.js` sends it
the first time and the phone keeps it, asking again only with its hash.

- `editor-entry.js` lists what goes in. Using something new from these packages in `renderer.js`
  means adding it there and building again.
- `editor-packages.json` has the exact versions, and `LICENSES.txt` the license of every package in
  the bundle (CodeMirror and marked are MIT, DOMPurify is Apache-2.0 or MPL-2.0).

To build it again (any empty folder works, nothing is added to this repo):

```sh
npm init -y
npm install esbuild $(node -p "Object.entries(require('<repo>/code/vendor/editor-packages.json')).map(([k, v]) => k + '@' + v).join(' ')")
cp <repo>/code/vendor/editor-entry.js entry.js
npx esbuild entry.js --bundle --minify --format=iife --global-name=MiniOfficeCode \
  --target=chrome120 --legal-comments=none \
  "--banner:js=/* CodeMirror 6 (MIT), marked (MIT) and DOMPurify (Apache-2.0 or MPL-2.0); versions in editor-packages.json, licenses in LICENSES.txt. Built by esbuild, see README.md. */" \
  --outfile=<repo>/code/vendor/editor.min.js
```

`LICENSES.txt` comes from the license file of each package esbuild put in the bundle (its
`--metafile` lists them).

## highlight.js (main process)

The phone has no editor, so `main.js` colors the code for it with the same grammars:
`highlight.js` is a CommonJS build of `highlight-entry.js` (the Lezer parsers of the same packages,
versions in `editor-packages.json`). `highlight(language, text)` returns the colored stretches as
`[from, to, class, ...]`; the classes are the editor's color groups and `phone.css` paints them.
It loads on the first file the phone opens. To build it again, in the same folder as above:

```sh
cp <repo>/code/vendor/highlight-entry.js hl-entry.js
npx esbuild hl-entry.js --bundle --minify --platform=node --format=cjs --legal-comments=none \
  "--banner:js=/* Lezer grammars of CodeMirror 6 (MIT) for coloring code in the main process; versions in editor-packages.json, licenses in LICENSES.txt. Built by esbuild, see README.md. */" \
  --outfile=<repo>/code/vendor/highlight.js
```

The language of a file comes from `langs.js`, a copy of the maps in `renderer.js`
(`test/code-langs.test.js` checks they stay the same).

## Icons

`main.js` reads these and sends them to the window when the screen opens (the page cannot load a font
file from an extension's address, so the font goes as bytes):

- `seti.woff`: the file icons of VS Code's default icon theme, copied from its `theme-seti` extension
  ([Seti UI](https://github.com/jesseweed/seti-ui), MIT).
- `icons.json`: the icon and color of each file name and extension in that theme, plus the paths of the
  [Codicons](https://github.com/microsoft/vscode-codicons) the buttons use (CC BY 4.0).

To build `icons.json` again, with VS Code installed and `npm install @vscode/codicons` (0.0.46-24) in the
same folder as above. Copy `seti.woff` from the same VS Code, because the two go together:

```sh
VSCODE="/Applications/Visual Studio Code.app/Contents/Resources/app/extensions"
cp "$VSCODE/theme-seti/icons/seti.woff" <repo>/code/vendor/
node <repo>/code/vendor/icons-build.js "$VSCODE" node_modules/@vscode/codicons
```

A new button icon goes in the `CODICONS` list of `icons-build.js`.
