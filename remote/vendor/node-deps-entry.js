// What the Remote extension's main process needs from npm, built into vendor/node-deps.js so it
// runs without npm on the computer.
module.exports = {
  webpush: require('web-push'),
  QRCode: require('qrcode'),
};
