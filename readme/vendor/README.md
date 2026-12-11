# Markdown for the Readme extension

`renderer.js` runs in the page and cannot import npm packages, so marked and DOMPurify come as one
plain script: `markdown.min.js` sets `window.MiniOfficeMarkdown` (`{ Marked, DOMPurify }`), and
`renderer.js` loads it when the screen opens.

- Versions: marked 18.4.1 (MIT, see `marked.LICENSE`), DOMPurify 3.5.1 (Apache-2.0 or MPL-2.0, see
  `dompurify.LICENSE`).
- `markdown-entry.js` lists what goes in.

To build it again (any empty folder works, nothing is added to this repo):

```sh
npm install marked@18.4.1 dompurify@3.5.1 esbuild
cp <repo>/readme/vendor/markdown-entry.js entry.js
npx esbuild entry.js --bundle --minify --format=iife --global-name=MiniOfficeMarkdown \
  --target=chrome120 --legal-comments=inline \
  "--banner:js=/* marked 18.4.1 (MIT, see marked.LICENSE) and DOMPurify 3.5.1 (Apache-2.0 or MPL-2.0, see dompurify.LICENSE). Built by esbuild, see README.md. */" \
  --outfile=<repo>/readme/vendor/markdown.min.js
```
