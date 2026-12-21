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

Esc closes the card (or the look panel), then the map.

## The room look

**Room look**, at the top right, opens a panel with the walls, floor and sofa of a room. Pick the
office there (it starts on the current one): the camera goes to its room, and each click is saved and
shown right away. **A** is automatic, by the room's position. The look is saved with the office, so it
stays if the map is turned off.

It needs a Mini Office version with `offices.setLook`. In an older one the button does not show, and
the look is picked in the office form.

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
