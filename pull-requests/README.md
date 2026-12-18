# Git

The pull requests that are about you in the current office, and the repos they are in, with the diff
beside the list. It opens from its icon on the activity bar or from the palette (⌘P).

The screen always starts with **Mine**, the open PRs you opened. **To review** has the ones asking your
review, and **Mentions**, there only when there are some, the ones mentioning you. Only the repos with
PRs in the picked one are on the list. The repos with none of the three stay behind a line at the end, **Show the repos without PRs for you**, closed each
time. When GitHub cannot say which repos those are (no `gh`, no login), every repo shows with its
local part.

The repos are the folder of the office picked on the top bar, when it is a git repo, the repos right
inside it (one level down), or the repo the office's folder is inside of.

## The screen

On the left, each repo has its branch on this computer and its PRs; click its name to collapse it (it
stays that way the next time). Picking one opens its files right
there, and the diff of the picked file takes the right side. `‹` `›` and the arrow keys go through the
files. **Side by side** shows before and after in two columns, **One column** shows the usual diff; what
changed inside a line is stronger. Drag the line between the two sides to change their width.

### Pull requests

Each PR shows why it is there (asks your review, yours, mentions you), the CI (green passing, red
failing, yellow running), draft, approved or changes requested, who opened it and when it last changed.
The files and the diffs come from GitHub, no need to have the
branch here. GitHub does not send the diff of binary files and of very big ones.

It looks only when you open this screen or the office panel, or come back to the window (each answer is
kept for a minute), and **Refresh** looks right away.

Needs the [GitHub CLI](https://cli.github.com) installed and logged in (`gh auth login`). Private
repos work with that login.

### This computer

- **The branch**, or the commit when no branch is checked out, with `↑` commits not pushed and `↓`
  commits on the remote that are not here.
- **Changed here**: every file on this computer that is different from the remote: commits not
  pushed, changes not committed (marked with a dot) and new files. What git ignores stays out.
- **New on the remote**: the files a pull would change.

It compares with your branch on the remote; **Main branch** compares with the remote's main branch
instead (what a pull request would have). A branch that is not on the remote yet is compared with the
main branch. Both sides start from the last commit they have in common, so something new on the remote
does not look like you deleted it.

The remote is the copy git keeps of it, from the last fetch or push; the screen says when the last
fetch was. **Fetch from the remote** runs `git fetch`, which does not change your files or your
branch. It only runs when you click. The local files are read when the screen opens, when the window
comes back to the front, when an agent does something and on **Refresh**.

It only shows: to commit, push or open a PR, use the changes window of an agent or ask one. A diff over
2 MB is not shown, and a repo lists up to 1,000 files per side.

## Around the app

- **Office panel**: a tile and a box with the PRs for you, and a box with the branch of each repo that
  has them.
- **Badge**: the icon shows how many of your PRs fail CI in the current office.

The extension's id is still `pull-requests`, its first name, so it updates for who already has it.
