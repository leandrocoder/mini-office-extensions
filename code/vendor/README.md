# The editor for the Code extension

`renderer.js` runs in the page and cannot import npm packages, so CodeMirror 6 (with its languages),
marked and DOMPurify come as one plain script: `editor.min.js` sets `window.MiniOfficeCode`, and
`renderer.js` loads it when the screen opens.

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
