# web-push and qrcode for the Remote extension

`main.js` runs in the app's main process, which has no npm packages of its own, so `web-push` (the
phone notifications) and `qrcode` (the pairing QR code) come built into one CommonJS file:
`node-deps.js` exports `{ webpush, QRCode }`.

- `node-deps-entry.js` lists what goes in.
- `node-deps-packages.json` has the exact versions, and `node-deps-LICENSES.txt` the license of every
  package in the bundle (web-push is MPL-2.0, qrcode and the rest MIT or similar).

To build it again (any empty folder works, nothing is added to this repo):

```sh
npm init -y
npm install esbuild $(node -p "Object.entries(require('<repo>/remote/vendor/node-deps-packages.json')).map(([k, v]) => k + '@' + v).join(' ')")
cp <repo>/remote/vendor/node-deps-entry.js entry.js
npx esbuild entry.js --bundle --minify --platform=node --format=cjs --legal-comments=none \
  "--banner:js=/* web-push and qrcode (MIT and MPL-2.0); versions in node-deps-packages.json, licenses in node-deps-LICENSES.txt. Built by esbuild, see README.md. */" \
  --outfile=<repo>/remote/vendor/node-deps.js
```

`node-deps-LICENSES.txt` comes from the license file of each package esbuild put in the bundle (its
`--metafile` lists them).
