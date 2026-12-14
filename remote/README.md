# Remote

Control your agents from your phone: see what they are doing, approve or deny requests, answer
questions and send new tasks, by text or by voice, with push notifications. The other extensions'
phone screens (Tasks, Notes, Artifacts, Workflows, Code...) come along.

## Using it

Open the Remote screen on the left bar, turn on **Allow access from my phone** and scan the QR code
with the phone camera. The page opens already paired, on Wi-Fi or mobile data, with nothing to
install. On iPhone, **Share → Add to Home Screen** opens it like an app.
**Copy link** under the QR code puts the same link on the clipboard, for a phone that cant scan it.
The link carries the access code, so send it only to your own phone. The number on the icon is
how many phones are connected now.

**Generate new code** swaps the access code: the phones paired with the old one are dropped right
away, lose their notifications and need to scan the new QR code.

What the phone page does (agents, menus, hiring, the extensions' screens) is described in the app's
README, section Mobile.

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
`MINI_OFFICE_REMOTE_URL=http://localhost:<port>/app/ npm start`. The QR code then points there.

## Files

```
main.js           the connection: credentials, hidden window, hub, push, QR code, the screen's calls
renderer.js       the screen (switch, state, QR code, Generate new code)
hub.js            phone authentication and requests
push.js           Web Push subscriptions and sending
ui.js             serves the phone page's UI (ui/)
ui/               the phone page's UI (app.js, index.html, styles.css)
host/             the hidden window that carries the WebRTC
vendor/           web-push and qrcode built into one file (see vendor/README.md)
```
