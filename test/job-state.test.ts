import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { paths } from '../src/config.js';
import { backgroundJobStatusSummary, finishBackgroundJob, startBackgroundJob } from '../src/job-state.js';

// The retention caps are module-private constants, so read them from the compiled
// module source rather than retyping the literals: a constant change updates the
// expectations below, and removing a constant fails the match assertion.
const jobStateSource = fs.readFileSync(new URL('../src/job-state.js', import.meta.url), 'utf8');
function retentionCap(name) {
  const match = jobStateSource.match(new RegExp(`const ${name} = (\\d+);`));
  assert.ok(match, `${name} must stay defined in src/job-state.ts`);
  return Number(match[1]);
}
const MAX_FAILED_JOBS = retentionCap('MAX_FAILED_JOBS');
const MAX_RECENT_JOBS = retentionCap('MAX_RECENT_JOBS');

function makeJobStateRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qmd-job-state-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, readPersistedState: () => JSON.parse(fs.readFileSync(paths(root).jobState, 'utf8')) };
}

test('backgroundJobStatusSummary counts current running job only once', () => {
  const currentJob = { id: 'running-job', type: 'qmd-search', status: 'running' };
  const queuedJob = { id: 'queued-job', type: 'qmd-update', status: 'running' };

  const summary = backgroundJobStatusSummary({
    currentJob,
    pendingJobs: [currentJob, queuedJob],
    failedJobs: [],
    lastSearchJob: null
  });

  assert.equal(summary.running, true);
  assert.equal(summary.pendingCount, 2);
});

test('backgroundJobStatusSummary counts duplicate older jobs once', () => {
  const older = { id: 'older', status: 'running' };
  const currentJob = { id: 'newest', status: 'running' };
  assert.deepEqual(backgroundJobStatusSummary({
    currentJob,
    pendingJobs: [older, currentJob, older]
  }), {
    pendingCount: 2,
    failedCount: 0,
    running: true,
    lastSearchStatus: null,
    qmdFallbackUsed: false,
    qmdAvailable: null
  });
});

test('overlapping jobs stay unique when the oldest finishes first', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qmd-job-state-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const readPersistedState = () => JSON.parse(fs.readFileSync(paths(root).jobState, 'utf8'));
  const oldest = startBackgroundJob(root, { type: 'qmd-search' });
  const middle = startBackgroundJob(root, { type: 'qmd-update' });
  const newest = startBackgroundJob(root, { type: 'qmd-embed' });

  const started = readPersistedState();
  assert.deepEqual(started.pendingJobs.map((job) => job.id).sort(), [oldest.id, middle.id, newest.id].sort());
  assert.ok(started.pendingJobs.every((job) => job.status === 'running'));
  assert.equal(backgroundJobStatusSummary(started).pendingCount, 3);

  finishBackgroundJob(root, oldest, { status: 'completed' });

  const finished = readPersistedState();
  assert.deepEqual(finished.pendingJobs.map((job) => job.id).sort(), [middle.id, newest.id].sort());
  assert.deepEqual(finished.currentJob, newest);
  assert.equal(backgroundJobStatusSummary(finished).pendingCount, 2);
});

test('failedJobs keeps exactly MAX_FAILED_JOBS newest failures, newest first', (t) => {
  const { root, readPersistedState } = makeJobStateRoot(t);
  const failures = [];
  for (let i = 0; i < MAX_FAILED_JOBS; i += 1) {
    const job = startBackgroundJob(root, { type: 'qmd-search' });
    failures.push(finishBackgroundJob(root, job, { status: 'failed', error: `failure ${i}` }));
  }

  // Boundary: exactly MAX_FAILED_JOBS failures are all retained, newest at the head.
  const atCap = readPersistedState();
  assert.deepEqual(atCap.failedJobs.map((job) => job.id), failures.map((job) => job.id).reverse());

  // One past the cap: the newest failure takes the head and the oldest is dropped.
  const overflow = startBackgroundJob(root, { type: 'qmd-search' });
  const newest = finishBackgroundJob(root, overflow, { status: 'failed', error: 'overflow' });
  const overCap = readPersistedState();
  assert.equal(overCap.failedJobs.length, MAX_FAILED_JOBS);
  assert.equal(overCap.failedJobs[0].id, newest.id);
  assert.deepEqual(
    overCap.failedJobs.map((job) => job.id),
    [newest, ...failures.slice(1).reverse()].map((job) => job.id)
  );
  assert.ok(!overCap.failedJobs.some((job) => job.id === failures[0].id));

  // The cap is visible on the user-facing status surface.
  assert.equal(backgroundJobStatusSummary(overCap).failedCount, MAX_FAILED_JOBS);
});

