import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function macosPlayer(launch = spawn, timeout = 7500) {
  let current;
  function stop() {
    if (!current || current.cancelled) return;
    current.cancelled = true;
    current.child?.kill('SIGKILL');
  }
  async function play(wav) {
    if (current) return false;
    // Reserve the player before the first await, including setup and cleanup.
    const job = { cancelled: false };
    current = job;
    let directory, timer;
    let ok = false;
    try {
      directory = await mkdtemp(join(tmpdir(), 'task-chimes-'));
      if (job.cancelled) return false;
      const file = join(directory, 'chime.wav');
      await writeFile(file, wav, { flag: 'wx', mode: 0o600 });
      if (job.cancelled) return false;
      const child = launch('/usr/bin/afplay', [file], { shell: false, stdio: 'ignore' });
      job.child = child;
      timer = setTimeout(stop, timeout);
      ok = await new Promise((resolve) => {
        child.once('error', () => resolve(false));
        child.once('close', (code) => resolve(code === 0));
      });
    } catch {
      ok = false;
    } finally {
      clearTimeout(timer);
      job.child = undefined;
      if (directory) {
        try {
          await rm(directory, { recursive: true, force: true, maxRetries: 3 });
        } catch {
          ok = false;
        }
      }
      current = undefined;
    }
    return ok && !job.cancelled;
  }
  return { supported: true, play, stop };
}
