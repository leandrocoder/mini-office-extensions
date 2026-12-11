# Readme

Reads the README of the office's repos, right in the app. It follows the office picked on the top
bar.

## The side bar

When the office folder holds several git repos (at any depth up to 4 folders), the app's side bar
shows them as a file tree:

- the folders on the way to each repo
- each repo (📦), with how many Markdown files it has
- inside a repo, its Markdown files in their folders, README first

Clicking a repo opens its README; the arrow folds it open or shut. When the office folder is a repo
itself, its files are at the top. A folder without git shows the Markdown files found in it.
`node_modules`, `vendor`, `dist`, `build` and hidden folders are skipped, and git's ignored files
are left out.

## Reading

- Links to other files of the office open on the same screen: Markdown is rendered, other text
  shows as code, pictures show as pictures, and a folder opens its README.
- `#anchors` scroll to the heading, as on GitHub. A link starting with `/` goes from the repo's root.
- Web links open in the browser. Links that leave the office's folder dont open.
- **Back** and **Forward** (or the mouse's side buttons) walk the history, back to where you were
  on the page.
- **Show in folder** shows the file in the Finder/Explorer, and ↻ looks for the files again.
- A file that changed on disk shows its new text when you come back to the window.
- The last file read in each office opens again next time.

The README's own pictures show; pictures from the internet (badges, for example) dont load in the
app, so their text shows instead. HTML in the README is cleaned before it shows (no scripts, forms
or frames).

The palette (`⌘P`) has **Readme: <office>**.

## Memory

The Markdown reader (marked and DOMPurify, built into `vendor/markdown.min.js`, see
`vendor/README.md`) loads when the screen opens. Closing the screen drops it, along with the tree
and the page, so nothing of it runs or stays in memory while it is closed.
