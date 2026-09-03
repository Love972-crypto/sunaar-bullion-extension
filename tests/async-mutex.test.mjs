import test from 'node:test';
import assert from 'node:assert/strict';
import { createAsyncMutex } from '../src/core/async-mutex.js';

test('async mutex serializes operations and recovers after rejection', async () => {
  const runExclusive = createAsyncMutex();
  const events = [];
  let releaseFirst;
  const firstGate = new Promise((resolve) => { releaseFirst = resolve; });

  const first = runExclusive(async () => {
    events.push('first:start');
    await firstGate;
    events.push('first:end');
  });
  const second = runExclusive(async () => {
    events.push('second');
    throw new Error('expected failure');
  });
  const third = runExclusive(async () => {
    events.push('third');
    return 3;
  });

  await Promise.resolve();
  assert.deepEqual(events, ['first:start']);
  releaseFirst();
  await first;
  await assert.rejects(second, /expected failure/);
  assert.equal(await third, 3);
  assert.deepEqual(events, ['first:start', 'first:end', 'second', 'third']);
});
