import { spawn } from 'node:child_process';
import { win32 } from 'node:path';

// No shell expansion or dynamic commands. Only a newly constructed PCM WAV goes to standard input.
const script = `
$ErrorActionPreference = 'Stop'
$stream = [System.IO.MemoryStream]::new()
try {
  [Console]::OpenStandardInput().CopyTo($stream)
  $stream.Position = 0
  $player = [System.Media.SoundPlayer]::new($stream)
  $player.Load()
  $player.PlaySync()
} catch { exit 1 } finally {
  if ($null -ne $player) { $player.Dispose() }
  $stream.Dispose()
}`;

export function windowsPlayer() {
  const supported = process.platform === 'win32';
  const executable = win32.join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );
  let current = null;
  return {
    supported,
    stop() {
      current?.kill();
    },
    play(wav) {
      if (!supported || current) return Promise.resolve(false);
      return new Promise((resolve) => {
        const child = spawn(
          executable,
          ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
          {
            windowsHide: true,
            shell: false,
            stdio: ['pipe', 'ignore', 'ignore'],
            timeout: 7500,
          },
        );
        current = child;
        let error = false;
        child.once('error', () => {
          error = true;
        });
        child.stdin.on('error', () => {
          error = true;
        });
        child.once('close', (code) => {
          current = null;
          resolve(!error && code === 0);
        });
        child.stdin.end(wav);
      });
    },
  };
}
