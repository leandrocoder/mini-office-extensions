// What the worker needs from npm, built into vendor/node-deps.js so it runs without npm on the computer.
module.exports = {
  baileys: require('baileys'),
  QRCode: require('qrcode'),
};
