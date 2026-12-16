import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFile, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { test } from 'node:test';
import { renderWav } from '../backend/audio.mjs';
import { hostPlayer, start } from '../backend/index.mjs';
import { macosPlayer } from '../backend/macos.mjs';

const wav = renderWav('question', 37);
const removed = (file) => assert.rejects(stat(dirname(file)), { code: 'ENOENT' });

function fixture(timeout) {
  const ready = Promise.withResolvers();
  const child = new EventEmitter();
  const kills = [];
  child.kill = (signal) => {
    kills.push(signal);
    setImmediate(() => child.emit('close', null, signal));
  };
  const player = macosPlayer((command, args, options) => {
    ready.resolve({ command, args, options });
    return child;
  }, timeout);
  return { player, child, kills, launched: ready.promise };
}

test('only Windows and macOS hosts enable playback', async () => {
  assert.equal(hostPlayer().supported, ['win32', 'darwin'].includes(process.platform));
  assert.equal(hostPlayer('darwin').supported, true);
  const linux = hostPlayer('linux');
  assert.equal(linux.supported, false);
  assert.equal(await linux.play(wav), false);
  linux.stop();
});

test('afplay receives only the private, volume-adjusted WAV and excludes overlapping plays', async () => {
  const { player, launched, child } = fixture();
  const done = player.play(wav);
  assert.equal(await player.play(wav), false);
  const { command, args, options } = await launched;
  assert.equal(command, '/usr/bin/afplay');
  assert.equal(args.length, 1);
  assert.deepEqual(options, { shell: false, stdio: 'ignore' });
  const [file] = args;
  assert.deepEqual(await readFile(file), wav);
  if (process.platform !== 'win32') {
    assert.equal((await stat(dirname(file))).mode & 0o077, 0);
    assert.equal((await stat(file)).mode & 0o077, 0);
  }
  assert.equal(await player.play(wav), false);
  child.emit('close', 0);
  assert.equal(await done, true);
  await removed(file);
});

test('stop during preparation prevents launch and releases the player for another attempt', async () => {
  const files = [];
  const player = macosPlayer((command, [file]) => {
    files.push(file);
    throw new Error('spawn failed');
  });
  const done = player.play(wav);
  player.stop();
  assert.equal(await done, false);
  assert.deepEqual(files, []);
  assert.equal(await player.play(wav), false);
  assert.equal(files.length, 1);
  await removed(files[0]);
});

for (const outcome of ['error', 'nonzero exit', 'timeout']) {
  test('afplay cleans up after ' + outcome, async () => {
    const { player, launched, child, kills } = fixture(outcome === 'timeout' ? 15 : undefined);
    const done = player.play(wav);
    const { args } = await launched;
    if (outcome === 'error') child.emit('error', new Error('ENOENT'));
    if (outcome === 'nonzero exit') child.emit('close', 1);
    assert.equal(await done, false);
    assert.deepEqual(kills, outcome === 'timeout' ? ['SIGKILL'] : []);
    await removed(args[0]);
  });
}

test('deactivation waits for afplay to close and remove the preview directory', async () => {
  const { player, launched, kills } = fixture();
  const handlers = {};
  const dispose = await start({
    dataDir: import.meta.dirname,
    readSettings: async () => ({ volume: 37 }),
    handle: (name, fn) => { handlers[name] = fn; },
  }, player);
  const preview = handlers.preview({ kind: 'question' });
  const { args } = await launched;
  assert.deepEqual(await readFile(args[0]), wav);
  await dispose();
  assert.deepEqual(kills, ['SIGKILL']);
  await removed(args[0]);
  assert.equal(await preview, 'paused');
  assert.equal(await handlers.preview({ kind: 'question' }), 'busy');
});
