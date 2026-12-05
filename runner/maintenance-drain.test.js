// Two ways a live runner could fail to reach HELD (found 2026-12-05):
// the tick's write-behind checkpoint staying pending, and a memory request that
// never settled.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { Client } from './client.js';
import { MaintenanceGate } from './maintenance-gate.js';
import {
  initialVitals, loadVitals, saveVitals, scheduleVitalsSave, vitalsPersistenceStatus,
} from './vitals.js';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const TICK_MS = 100;

// The same admission rules as run.js's tick, with write-behind that (as in
// production) has a quiet period much longer than the tick interval.
async function drainWithTicks({ checkpointWhileDraining }) {
  const dir = await mkdtemp(join(tmpdir(), 'cy-drain-'));
  try {
    const path = join(dir, 'vitals.json');
    const control = join(dir, 'control');
    await mkdir(control);
    await writeFile(path, JSON.stringify(initialVitals()));
    const vitals = await loadVitals(path, {
      persistence: { quietFlushMs: 60_000, maxCheckpointMs: 600_000 },
    });
    await saveVitals(path, vitals);
    const gate = new MaintenanceGate({
      directory: control,
      additionalActive: () => {
        const status = vitalsPersistenceStatus(vitals);
        return Number(!!(status.pending || status.inProgress));
      },
    });
    let count = 0;
    const saves = [];
    const tick = async () => {
      const { state } = gate.refresh();
      if (state === 'held' || state === 'error') return;
      const release = gate.enter({ drainExisting: state === 'draining' });
      if (!release) return;
      try {
        vitals.tickProbe = ++count;
        if (checkpointWhileDraining && gate.blocked) await saveVitals(path, vitals);
        else saves.push(scheduleVitalsSave(path, vitals).catch(() => {}));
      } finally { release(); }
    };
    await tick();
    await writeFile(join(control, 'request.json'), JSON.stringify({ version: 1, id: 'drain-test' }));
    let state = gate.refresh().state;
    assert.equal(state, 'draining');
    for (let i = 0; i < 30 && state !== 'held'; i += 1) {
      await tick();
      await delay(TICK_MS);
      state = gate.refresh().state;
    }
    // Let any write-behind finish before the directory is removed.
    await saveVitals(path, vitals);
    await Promise.all(saves);
    return state;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('write-behind ticks alone keep a drain from ever reaching HELD', async () => {
  assert.equal(await drainWithTicks({ checkpointWhileDraining: false }), 'draining');
});

test('checkpointing draining ticks immediately lets the drain reach HELD', async () => {
  assert.equal(await drainWithTicks({ checkpointWhileDraining: true }), 'held');
});

test('the live tick checkpoints immediately while maintenance is requested', async () => {
  const source = await readFile(new URL('./run.js', import.meta.url), 'utf8');
  assert.match(source, /if \(urgentVitalsDirty \|\| maintenance\.blocked\) \{/);
});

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
