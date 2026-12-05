// A memory request that never settles keeps the memory tick admitted, so the
// runner can never reach maintenance HELD (found 2026-12-05).
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { Client } from './client.js';

test('a memory request that never settles is abandoned and stops counting as pending', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cy-memory-deadline-'));
  try {
    const client = new Client({ dryRun: false }, dir);
    client.memoryDeadlineMs = 50;
    let seen;
    client._trackedMemoryRequest = (action, payload, signal) => {
      seen = signal;
      return new Promise(() => {});
    };
    const request = client.claimMemorySource({ senderOnly: true });
    assert.equal(client.maintenancePending(), 1);
    await assert.rejects(request, { name: 'TimeoutError', message: /claim_source exceeded 50ms/ });
    assert.equal(seen.aborted, true);
    assert.equal(client.maintenancePending(), 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a settled memory request keeps its result and a caller signal still aborts it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cy-memory-signal-'));
  try {
    const client = new Client({ dryRun: false }, dir);
    client._trackedMemoryRequest = async () => ({ ok: true });
    assert.deepEqual(await client.claimMemorySource(), { ok: true });
    const caller = new AbortController();
    client._trackedMemoryRequest = (action, payload, signal) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason));
    });
    const request = client.getSenderContinuity({ visitorId: 'v', signal: caller.signal });
    caller.abort(new Error('caller stopped'));
    await assert.rejects(request, /caller stopped/);
    assert.equal(client.maintenancePending(), 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