test('recentJobs keeps exactly MAX_RECENT_JOBS newest finished jobs, newest first', (t) => {
  const { root, readPersistedState } = makeJobStateRoot(t);
  const completed = [];
  for (let i = 0; i < MAX_RECENT_JOBS; i += 1) {
    const job = startBackgroundJob(root, { type: 'qmd-search' });
    completed.push(finishBackgroundJob(root, job, { status: 'completed' }));
  }

  // Boundary: exactly MAX_RECENT_JOBS completions are all retained, newest at the head.
  const atCap = readPersistedState();
  assert.deepEqual(atCap.recentJobs.map((job) => job.id), completed.map((job) => job.id).reverse());

  // One past the cap: the newest completion takes the head and the oldest is dropped.
  const overflow = startBackgroundJob(root, { type: 'qmd-search' });
  const newest = finishBackgroundJob(root, overflow, { status: 'completed' });
  const overCap = readPersistedState();
  assert.equal(overCap.recentJobs.length, MAX_RECENT_JOBS);
  assert.equal(overCap.recentJobs[0].id, newest.id);
  assert.deepEqual(
    overCap.recentJobs.map((job) => job.id),
    [newest, ...completed.slice(1).reverse()].map((job) => job.id)
  );
  assert.ok(!overCap.recentJobs.some((job) => job.id === completed[0].id));
});

test('finishing the same job twice de-duplicates by id in failedJobs and recentJobs', (t) => {
  const { root, readPersistedState } = makeJobStateRoot(t);
  const job = startBackgroundJob(root, { type: 'qmd-search' });
  finishBackgroundJob(root, job, { status: 'failed', error: 'first attempt' });
  const first = readPersistedState();
  assert.deepEqual(first.failedJobs.map((entry) => entry.id), [job.id]);
  assert.deepEqual(first.recentJobs.map((entry) => entry.id), [job.id]);

  finishBackgroundJob(root, job, { status: 'failed', error: 'second attempt' });
  const second = readPersistedState();
  assert.deepEqual(second.failedJobs.map((entry) => entry.id), [job.id]);
  assert.deepEqual(second.recentJobs.map((entry) => entry.id), [job.id]);
  // The re-finished copy replaces the old one at the head instead of stacking up.
  assert.equal(second.failedJobs[0].error, 'second attempt');
  assert.equal(second.recentJobs[0].error, 'second attempt');
});

test('failedJobs is a failed-only subset of recentJobs', (t) => {
  const { root, readPersistedState } = makeJobStateRoot(t);
  const failedJob = startBackgroundJob(root, { type: 'qmd-search' });
  finishBackgroundJob(root, failedJob, { status: 'failed', error: 'boom' });
  const completedJob = startBackgroundJob(root, { type: 'qmd-update' });
  finishBackgroundJob(root, completedJob, { status: 'completed' });

  // Relationship the code implements: recentJobs records every finished job
  // regardless of status, while failedJobs only ever holds status === 'failed'.
  // So a failed job appears in both lists; a completed job only in recentJobs.
  const state = readPersistedState();
  assert.deepEqual(state.failedJobs.map((job) => job.id), [failedJob.id]);
  assert.deepEqual(state.recentJobs.map((job) => job.id), [completedJob.id, failedJob.id]);
  assert.ok(state.recentJobs.every((job) => job.status === 'failed' || job.status === 'completed'));
});
