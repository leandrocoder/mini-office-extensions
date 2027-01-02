// The process that holds the connection, apart from the app: decoding years of chats doesn't freeze
// the window, and a message that breaks the library doesn't take Mini Office down. main.js starts it
// with the folder for the data and talks to it by messages: { id, method, args } -> { id, result }
// or { id, error, code }, { state } whenever it changes, and { order } when the user wrote in a group.
process.umask(0o077); // only this user reads the session and the chats
// ffmpeg makes the picture shown before a video plays; an app opened from the Dock doesn't have these
// folders in its PATH. Without ffmpeg the video goes without the picture.
if (process.platform === 'darwin') process.env.PATH = `${process.env.PATH || ''}:/opt/homebrew/bin:/usr/local/bin`;
const { baileys, QRCode } = require('./vendor/node-deps');
const { createClient } = require('./client');

const port = process.parentPort;
const METHODS = ['state', 'resume', 'start', 'cancel', 'unlink', 'send', 'download', 'chats', 'messages', 'fresh', 'head', 'orders', 'groups', 'search', 'close'];

const client = createClient({
  baileys,
  dir: process.argv[2],
  qrImage: (text) => QRCode.toDataURL(text, { margin: 2, width: 480 }),
  onState: (state) => port.postMessage({ state }),
  onOrder: () => port.postMessage({ order: true }),
  log: (...args) => console.log(...args),
});

port.on('message', async ({ data: { id, method, args } }) => {
  try {
    if (!METHODS.includes(method)) throw new Error(`Unknown method: ${method}`);
    port.postMessage({ id, result: await client[method](args || {}) });
  } catch (err) {
    port.postMessage({ id, error: err.message, code: err.code || 'failed' });
  }
});
