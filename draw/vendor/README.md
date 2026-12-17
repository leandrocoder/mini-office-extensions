# The editor for the Draw extension

`renderer.js` runs in the page and cannot import npm packages, so Excalidraw and React come built in
`excalidraw/`: `editor.js` (an ES module, with the parts that load only when needed in `chunks/`),
`editor.css` and `fonts/`. Do not edit that folder, it is made by `build.js`.

- `excalidraw-entry.js` lists what `renderer.js` can use.
- `excalidraw-packages.json` has the exact versions, and `LICENSES.txt` the license of every package in
  the bundle (Excalidraw is MIT). Excalidraw is a preview its team
  publishes (the `next` tag on npm), close to what runs on excalidraw.com: the last stable one, 0.18.1, only
  holds elbow arrows at a point of a shape, not the simple ones. Go back to a stable version when one with that is out.
- `image-resize.js` replaces the packages Excalidraw shrinks big images with, which the window's
  Content Security Policy blocks.

`build.js` also leaves out the languages Mini Office does not have, the Chinese font (12 MB) and the
address Excalidraw would download fonts from (`PATCHES`; the build stops when a new version changed
the code they look for).

To build it again (in any empty folder, nothing is added to this repo):

```sh
npm init -y
npm install --ignore-scripts esbuild $(node -p "Object.entries(require('<repo>/draw/vendor/excalidraw-packages.json')).map(([k, v]) => k + '@' + v).join(' ')")
node <repo>/draw/vendor/build.js
```

Exporting an SVG with text writes two warnings in the console ("Failed to use workers for subsetting",
"Skipped glyph subsetting"): the policy blocks that step too, and the SVG gets the whole font instead.
