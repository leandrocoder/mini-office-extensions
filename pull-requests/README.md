# Pull requests

The open pull requests of the current office's GitHub repos, yours by default.

- **Where the repos come from**: the folder of the office picked on the top bar, when it is a git
  repo with a GitHub remote. When the folder is not a repo, the repos right inside it (one level
  down) count. Only that office is looked at.
- **The screen** (its icon on the activity bar, or **Pull requests** in the palette ⌘P): the PRs
  grouped by repo, only the repos with PRs in the picked filter. Filters: **Mine** (the default), **Asking my review** and **All**. Each filter
  is a search on GitHub, so **Mine** only brings yours. Each PR shows the CI (green passing, red
  failing, yellow running), draft, approved or changes requested, who opened it, the branch and
  when it last changed. Clicking it opens the PR on GitHub.
- **Office panel**: a tile with how many of your PRs are open (and how many fail CI) and a box
  with them.
- **Badge**: the icon shows how many of your PRs fail CI in the current office.

It looks only when you open the screen or the office panel (each answer is kept for a minute),
and **Refresh** looks right away. Nothing runs in the background.

Needs the [GitHub CLI](https://cli.github.com) installed and logged in (`gh auth login`). Private
repos work with that login.
