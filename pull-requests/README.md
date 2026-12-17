# Pull requests

Every open pull request in the GitHub repos of your offices, in one screen.

- **Where the repos come from**: each office's folder, when it is a git repo with a GitHub remote.
  When the folder is not a repo, the repos right inside it (one level down) count. Offices that
  share a repo show it once.
- **The screen** (its icon on the activity bar, or **Pull requests** in the palette ⌘P): the PRs of
  the office picked on the top bar, or of **All offices**, grouped by repo. Each one shows the CI
  (green passing, red failing, yellow running), draft, approved or changes requested, who opened it,
  the branch and when it last changed. Clicking it opens the PR on GitHub. Filters: **All**,
  **Mine** and **Asking my review**.
- **Office panel**: a tile with how many PRs are open (and how many fail CI) and a box with the
  latest ones, the ones asking your review first.
- **Badge**: the icon shows how many PRs ask for your review.

It looks again every 5 minutes, and **Refresh** looks right away.

Needs the [GitHub CLI](https://cli.github.com) installed and logged in (`gh auth login`). Private
repos work with that login.
