# Mini Office extensions

The official extensions of [Mini Office](https://github.com/leandrocoder/mini-office). The app comes
with no extensions of its own: the first time it opens it downloads the ones in this repo into
`<data>/extensions/`, and it keeps them up to date by itself (it checks when it opens and every few
hours). You can turn any of them off, or uninstall it, in **Extensions**; an uninstalled one does not
come back until you install it again (**Install from a git repo** > **See the official extensions**).

| Extension | What it does |
| --- | --- |
| [Artifacts](artifacts/) | The HTML pages of each office in one place, opened right in the app. Agents open pages with `open_page`. |
| [Checklists](checklists/) | Checklists per office, made by you or by the agents, open on the right of the conversation while you talk. Items can have a description and be split into groups. Agents use `create_checklist` and `update_checklist`. On the phone too. |
| [Code](code/) | A code editor for the office: every file in a tree on the side bar, tabs, the language's colors, search in every file (⇧⌘F) and ⌘S to save. Markdown opens rendered, with links you can follow. Suggestions while you type, and the files on the phone too. |
| [Draw](draw/) | Excalidraw with as many drawings as you want per office, saved on the computer. |
| [Employee of the month](employee-of-the-month/) | A monthly ranking per office with a podium, and a crown for each leader. |
| [Git](pull-requests/) | The open PRs for you (yours, asking your review, mentioning you) with the diff beside the list, CI and review status, and the branch and local changes of their repos compared with the remote. |
| [Notes](notes/) | Notes per office, rendered as Markdown. Agents use `read_notes` and `edit_notes`. |
| [Open project](open-project/) | Buttons on the top bar that open the current office's folder in VS Code or in the Finder/Explorer. |
| [Office map](office-map/) | All offices in a 3D world you can turn around, with the employees in 3D, live. |
| [Remote](remote/) | Control the agents from your phone, paired with a QR code: approve, answer, send tasks by text or voice, with push notifications. The other extensions' phone screens come along. Or the whole Mini Office in a browser on another computer. |
| [Stay active](stay-active/) | A button that keeps you active (green) in Slack and other chat apps while you are away from the computer. |
| [WhatsApp](whatsapp/) | Links your WhatsApp with a QR code so every employee, in every office, can read your chats and send messages from your number. |
| [Tasks](tasks/) | A task board per office that hands cards to the agents, with recurring cards and GitHub triggers. |
| [Workflows](workflows/) | Terminal commands and requests to agents saved as steps, run with one button or on a schedule. |

## Writing your own

[WRITING-EXTENSIONS.md](WRITING-EXTENSIONS.md) has the whole API. To share an extension, put it in a
git repo: one extension at the root, or several in their own folders like this repo. Anyone can
install it with **Install from a git repo** in the app.

## Working on this repo

```
npm test              # the extensions' tests (node --test, no dependencies)
npm run check:i18n    # every language has the keys of en.json
```

Mini Office reads the official repo from `MINI_OFFICE_EXTENSIONS_REPO` when it is set, so you can
point it at a local clone (only committed changes are picked up). Its `npm run package` uses
`../mini-office-extensions` by itself when that folder exists. For quick edits, change the installed
copy in `<data>/extensions/<id>/` and click **Reload**, then copy the change back here.
