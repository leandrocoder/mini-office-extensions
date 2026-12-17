# Draw

[Excalidraw](https://github.com/excalidraw/excalidraw) inside Mini Office, with as many drawings as you
want in each office.

- **Drawings**: the list on the left has a picture of each drawing, the last changed first. **New
  drawing** starts one; the buttons on a drawing duplicate or delete it (with **Undo**). Change the name
  at the top of the drawing. The button next to the name hides the list, for more room to draw.
- **Saving**: everything saves by itself, a moment after each change.
- **The editor** is the whole Excalidraw: shapes, arrows that stick to shapes, free drawing, text,
  images, frames, the shapes library, light and dark. Paste a Mermaid diagram to turn it into shapes.
- **Arrows on shapes**: take the end of an arrow near the middle of a side and it snaps there (a dot
  shows the place). With ⌥ (Alt) it stays at the exact point you pick, and with ⌘ (Ctrl) it does not
  stick. **Preferences**, in the editor's menu, turns this on and off.
- **Files**: the button next to **New drawing** (or dropping the file on the canvas) imports
  `.excalidraw` files, each one as a new drawing. The editor's menu saves the drawing as a file that opens in
  excalidraw.com, and exports PNG and SVG.
- **Palette (⌘P)**: "New drawing" and every drawing of the office.
- The same drawing can be open in two windows: what you draw in one shows up in the other.

It works without internet. There is no live collaboration with other people and no AI features: those
need Excalidraw's servers. Chinese text uses a font of your computer, because Excalidraw's own has 12 MB.

## Where the drawings are

In `<data>/extension-data/draw/drawings/`, two files for each: `<id>.excalidraw` (the drawing, in
Excalidraw's format) and `<id>.json` (its name, office, dates and picture). Deleted drawings stay in
`trash/` for 30 days.

The editor is built into `vendor/`, see [vendor/README.md](vendor/README.md).
