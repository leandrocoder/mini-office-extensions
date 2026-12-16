# three.js for the office map

`renderer.js` runs in the page and cannot import npm packages, so three.js comes as a plain
script: `three.min.js` sets `window.MiniOfficeThree`, and `renderer.js` loads it the first time the
map opens.

- Version: three.js 0.187.0 (MIT, see `three.LICENSE`).
- Only the parts listed in `three-entry.js` are in it. Using something new from three.js in
  `renderer.js` or `avatars/avatar.js` means adding it there and building again.

To build it again (any empty folder works, nothing is added to this repo):

```sh
npm install three@0.187.0 esbuild
cp <repo>/office-map/vendor/three-entry.js entry.js
npx esbuild entry.js --bundle --minify --format=iife --global-name=MiniOfficeThree \
  --target=chrome120 --legal-comments=inline \
  "--banner:js=/* three.js 0.187.0 (MIT License, see three.LICENSE), only the parts in three-entry.js. Built by esbuild, see README.md. */" \
  --outfile=<repo>/office-map/vendor/three.min.js
```
