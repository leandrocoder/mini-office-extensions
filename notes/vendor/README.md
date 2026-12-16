# The editor for the Notes extension

`renderer.js` runs in the page and cannot import npm packages, so CodeMirror 6 with Markdown comes as
one plain script: `editor.min.js` sets `window.MiniOfficeNotesCM`, and `../editor.js` sets up the
editor with it. Both load when the screen first opens.

- `editor-entry.js` lists what goes in. Using something new in `editor.js` means adding it there and
  building again.
- The versions are the ones in `code/vendor/editor-packages.json`: keep the two extensions together.
- `LICENSES.txt` has the license of every package in the bundle (all MIT).

To build it again (any empty folder works, nothing is added to this repo):

```sh
npm init -y
npm install esbuild $(node -p "Object.entries(require('<repo>/code/vendor/editor-packages.json')).map(([k, v]) => k + '@' + v).join(' ')")
cp <repo>/notes/vendor/editor-entry.js entry.js
npx esbuild entry.js --bundle --minify --format=iife --global-name=MiniOfficeNotesCM \
  --target=chrome120 --legal-comments=none \
  "--banner:js=/* CodeMirror 6 (MIT); licenses in LICENSES.txt. Built by esbuild, see README.md. */" \
  --outfile=<repo>/notes/vendor/editor.min.js
```

The icons of the find box (in `editor.js`) are
[Codicons](https://github.com/microsoft/vscode-codicons) (CC BY 4.0).
