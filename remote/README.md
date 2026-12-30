# Remote

Control your agents from your phone: see what they are doing, approve or deny requests, answer
questions and send new tasks, by text or by voice, with push notifications. The other extensions'
phone screens (Tasks, Notes, Artifacts, Workflows, Code...) come along. Or open the whole Mini Office,
terminals included, in a browser on another computer.

## Using it

Open the Remote screen on the left bar, turn on **Allow access from my phone** and scan the QR code
with the phone camera. The page opens already paired, on Wi-Fi or mobile data, with nothing to
install. On iPhone, **Share → Add to Home Screen** opens it like an app.
**Copy link** under the QR code puts the same link on the clipboard, for a phone that cant scan it.
The link carries the access code, so send it only to your own phone. The number on the icon is
how many phones are connected now.

**Generate new code** swaps the access code: the phones paired with the old one are dropped right
away, lose their notifications and need to scan the new QR code.

The page has a dark and a light theme: **More → Theme**. Each phone keeps its own choice.

What the phone page does (agents, menus, hiring, the extensions' screens) is described in the app's
README, section Mobile.

## On another computer

Turn on **Allow access from a browser**, press **Copy link** and open the link in the other computer. The
new browser shows a code and waits: approve it here if the code is the same. From then on it opens
straight away, in any number of tabs. The list of approved browsers shows who is connected, and **Remove**
disconnects one at once. **New link and disconnect everyone** cancels the link and all the approvals.

**Show the office's name on the browser tab** titles each tab with the office picked in it, like
"Website @ Mini Office", to tell several tabs apart. It is off at first and applies to every browser.

The Remote screen also opens in a browser: it shows these settings and who is connected, and the tab
title can be changed there. Turning the access on or off, the links and the approvals stay on this
computer.

An approved browser can do everything you do on this computer's Mini Office, including running commands
in a terminal. What works differently there is in the app's README, section Desktop mode in a browser.

## How it connects

The QR code opens the loader on GitHub Pages (`https://leandrocoder.github.io/mini-office/app/`,
kept in the app's repo, `src/remote/`). It carries this computer's id on the signaling server and
the access token in the link's `#`, which never leaves the phone.

- A hidden window (`host/`) and the phone meet on the public PeerJS server (`0.peerjs.com`) and open
  a direct WebRTC data channel, encrypted with DTLS. When the network doesnt allow a direct
  connection, the data goes encrypted through the PeerJS TURN relay. `host/rtc.js` is a copy of the
  app's `src/remote/rtc.js` (the loader's) and must stay the same.
- `hub.js` authenticates each phone and answers its requests. Most go to the app
  (`ctx.remote.request`); the phone page's UI (`/api/ui`, `ui.js` with the files in `ui/`) and the
  notifications (`/api/push*`, `push.js`) are this extension's. The app tells the phones what
  changed through `ctx.remote.serve`.
- The phone downloads the UI after connecting and keeps it until it changes, so updating this
  extension updates the phone page. The bottom of the side menu shows the version.
- Push notifications (Web Push, VAPID keys in `push.json` of the extension's data folder) go out
  when the app would warn about an agent (the `alert` event) and its window is not in front.

Security:

- The token never goes over the network. When the channel opens, the computer sends a nonce, the
  phone replies with an HMAC of the token over the nonces and the DTLS fingerprints of both ends,
  and the computer replies with its own HMAC. Without the token you cant get in, and the phone only
  sends requests after checking the computer's proof. If the signaling swapped the SDPs to sit in
  the middle, the fingerprints seen on each side would be different and the proofs wouldnt match.
- The desktop mode has its own token, which doesnt work on the phone page (nor the phones' here), and is off
  until you turn it on. The token only lets a browser ask: each one also has a random key of its own,
  sent after both sides proved they know the token, and only its SHA-256 is kept here (`desktop.js`).
  Approving and removing browsers cant be done from a browser.
- The token and the id are kept in the extension's storage (`storage.json` in its data folder).
- It depends on the free PeerJS servers for both ends to find each other (and on the relay when the
  network blocks a direct connection). If they go down, the phone doesnt connect until they are
  back.

Before Remote was an extension the app had this built in. On the first start Remote takes the
same pairing, the switch and the notifications from the app (`ctx.legacy`), so phones already
paired keep working, and the app drops its copy.

## Testing locally

In the app's repo: `npm run build:site`, serve the `site/` folder on `http://localhost` (the
microphone and WebCrypto need HTTPS or localhost) and open the app with
`MINI_OFFICE_REMOTE_URL=http://localhost:<port>/app/ npm start`. The QR code and the
desktop link then point there.

## Files

```
main.js           the connection: credentials, hidden window, hub, push, QR code, the screen's calls
renderer.js       the screen (switch, state, QR code, Generate new code)
hub.js            phone authentication and requests
desktop.js        desktop mode: which browsers get in, and their windows coming back
push.js           Web Push subscriptions and sending
ui.js             serves the phone page's UI (ui/)
ui/               the phone page's UI (app.js, index.html, styles.css)
host/             the hidden window that carries the WebRTC
vendor/           web-push and qrcode built into one file (see vendor/README.md)
```
