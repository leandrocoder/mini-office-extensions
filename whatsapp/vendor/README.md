# baileys and qrcode for the WhatsApp extension

The app has no npm packages for extensions, so `baileys` (the WhatsApp Web protocol) and `qrcode`
come built into one CommonJS file: `node-deps.js` exports `{ baileys, QRCode }`. `wasm/` is the
cryptography of `baileys-core`, which that file loads from here.

- `node-deps-entry.js` lists what goes in.
- `node-deps-packages.json` has the exact versions, `node-deps-LICENSES.txt` their licenses.

To build it again, in any empty folder: `sh <repo>/whatsapp/vendor/build.sh`. To update, change the
versions in `node-deps-packages.json` first. Only take `baileys` from the official package: there
are many copies with similar names that steal sessions.
