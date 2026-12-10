# Open project

Two buttons on the top bar that open the current office's folder:

- in VS Code
- in the Finder on Mac, the Explorer on Windows, or the file manager on Linux

The current office is the one picked on the top bar. The same two actions are in the command
palette (⌘P).

The buttons start on the top bar because the extension's `extension.json` has `"bar": "top"`. In
**Extensions** > **Open project** you can move them to the bar on the left (**Icons on**) or hide
them (**Show in**).

## VS Code

On Mac the extension opens VS Code by its app id, so it works even without the `code` command. On
Windows and Linux it uses the `code` command, which the VS Code installer puts in the PATH. If it
is missing, run **Shell Command: Install 'code' command in PATH** from VS Code's command palette.
