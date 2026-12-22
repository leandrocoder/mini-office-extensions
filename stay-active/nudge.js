// The smallest mouse movement the system counts as someone using the computer: one pixel and back.
// Chat apps look at how long ago the last input was; keeping the computer awake doesn't change that.
const { execFile } = require('child_process');

const TIMEOUT_MS = 10000;

// macOS drops the events unless the app has the Accessibility permission. Event 5: mouse moved.
const MAC = `ObjC.import('CoreGraphics');
const p = $.CGEventGetLocation($.CGEventCreate(null));
const move = (x) => $.CGEventPost(0, $.CGEventCreateMouseEvent(null, 5, $.CGPointMake(x, p.y), 0));
move(p.x > 1 ? p.x - 1 : p.x + 1);
delay(0.05);
move(p.x);`;

const WINDOWS = `$m = Add-Type -Name Mouse -Namespace StayActive -PassThru -MemberDefinition '[DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, uint d, System.UIntPtr e);'
$m::mouse_event(1, 1, 0, 0, [System.UIntPtr]::Zero)
Start-Sleep -Milliseconds 50
$m::mouse_event(1, -1, 0, 0, [System.UIntPtr]::Zero)`;

function nudgeCommand(platform) {
  if (platform === 'darwin') return ['/usr/bin/osascript', ['-l', 'JavaScript', '-e', MAC]];
  if (platform === 'win32') return ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WINDOWS]];
  return ['xdotool', ['mousemove_relative', '1', '0', 'sleep', '0.05', 'mousemove_relative', '--', '-1', '0']];
}

function nudge(platform = process.platform, run = execFile) {
  const [file, args] = nudgeCommand(platform);
  return new Promise((resolve, reject) => {
    run(file, args, { timeout: TIMEOUT_MS, windowsHide: true }, (err) => (err ? reject(err) : resolve()));
  });
}

module.exports = { nudge, nudgeCommand };
