# Git

The git side of the current office: the branch you are on, what is different from the remote, and the
open pull requests on GitHub. It opens from its icon on the activity bar or from the palette (⌘P).

The repos are the folder of the office picked on the top bar, when it is a git repo, or the repos right
inside it (one level down). An office on a folder inside a repo shows that repo in **Branch and
changes**.

## Branch and changes

Works with any remote (GitHub, GitLab, your own server). For each repo:

- **The branch**, or the commit when no branch is checked out, with `↑` commits not pushed and `↓`
  commits on the remote that are not here.
- **Changed here**: every file on this computer that is different from the remote: commits not
  pushed, changes not committed (marked) and new files. What git ignores stays out.
- **New on the remote**: the files a pull would change.

Click a file to see its diff. It compares with your branch on the remote; **Main branch** compares with
the remote's main branch instead (what a pull request would have). A branch that is not on the remote
yet is compared with the main branch. Without a remote, only what is not committed shows.

Both sides start from the last commit they have in common, so something new on the remote does not look
like you deleted it.

The remote is the copy git keeps of it, from the last fetch or push; the screen says when the last
fetch was. **Fetch from the remote** runs `git fetch`, which does not change your files or your
branch. It only runs when you click. The local files are read when the screen opens, when the window
comes back to the front, when an agent does something and on **Refresh**.

It only shows: to commit, push or open a PR, use the changes window of an agent or ask one. A diff over
2 MB is not shown, and a repo lists up to 1,000 files per side.

## Pull requests

The PRs of the GitHub repos, grouped by repo, only the repos with PRs in the picked filter. Filters:
**Mine** (the default), **Asking my review** and **All**. Each filter is a search on GitHub, so **Mine**
only brings yours. Each PR shows the CI (green passing, red failing, yellow running), draft, approved or
changes requested, who opened it, the branch and when it last changed. Clicking it opens the PR on
GitHub.

It looks only when you open this tab or the office panel (each answer is kept for a minute), and
**Refresh** looks right away.

Needs the [GitHub CLI](https://cli.github.com) installed and logged in (`gh auth login`). Private
repos work with that login. The other tab does not need it.

## Around the app

- **Office panel**: a tile and a box with your open PRs, and a box with the branch of each repo.
- **Badge**: the icon shows how many of your PRs fail CI in the current office.

The extension's id is still `pull-requests`, its first name, so it updates for who already has it.
