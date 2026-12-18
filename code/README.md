# Code

A code editor for the office picked on the top bar, right in the app.

## The side bar

The app's side bar shows every file of the office folder as a tree that looks like VS Code's
explorer, with the file icons of its default theme (Seti). Folders have an arrow and a folder icon,
open or closed.

- git repos have a repo icon on the right, at any depth, so an office with several repos shows all
  of them
- what git ignores (`node_modules`, build output, logs...) is hidden. Outside git, `node_modules`,
  `dist`, `build` and the like count as ignored

The buttons next to the folder's name show with the mouse over the side bar: show the ignored files
(dimmed), read the open folders again (they also read again when you come back to the window) and
collapse every folder.

The right button opens a menu:

- on a file: open, open with the default app, show in folder, copy the path (whole or from the
  office's folder), rename, duplicate and move to trash, plus a new file or folder next to it
- on a folder: a new file or folder in it, show in folder, copy the path, rename and move to trash
- on the empty space or the office's name: the same for the office's folder, but rename and trash

New names are typed in the tree: `Enter` takes the name, Esc drops it. Nothing is written over: a name
that is taken gives an error. Open tabs follow a file or folder you rename, with their unsaved text.
What you delete goes to the system's trash, and it asks first.

Drag a file or folder to move it: on a folder it goes inside, on a file it goes next to that file, and
on the empty space it goes to the office's folder. A closed folder opens when you wait over it. The
message that says it moved has **Undo**. Links and imports in other files are not changed.

## Editing

- A file opens in a tab. Tabs with changes not saved have a dot; closing one asks first.
- CodeMirror, with the colors of the language (JavaScript/TypeScript, JSON, CSS, HTML, Markdown,
  Python, Go, Rust, Java, C/C++, PHP, SQL, YAML, XML, shell, Ruby, Swift, Kotlin, C#, TOML,
  Dockerfile and more), line numbers, folding, bracket matching, multiple cursors and the file's
  own indent (tabs or spaces).
- Suggestions while you type: the words already in the file, plus what the language knows (names
  in scope in JavaScript/TypeScript, properties and values in CSS, tags and attributes in HTML,
  keywords in Python, Go, SQL and others). `Enter` or `Tab` takes one, `Ctrl+Space` opens the list.
  There are no suggestions in Markdown. It doesnt know types or other files: no IntelliSense like
  VS Code.
- `⌘S` saves. When the file changed on disk after you opened it (an
  agent edited it, for example), saving asks before writing over it.
- A tab without changes shows the new text when the file changes on disk.
- Esc closes the suggestions, then the search, then leaves the editor; one more closes the screen.
- Saving only writes files that exist. To create, rename or delete one, use the tree's menu.

## Find and replace

The box works like VS Code's. The keys in parentheses are for Windows and Linux.

- `⌘F` (`Ctrl+F`) opens it with the selection or the word at the cursor, `⌥⌘F` (`Ctrl+H`) opens it
  with the replace field.
- `Enter` and `Shift+Enter` go to the next and the previous match, and so do `⌘G` and `⇧⌘G` (`F3` and
  `Shift+F3`), also from the text.
- The options are match case (`⌥⌘C`, `Alt+C`), whole word (`⌥⌘W`, `Alt+W`), regular expression
  (`⌥⌘R`, `Alt+R`) and find in selection (`⌥⌘L`, `Alt+L`).
- In the replace field `Enter` replaces one match and `⌘Enter` (`Ctrl+Alt+Enter`) all of them.
  Preserve case (`⌥⌘P`, `Alt+P`) keeps the case of what it replaces. With a regular expression, `$1`,
  `$&`, `\n` and `\t` work.

## Search in every file

`⇧⌘F` (`Ctrl+Shift+F`), the magnifying glass next to the folder's name or the palette (`⌘P`) show the
search in place of the tree. With text selected in the editor, it looks for that text.

- It searches while you type, with the same options as the find box: match case, whole word and
  regular expression. Results come by file, with the line of each match; a click on one opens the
  file with the match selected.
- It looks in what the tree shows with the ignored files hidden, in every repo of the office.
  Ignored files are never searched, nor are pictures, binaries and files over 5 MB.
- Tabs with changes not saved are searched as they are on the screen.
- It shows up to 2,000 matches and stops after 15 seconds, saying so. Regular expressions match inside
  one line, and skip lines over 5,000 characters (minified code).
- `↓` and `↑` walk the results, `Enter` opens one. Esc in the search goes back to the tree.
- It only searches: there is no replace in every file, and it isnt on the phone.

## Markdown

Markdown files open rendered, with **Edit** / **Preview** (a double click on the page edits too).

- Links to other files of the office open in a tab (a folder opens its README), `#anchors` scroll to
  the heading and `#L12` goes to line 12. A link starting with `/` goes from the repo's root.
- Web links open in the browser. Links that leave the office's folder dont open.
- The README's own pictures show; pictures from the internet (badges, for example) dont load in the
  app, so their text shows instead. HTML is cleaned before it shows (no scripts, forms or frames).

**Back** and **Forward** (or the mouse's side buttons) walk the files you opened. Pictures open as
pictures; other files that are not text open with the default app.

The tabs of each office open again next time. The palette (`⌘P`) has **Code: <office>**.

## On the phone

With the [Remote](../remote/) extension, **Code** is in the phone's side menu too (`phone.js`):

- The office's folders one screen at a time, git repos marked with 📦. ◐ shows the ignored files.
- A file shows with line numbers and the same colors as the editor (the computer works them out
  with the editor's grammars and sends them), Markdown rendered (with **Show source**) and pictures as pictures.
  Links to other files of the office open them; a link to a folder opens its README.
- ✎ edits with the same editor as the computer (CodeMirror): colors while you type, suggestions,
  closing brackets and undo. The editor (about 1.2 MB) comes from the computer the first time and
  stays on the phone; it only downloads again when the extension updates it. If it cant load, the
  editor is a plain text box.
- The file and the editor fill the screen from edge to edge, with the code in the same size (16px,
  so iPhone doesnt zoom in when you type). **Discard** and **Save** sit in the top bar, where ✎ was.
- **Save** writes the file and asks first when it changed on the computer after you opened it.
  Text you did not save stays while the page is open: the file shows **Not saved** and a dot in its
  folder, and **Discard** drops it.

## Memory

The editor (CodeMirror, marked and DOMPurify, built into `vendor/editor.min.js`, see
`vendor/README.md`) loads when the screen opens. Closing the screen drops it with the tree and the
tabs' text. Only text not saved stays, so it is there when the screen opens again (it is lost when
the app quits).
