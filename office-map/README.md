# Office map

Every office in a 3D world, live. The rooms are low-poly 3D and the camera turns around them; the
employees are 3D versions of their avatars, with the same hair, clothes and colors as in the app.

## What it shows

Each office is a room with one desk per employee, and the status comes from the app:

- **Working**: types at the computer, with code on the screen.
- **Free**: sometimes gets up for a coffee, the sofa or a chat with a coworker.
- **Calling you**: raises a hand, and the screen blinks yellow.
- **Out of the office**: not there. They walk out and in through the door when it changes.

The count of each status is at the bottom. The light and the sky in the windows follow the time of
day. The walls between the camera and a room go down to a low rim, so nobody hides behind them.

## Opening it

- The icon on the activity bar opens the map on its own screen.
- Clicking the room on the office panel opens it on that office.
- The palette (`⌘P`) has **Office map**.

## Moving around

- Drag to move, scroll to zoom (on the point under the mouse).
- Right-drag, or `Shift` + drag, turns the camera around and tilts it up and down.
- `Q` and `E` turn a quarter to the left and to the right.
- `0` or **See all** shows every office, `+` and `-` zoom.
- Click a room to get closer.

## Employees

Click an employee to open their card:

- what they are doing now, and a warning when they are stuck
- **Approve** or **Deny** when they ask for a permission, without opening the conversation
- **Follow**: the camera follows them around the room
- **Open conversation** (a double click on the employee does the same)

Esc closes the card, then the map.

## The room look

The walls, floor and sofa of each room are picked in the office form (**Settings** on the office
panel). That part stays in the app, so the office panel still draws the room with the map turned off.

## The avatars

`avatars/kit.glb` has every piece of the app's avatar editor, the skeleton and the animations, and
`avatars/avatar.js` dresses one person from it. Both are copies: they are made in the app's repo, in
`design/avatars-3d` (Blender scripts). Change them there and copy them here. An option of the editor
that the kit does not have yet is left out (a new hairstyle shows as bald).

The map needs a Mini Office version that lets extensions `fetch` their own files. An older one shows
a message asking to update.

## three.js

The 3D comes from three.js, built into `vendor/three.min.js` with only the parts the map uses (see
`vendor/README.md`). It loads the first time the map opens. Without WebGL the map shows a message
instead.
