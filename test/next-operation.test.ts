import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { adaptiveStatus, initProject, nextQmdOperation, runQmdOperation } from '../src/index.js';

const QMD_AVAILABLE = { available: true, command: ['qmd'] };
const QMD_MISSING = { available: false, command: null };

function tempProject(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qmd-next-operation-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  initProject(root);
  return root;
}

function job(status, patch: any = {}) {
  return { id: `job-${status}`, status, ...patch };
}

function completedStages() {
  return {
    lastSetupJob: job('completed'),
    lastUpdateJob: job('completed'),
    lastEmbedJob: job('completed')
  };
}

// A fake qmd that answers `status` (so detectQmd reports qmd as available) and
// fails `collection add`, which is what `qmd setup --yes` runs.
function configureFailingSetupQmd(root) {
  const script = path.join(root, 'fake-qmd.mjs');
  fs.writeFileSync(script, `
const command = process.argv[2];
if (command === 'status') {
  console.log('fake qmd ready');
  process.exit(0);
}
if (command === 'collection') {
  console.error('fatal setup failure');
  process.exit(3);
}
console.error('unexpected command: ' + command);
process.exit(1);
`, 'utf8');
  const configPath = path.join(root, '.qmd-adaptive-search', 'config.json');
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  config.qmdCommand = [process.execPath, script];
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
}

test('next operation is setup when no job state has been recorded', (t) => {
  const root = tempProject(t);
  const next = nextQmdOperation(root, {}, QMD_AVAILABLE, {});

  assert.equal(next.operation, 'setup');
  assert.equal(next.reason, 'no confirmed qmd collection setup has been recorded');
  assert.equal(next.command, 'qmd-adaptive-search qmd setup --dry-run');
});

test('a failed setup is retried instead of advancing to update', (t) => {
  const root = tempProject(t);
  const next = nextQmdOperation(root, {}, QMD_AVAILABLE, {
    lastSetupJob: job('failed', { error: 'qmd collection add exited with 3' })
  });

  assert.equal(next.operation, 'setup');
  assert.match(next.reason, /qmd setup job failed/);
  assert.match(next.reason, /qmd collection add exited with 3/);
  assert.equal(next.command, 'qmd-adaptive-search qmd setup --dry-run');
});

test('a failed update is retried instead of advancing to embed', (t) => {
  const root = tempProject(t);
  const next = nextQmdOperation(root, {}, QMD_AVAILABLE, {
    lastSetupJob: job('completed'),
    lastUpdateJob: job('failed', { error: 'qmd update timed out' })
  });

  assert.equal(next.operation, 'update');
  assert.match(next.reason, /qmd update job failed/);
  assert.match(next.reason, /qmd update timed out/);
  assert.equal(next.command, 'qmd-adaptive-search qmd update --dry-run');
});

test('a failed embed is retried', (t) => {
  const root = tempProject(t);
  const next = nextQmdOperation(root, {}, QMD_AVAILABLE, {
    lastSetupJob: job('completed'),
    lastUpdateJob: job('completed'),
    lastEmbedJob: job('failed', { error: 'qmd embed could not load the model' })
  });

  assert.equal(next.operation, 'embed');
  assert.match(next.reason, /qmd embed job failed/);
  assert.match(next.reason, /could not load the model/);
  assert.equal(next.command, 'qmd-adaptive-search qmd embed --dry-run');
});

test('a failed stage without an error reports its recovery hint on one line', (t) => {
  const root = tempProject(t);
  const next = nextQmdOperation(root, {}, QMD_AVAILABLE, {
    lastSetupJob: job('failed', { recoveryHint: 'qmd setup failed.\nReason: qmd exited with a non-zero status.\nNext: rerun with --yes.' })
  });

  assert.equal(next.operation, 'setup');
  assert.equal(next.reason.split('\n').length, 1);
  assert.match(next.reason, /qmd setup failed\. Reason: qmd exited with a non-zero status\. Next: rerun with --yes\./);
});

test('a long failure detail is clamped on a code-point boundary', (t) => {
  const root = tempProject(t);
  const next = nextQmdOperation(root, {}, QMD_AVAILABLE, {
    lastSetupJob: job('failed', { error: `${'x'.repeat(199)}🙂` })
  });

  assert.equal(next.operation, 'setup');
  assert.ok(next.reason.endsWith('x'.repeat(199)));
  assert.doesNotMatch(next.reason, /[\uD800-\uDFFF]/);
});

test('a running stage does not advance to the next one', (t) => {
  const root = tempProject(t);
  const runningSetup = nextQmdOperation(root, {}, QMD_AVAILABLE, {
    lastSetupJob: job('running'),
    lastUpdateJob: job('completed'),
    lastEmbedJob: job('completed')
  });
  const runningUpdate = nextQmdOperation(root, {}, QMD_AVAILABLE, {
    lastSetupJob: job('completed'),
    lastUpdateJob: job('running')
  });

  assert.equal(runningSetup.operation, 'setup');
  assert.match(runningSetup.reason, /still recorded as running/);
  assert.equal(runningUpdate.operation, 'update');
  assert.match(runningUpdate.reason, /still recorded as running/);
  assert.equal(runningUpdate.command, 'qmd-adaptive-search status');
});

test('next operation is null only when every stage is recorded as done', (t) => {
  const root = tempProject(t);

  assert.equal(nextQmdOperation(root, {}, QMD_AVAILABLE, completedStages()), null);
  // `skipped` means the stage had nothing to run, so it counts as recorded too.
  assert.equal(
    nextQmdOperation(root, {}, QMD_AVAILABLE, {
      ...completedStages(),
      lastEmbedJob: job('skipped')
    }),
    null
  );
  // A stage that never finished keeps the recommendation on that stage.
  assert.equal(
    nextQmdOperation(root, {}, QMD_AVAILABLE, {
      ...completedStages(),
      lastUpdateJob: job('failed', { error: 'qmd update crashed' })
    }).operation,
    'update'
  );
});

test('install-qmd stays the first recommendation when qmd is unavailable', (t) => {
  const root = tempProject(t);
  const next = nextQmdOperation(root, {}, QMD_MISSING, {
    lastSetupJob: job('failed', { error: 'qmd not found' })
  });

  assert.equal(next.operation, 'install-qmd');
  assert.equal(next.reason, 'qmd is not available');
  assert.equal(next.command, 'qmd-adaptive-search install-qmd');
});

test('status keeps a failed qmd setup as the next operation', (t) => {
  const root = tempProject(t);
  configureFailingSetupQmd(root);

  const result = runQmdOperation('setup', { yes: true, timeoutMs: 5000 }, { root });
  assert.equal(result.ok, false);
  assert.equal(result.status, 3);

  const status = adaptiveStatus({ root });
  assert.equal(status.lastSetupJob.status, 'failed');
  assert.equal(status.qmdNextOperation.operation, 'setup');
  assert.match(status.qmdNextOperation.reason, /fatal setup failure/);
  assert.equal(status.qmdNextOperation.command, 'qmd-adaptive-search qmd setup --dry-run');
});
