#!/bin/sh
# Builds node-deps.js again. Run it in an empty folder: nothing is added to this repo but the result.
set -e
here=$(cd "$(dirname "$0")" && pwd)
[ -f package.json ] || npm init -y >/dev/null
[ -d node_modules/baileys ] || npm install --ignore-scripts --legacy-peer-deps esbuild "baileys@$(node -p "require('$here/node-deps-packages.json').baileys")" "qrcode@$(node -p "require('$here/node-deps-packages.json').qrcode")"
cp "$here/node-deps-entry.js" entry.js
# baileys-core finds its .wasm next to its own file, which in the bundle is node-deps.js.
npx esbuild entry.js --bundle --minify --platform=node --format=cjs --legal-comments=none \
  --external:jimp --external:sharp --external:audio-decode --external:link-preview-js --external:better-sqlite3 \
  --define:import.meta.url=__bundleUrl --metafile=meta.json \
  "--banner:js=/* baileys and qrcode (MIT) with their dependencies; versions in node-deps-packages.json, licenses in node-deps-LICENSES.txt. Built by esbuild, see README.md. */const __bundleUrl = require('url').pathToFileURL(__filename).href;" \
  --outfile="$here/node-deps.js"
mkdir -p "$here/wasm"
cp node_modules/baileys-core/dist/wasm/*.wasm "$here/wasm/"
