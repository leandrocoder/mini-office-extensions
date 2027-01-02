// Voice messages to text, on this computer: ffmpeg opens WhatsApp's audio and whisper.cpp (whisper-cli)
// writes what was said, with the model in <data>/models. Nothing is sent anywhere.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const TIMEOUT_MS = 5 * 60 * 1000;
// An app opened from the Dock doesn't have these folders in its PATH.
const PATH = process.platform === 'darwin' ? `${process.env.PATH || ''}:/opt/homebrew/bin:/usr/local/bin` : process.env.PATH;

const exec = (command, args) =>
  new Promise((resolve, reject) =>
    execFile(command, args, { env: { ...process.env, PATH }, timeout: TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (err, stdout) => (err ? reject(err) : resolve(stdout)))
  );

function modelIn(folder) {
  try {
    const name = fs.readdirSync(folder).sort().find((f) => /^ggml.*\.bin$/.test(f));
    return name ? path.join(folder, name) : null;
  } catch {
    return null;
  }
}

// models: the folder with the model. Gives (file) -> what was said ('' for silence), or null when this
// computer has no model. It fails when a program is missing or can't read the audio.
function createTranscriber({ models, run = exec }) {
  return async (file) => {
    const model = modelIn(models);
    if (!model) return null;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-office-voice-'));
    try {
      const wav = path.join(dir, 'voice.wav');
      await run('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-i', file, '-ar', '16000', '-ac', '1', wav]);
      return String(await run('whisper-cli', ['-m', model, '-l', 'auto', '-nt', '-np', '-f', wav])).replace(/\s+/g, ' ').trim();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
}

module.exports = { createTranscriber };
