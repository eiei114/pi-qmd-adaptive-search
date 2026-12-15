import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, helpText, feedbackRating, runCli, COMMAND_FLAGS } from '../src/cli.js';
import { packageVersion } from '../src/package-version.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/* ── parseArgs unit tests ─────────────────────────────────────────────── */

test('parseArgs returns empty _ for no arguments', () => {
  assert.deepEqual(parseArgs([]), { _: [] });
});

test('parseArgs handles positional arguments', () => {
  assert.deepEqual(parseArgs(['search', 'query-text']), { _: ['search', 'query-text'] });
});

test('parseArgs handles boolean flags', () => {
  assert.deepEqual(parseArgs(['--help']), { _: [], help: true });
  assert.deepEqual(parseArgs(['--dry-run']), { _: [], 'dry-run': true });
  assert.deepEqual(parseArgs(['--yes']), { _: [], yes: true });
  assert.deepEqual(parseArgs(['--force']), { _: [], force: true });
});

test('parseArgs handles key-value arguments', () => {
  assert.deepEqual(parseArgs(['--mode', 'auto']), { _: [], mode: 'auto' });
  assert.deepEqual(parseArgs(['--max', '10']), { _: [], max: '10' });
  assert.deepEqual(parseArgs(['--scope', 'src']), { _: [], scope: 'src' });
  assert.deepEqual(parseArgs(['--manager', 'npm']), { _: [], manager: 'npm' });
});

test('parseArgs handles mixed positional and key-value args', () => {
  assert.deepEqual(
    parseArgs(['search', 'hello world', '--mode', 'auto', '--max', '5']),
    { _: ['search', 'hello world'], mode: 'auto', max: '5' }
  );
});

test('parseArgs handles multiple boolean flags', () => {
  assert.deepEqual(parseArgs(['--help', '--version']), { _: [], help: true, version: true });
  assert.deepEqual(parseArgs(['--dry-run', '--yes']), { _: [], 'dry-run': true, yes: true });
});

test('parseArgs handles trailing boolean after key-value', () => {
  assert.deepEqual(parseArgs(['--mode', 'auto', '--dry-run']), { _: [], mode: 'auto', 'dry-run': true });
});

test('parseArgs rejects a value-taking flag followed by another flag', () => {
  // --scope takes a value, so a following --flag is a missing value rather than a boolean
  assert.throws(() => parseArgs(['--scope', '--path']), {
    message: '--scope requires a value; see --help'
  });
  // Flags no command declares keep the old boolean reading; validateFlags rejects the name.
  assert.deepEqual(parseArgs(['--readonly', '--dryrun']), { _: [], readonly: true, dryrun: true });
});

test('parseArgs keeps positional arguments after boolean flags', () => {
  assert.deepEqual(
    parseArgs(['maintain', '--yes', 'learned-aliases', 'learned-boosts']),
    { _: ['maintain', 'learned-aliases', 'learned-boosts'], yes: true }
  );
  assert.deepEqual(parseArgs(['configure', '--reset', 'docs']), { _: ['configure', 'docs'], reset: true });
  assert.deepEqual(
    parseArgs(['search', '--read-only', 'portable evidence', '--max', '3']),
    { _: ['search', 'portable evidence'], 'read-only': true, max: '3' }
  );
  assert.deepEqual(parseArgs(['review', '--approve']), { _: ['review'], approve: true });
});

test('parseArgs treats boolean flags as boolean in equals form', () => {
  assert.deepEqual(parseArgs(['--read-only=true']), { _: [], 'read-only': true });
  assert.deepEqual(
    parseArgs(['maintain', '--yes=true', 'learned-aliases']),
    { _: ['maintain', 'learned-aliases'], yes: true }
  );
});

test('parseArgs keeps value-taking flags consuming their value', () => {
  assert.deepEqual(parseArgs(['search', '--max', '10']), { _: ['search'], max: '10' });
  assert.deepEqual(parseArgs(['search', '--max=10']), { _: ['search'], max: '10' });
});

test('parseArgs handles MCP-style tool names as positional', () => {
  assert.deepEqual(parseArgs(['qmd_adaptive_search']), { _: ['qmd_adaptive_search'] });
  assert.deepEqual(parseArgs(['qmd_search_feedback']), { _: ['qmd_search_feedback'] });
  assert.deepEqual(parseArgs(['qmd_adaptive_status']), { _: ['qmd_adaptive_status'] });
});

test('parseArgs handles colon commands as positional', () => {
  assert.deepEqual(parseArgs(['/qmd-adaptive-init']), { _: ['/qmd-adaptive-init'] });
  assert.deepEqual(parseArgs(['/qmd-adaptive-status']), { _: ['/qmd-adaptive-status'] });
  assert.deepEqual(parseArgs(['/qmd-adaptive-configure']), { _: ['/qmd-adaptive-configure'] });
});

test('parseArgs does not interpret -- as separator', () => {
  // The parser does not support -- as positional separator
  // -- becomes key '' with value 'search', and 'foo' is positional
  assert.deepEqual(parseArgs(['--', 'search', 'foo']), { _: ['foo'], '': 'search' });
});

test('parseArgs with all CLI flags from help output', () => {
  const result = parseArgs([
    'search', 'query', '--mode', 'auto', '--scope', 'docs', '--max', '20',
    'feedback', '--selected', 'a.md,b.md', '--rating', 'good', '--force'
  ]);
  assert.deepEqual(result._.slice(0, 2), ['search', 'query']);
  assert.equal(result.mode, 'auto');
  assert.equal(result.scope, 'docs');
  assert.equal(result.max, '20');
});

/* ── CLI subprocess helpers ───────────────────────────────────────────── */

const binScript = path.resolve(__dirname, '../../bin/qmd-adaptive-search.js');

function spawnCli(args: string[], options: { cwd?: string; env?: Record<string, string> } = {}) {
  const result = spawnSync(process.execPath, [binScript, ...args], {
    encoding: 'utf8',
    cwd: options.cwd || process.cwd(),
    env: { ...process.env, ...options.env },
    timeout: 15000
  });
  return {
    stdout: (result.stdout || '').trim(),
    stderr: (result.stderr || '').trim(),
    status: result.status,
    signal: result.signal,
    error: result.error
  };
}

function tempDir(prefix: string) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `qmd-cli-${prefix}-`));
}

/* ── CLI --help output ────────────────────────────────────────────────── */

test('CLI --help prints usage information', () => {
  const { stdout, status } = spawnCli(['--help']);
  assert.equal(status, 0);
  assert.match(stdout, /qmd-adaptive-search/);
  assert.match(stdout, /Usage:/);
  assert.match(stdout, /search/);
  assert.match(stdout, /feedback/);
  assert.match(stdout, /status/);
  assert.match(stdout, /init/);
  assert.match(stdout, /configure/);
  assert.match(stdout, /maintain/);
  assert.match(stdout, /install-qmd/);
  assert.match(stdout, /install-instructions/);
});

test('CLI help command prints usage information', () => {
  const { stdout, status } = spawnCli(['help']);
  assert.equal(status, 0);
  assert.match(stdout, /Usage:/);
});

test('CLI with no arguments prints usage', () => {
  const { stdout, status } = spawnCli([]);
  assert.equal(status, 0);
  assert.match(stdout, /Usage:/);
});

test('CLI help output includes MCP-style tool names', () => {
  const { stdout, status } = spawnCli(['--help']);
  assert.equal(status, 0);
  assert.match(stdout, /qmd_adaptive_search/);
  assert.match(stdout, /qmd_search_feedback/);
  assert.match(stdout, /qmd_adaptive_status/);
  assert.match(stdout, /--read-only/);
});

/* ── help text vs accepted flag set ───────────────────────────────────── */

function usageLineFor(command: string) {
  const line = helpText()
    .split('\n')
    .map((entry) => entry.trim())
    .find((entry) => entry.startsWith(`qmd-adaptive-search ${command} `));
  assert.ok(line, `a usage line for ${command} should exist`);
  return line!;
}

for (const command of ['qmd', 'maintain'] as const) {
  test(`CLI --help lists every flag ${command} accepts`, () => {
    const expectedLine = usageLineFor(command);
    for (const flag of COMMAND_FLAGS[command]) {
      assert.match(
        expectedLine,
        new RegExp(`--${flag}\\b`),
        `the ${command} usage line should document --${flag}`
      );
    }

    const { stdout, status } = spawnCli(['--help']);
    assert.equal(status, 0);
    assert.ok(
      stdout.split('\n').map((entry) => entry.trim()).includes(expectedLine),
      `--help should print the ${command} usage line: ${expectedLine}`
    );
  });
}

test('CLI search --read-only returns results without creating adaptive state', () => {
  const root = tempDir('read-only-search');
  fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(root, 'docs', 'Decision.md'), '# Decision\nPortable evidence compiler.\n', 'utf8');
  const emptyBin = tempDir('read-only-path');
  const { stdout, status } = spawnCli(
    ['search', 'portable evidence', '--read-only', '--max', '5'],
    { cwd: root, env: { PATH: emptyBin, Path: emptyBin } }
  );
  assert.equal(status, 0);
  const payload = JSON.parse(stdout);
  assert.equal(payload.readOnly, true);
  assert.equal(payload.results[0].path, 'docs/Decision.md');
  assert.equal(fs.existsSync(path.join(root, '.qmd-adaptive-search')), false);
});

test('CLI search --read-only before the query finds results', (t) => {
  const root = tempDir('read-only-flag-first');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(root, 'docs', 'Decision.md'), '# Decision\nPortable evidence compiler.\n', 'utf8');
  const { stdout, status, stderr } = spawnCli(
    ['search', '--read-only', 'portable evidence'],
    { cwd: root, env: { PATH: root, Path: root } }
  );
  assert.equal(status, 0, stderr);
  const payload = JSON.parse(stdout);
  assert.equal(payload.readOnly, true);
  assert.equal(payload.results[0].path, 'docs/Decision.md');
  assert.equal(fs.existsSync(path.join(root, '.qmd-adaptive-search')), false);
});

test('CLI configure --reset before the positional preset applies that preset', (t) => {
  const root = tempDir('cfg-reset-positional');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  spawnCli(['init'], { cwd: root });
  const { stdout, status, stderr } = spawnCli(['configure', '--reset', 'docs'], { cwd: root });
  assert.equal(status, 0, stderr);
  assert.equal(JSON.parse(stdout).preset, 'docs');
});

/* ── --max validation ─────────────────────────────────────────────────── */

function searchMaxFixture(t, prefix: string, fileCount = 2) {
  const root = tempDir(prefix);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
  for (let i = 0; i < fileCount; i += 1) {
    fs.writeFileSync(
      path.join(root, 'docs', `Alpha${String(i).padStart(2, '0')}.md`),
      `# Alpha ${i}\nPortable evidence compiler.\n`,
      'utf8'
    );
  }
  return root;
}

for (const [label, maxArgs, expected] of [
  ['non-numeric', ['--max', 'abc'], '--max must be a positive integer (got "abc"); see --help'],
  ['non-numeric equals form', ['--max=abc'], '--max must be a positive integer (got "abc"); see --help'],
  ['zero', ['--max', '0'], '--max must be a positive integer (got "0"); see --help'],
  ['negative', ['--max', '-3'], '--max must be a positive integer (got "-3"); see --help'],
  ['fractional', ['--max', '2.5'], '--max must be a positive integer (got "2.5"); see --help'],
  ['exponent form', ['--max', '1e3'], '--max must be a positive integer (got "1e3"); see --help'],
  ['empty equals form', ['--max='], '--max requires a value for "search"; see --help'],
  ['valueless', ['--max'], '--max requires a value for "search"; see --help']
] as const) {
  test(`CLI search rejects a ${label} --max without running a search`, (t) => {
    const root = searchMaxFixture(t, 'max-invalid');

    const { stdout, stderr, status } = spawnCli(
      ['search', 'portable evidence', '--read-only', ...maxArgs],
      { cwd: root, env: { PATH: root, Path: root } }
    );

    assert.equal(status, 1);
    assert.equal(stderr, expected);
    assert.equal(stdout, '');
    assert.equal(fs.existsSync(path.join(root, '.qmd-adaptive-search')), false);
  });
}

for (const [label, maxArgs, got] of [
  ['non-numeric', ['--max', 'abc'], '"abc"'],
  ['zero', ['--max', '0'], '"0"'],
  ['negative', ['--max', '-3'], '"-3"'],
  ['fractional', ['--max', '2.5'], '"2.5"']
] as const) {
  test(`runCli rejects a ${label} --max before searching`, async (t) => {
    // Register the cwd restore before the fixture cleanup: node:test runs `after` hooks in
    // registration order, and Windows refuses to remove a directory this process is still in.
    const previousCwd = process.cwd();
    t.after(() => process.chdir(previousCwd));
    const root = searchMaxFixture(t, 'max-invalid-in-process');
    process.chdir(root);

    await assert.rejects(
      runCli(['search', 'portable evidence', '--read-only', ...maxArgs]),
      (error: Error) => {
        assert.equal(error.message, `--max must be a positive integer (got ${got}); see --help`);
        return true;
      }
    );
    assert.deepEqual(fs.readdirSync(root), ['docs']);
  });
}

for (const [label, maxArgs, expected] of [
  ['an explicit --max', ['--max', '5'], 5],
  ['no --max flag', [], 10],
  ['an oversized --max', ['--max', '1000'], 30]
] as const) {
  test(`CLI search passes ${label} through to adaptiveSearch unchanged`, (t) => {
    const root = searchMaxFixture(t, 'max-valid', 40);

    const { stdout, status, stderr } = spawnCli(
      ['search', 'portable evidence', '--read-only', ...maxArgs],
      { cwd: root, env: { PATH: root, Path: root } }
    );

    assert.equal(status, 0, stderr);
    const payload = JSON.parse(stdout);
    assert.equal(payload.readOnly, true);
    assert.equal(payload.results.length, expected);
  });
}

test('CLI help reports package.json version', () => {
  const version = packageVersion();
  const help = helpText();
  assert.ok(help.startsWith(`qmd-adaptive-search ${version}`));
  assert.ok(!help.includes('qmd-adaptive-search 0.1.0'));
});

test('CLI --help subprocess reports package.json version', () => {
  const version = packageVersion();
  const { stdout, status } = spawnCli(['--help']);
  assert.equal(status, 0);
  assert.ok(stdout.startsWith(`qmd-adaptive-search ${version}`));
  assert.ok(!stdout.includes('qmd-adaptive-search 0.1.0'));
});

test('CLI install-instructions prints qmd install guidance', () => {
  const { stdout, status } = spawnCli(['install-instructions']);
  assert.equal(status, 0);
  assert.doesNotMatch(stdout.trim(), /^\{/, 'install-instructions should print plain text, not JSON');
  assert.match(stdout, /qmd was not found|Install options:/);
  assert.match(stdout, /@tobilu\/qmd/);
});

/* ── Non-zero exit paths ──────────────────────────────────────────────── */

test('CLI unknown command exits with code 1', () => {
  const { stderr, status } = spawnCli(['nonexistent-command']);
  assert.equal(status, 1);
  assert.match(stderr, /Unknown command/);
});

test('CLI search without query exits with code 1', () => {
  const { stderr, status } = spawnCli(['search']);
  assert.equal(status, 1);
  assert.match(stderr, /query is required/);
});

test('CLI feedback without --selected exits with code 1', () => {
  const { stderr, status } = spawnCli(['feedback']);
  assert.equal(status, 1);
  assert.match(stderr, /--selected is required/);
});

for (const [label, selectionArgs, expected] of [
  ['valueless', ['--selected'], /--selected requires a value for "feedback"; see --help/],
  ['empty', ['--selected', ''], /--selected is required; pass at least one path/],
  ['delimiter-only', ['--selected', ' , ,  '], /--selected is required; pass at least one path/]
] as const) {
  test(`CLI rejects ${label} --selected without recording feedback`, (t) => {
    const root = tempDir('feedback-invalid');
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));

    const { stdout, stderr, status } = spawnCli(
      ['feedback', '--force', ...selectionArgs],
      { cwd: root, env: { PATH: root, Path: root } }
    );

    assert.equal(status, 1);
    assert.match(stderr, expected);
    assert.equal(stdout, '');
    assert.deepEqual(fs.readdirSync(root), []);
  });
}

for (const selectionArgs of [
  ['--selectedPath', 'docs/One.md,docs/Two.md'],
  ['--selectedPaths', 'docs/One.md,docs/Two.md'],
  ['docs/One.md,docs/Two.md']
]) {
  test(`CLI qmd_search_feedback accepts ${selectionArgs[0]}`, (t) => {
    const root = tempDir('feedback-alias');
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));

    const { stdout, stderr, status } = spawnCli(
      ['qmd_search_feedback', ...selectionArgs, '--force'],
      { cwd: root, env: { PATH: root, Path: root } }
    );

    assert.equal(status, 0, stderr);
    const result = JSON.parse(stdout);
    assert.equal(result.ok, true);
    assert.deepEqual(result.selectedPaths, ['docs/One.md', 'docs/Two.md']);
  });
}

for (const [label, ratingArgs] of [
  ['empty', ['--rating', '']],
  ['whitespace-only', ['--rating', '   ']],
  ['unsupported', ['--rating', 'great']],
  ['different-case', ['--rating', 'Good']]
] as const) {
  test(`CLI rejects ${label} --rating without recording feedback`, (t) => {
    const root = tempDir('feedback-rating');
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));

    const { stdout, stderr, status } = spawnCli(
      ['feedback', '--selected', 'docs/Guide.md', '--force', ...ratingArgs],
      { cwd: root, env: { PATH: root, Path: root } }
    );

    assert.equal(status, 1);
    assert.match(stderr, /--rating must be good or bad/);
    assert.match(stderr, /omit --rating to keep the default "good"/);
    assert.equal(stdout, '');
    assert.deepEqual(fs.readdirSync(root), []);
  });
}

test('CLI feedback defaults the rating to good when --rating is absent', (t) => {
  const root = tempDir('feedback-rating-default');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const { stdout, status, stderr } = spawnCli(
    ['feedback', '--selected', 'docs/Guide.md', '--force'],
    { cwd: root, env: { PATH: root, Path: root } }
  );

  assert.equal(status, 0, stderr);
  assert.equal(JSON.parse(stdout).selectedPaths.length, 1);
  const pending = fs.readFileSync(path.join(root, '.qmd-adaptive-search', 'local', 'pending-suggestions.jsonl'), 'utf8')
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line));
  assert.equal(pending.length, 1);
  assert.equal(pending[0].type, 'positive-feedback');
  assert.equal(pending[0].rating, 'good');
});

test('CLI feedback keeps explicit --rating bad and skips learned boosts', (t) => {
  const root = tempDir('feedback-rating-bad');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const { stdout, status, stderr } = spawnCli(
    ['feedback', '--selected', 'docs/Guide.md', '--rating', 'bad', '--force'],
    { cwd: root, env: { PATH: root, Path: root } }
  );

  assert.equal(status, 0, stderr);
  assert.equal(JSON.parse(stdout).selectedPaths.length, 1);
  const localDir = path.join(root, '.qmd-adaptive-search', 'local');
  const pending = fs.readFileSync(path.join(localDir, 'pending-suggestions.jsonl'), 'utf8')
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line));
  assert.equal(pending.length, 1);
  assert.equal(pending[0].type, 'negative-feedback');
  assert.equal(pending[0].rating, 'bad');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(localDir, 'learned-boosts.json'), 'utf8')).boosts, {});
});

test('CLI qmd_search_feedback rejects an unsupported --rating through the alias', (t) => {
  const root = tempDir('feedback-rating-alias');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const { stdout, stderr, status } = spawnCli(
    ['qmd_search_feedback', '--selectedPath', 'docs/Guide.md', '--rating', 'meh', '--force'],
    { cwd: root, env: { PATH: root, Path: root } }
  );

  assert.equal(status, 1);
  assert.match(stderr, /--rating must be good or bad/);
  assert.equal(stdout, '');
  assert.deepEqual(fs.readdirSync(root), []);
});

test('feedbackRating rejects blank, boolean and unsupported values and keeps good/bad', () => {
  assert.equal(feedbackRating(undefined), 'good');
  assert.equal(feedbackRating('good'), 'good');
  assert.equal(feedbackRating('bad'), 'bad');
  assert.equal(feedbackRating(' good '), 'good');
  assert.throws(() => feedbackRating(''), /--rating must be good or bad/);
  assert.throws(() => feedbackRating('   '), /--rating must be good or bad/);
  assert.throws(() => feedbackRating(true), /--rating must be good or bad \(got no value\)/);
  assert.throws(() => feedbackRating('great'), /--rating must be good or bad/);
});

test('CLI feedback records trimmed selected paths and requested rating', (t) => {
  const root = tempDir('feedback-success');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const { stdout, status, stderr } = spawnCli(
    ['feedback', '--selected', '  docs/Architecture.md , docs/ReleasePlan.md  ', '--rating', 'good', '--force'],
    { cwd: root, env: { PATH: root, Path: root } }
  );

  assert.equal(status, 0, stderr);
  const result = JSON.parse(stdout);
  assert.equal(result.ok, true);
  assert.deepEqual(result.selectedPaths, ['docs/Architecture.md', 'docs/ReleasePlan.md']);
  assert.match(result.warnings[0], /accepted forced feedback/);

  const localDir = path.join(root, '.qmd-adaptive-search', 'local');
  const learnedBoosts = JSON.parse(fs.readFileSync(path.join(localDir, 'learned-boosts.json'), 'utf8'));
  assert.deepEqual(learnedBoosts.boosts, {
    'docs/Architecture.md': 0.03,
    'docs/ReleasePlan.md': 0.03
  });

  const learnedAliases = JSON.parse(fs.readFileSync(path.join(localDir, 'learned-aliases.json'), 'utf8'));
  assert.deepEqual(learnedAliases.aliases.docs, ['architecture', 'releaseplan']);

  const pending = fs.readFileSync(path.join(localDir, 'pending-suggestions.jsonl'), 'utf8')
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line));
  assert.equal(pending.length, 1);
  assert.equal(pending[0].type, 'positive-feedback');
  assert.equal(pending[0].rating, 'good');
  assert.deepEqual(pending[0].selectedPaths, ['docs/Architecture.md', 'docs/ReleasePlan.md']);
  assert.equal(pending[0].confidence, 0.25);
});

test('CLI search with empty query string exits with code 1', () => {
  const { stderr, status } = spawnCli(['search', '']);
  assert.equal(status, 1);
  assert.match(stderr, /query is required/);
});

test('CLI configure with unknown preset warns or errors gracefully', () => {
  const root = tempDir('cfg-unknown');
  const { stdout, status } = spawnCli(['configure', '--preset', 'invalid'], { cwd: root });
  // applyPreset throws on unknown preset; exit code should be 1
  assert.equal(status, 1);
  const { stderr: fallbackStderr } = spawnCli(['configure', '--preset', 'invalid'], { cwd: root });
  assert.ok(fallbackStderr);
});

/* ── Dry-run and confirmation messages ────────────────────────────────── */

test('CLI maintain --dry-run shows plan without modifying state', () => {
  const root = tempDir('maint-dry');
  const { stdout, status } = spawnCli(['maintain', '--dry-run'], { cwd: root });
  assert.equal(status, 0);
  const payload = JSON.parse(stdout);
  assert.equal(payload.ok, true);
  assert.equal(payload.dryRun, true);
  assert.ok(Array.isArray(payload.plan.actions));
  // Should not have created project files
  assert.equal(fs.existsSync(path.join(root, '.qmd-adaptive-search')), false);
});

test('CLI maintain dry-run with learned state shows expected cleanup', () => {
  const root = tempDir('maint-learned');
  // Create project with learned state
  spawnCli(['init'], { cwd: root });
  const localDir = path.join(root, '.qmd-adaptive-search', 'local');
  fs.mkdirSync(localDir, { recursive: true });
  fs.writeFileSync(
    path.join(localDir, 'learned-aliases.json'),
    JSON.stringify({ aliases: { content: ['data'], templates: ['views'] } }, null, 2),
    'utf8'
  );

  const { stdout, status } = spawnCli(['maintain', 'learned-aliases', '--dry-run'], { cwd: root });
  assert.equal(status, 0);
  const payload = JSON.parse(stdout);
  assert.equal(payload.ok, true);
  assert.equal(payload.dryRun, true);
  assert.equal(payload.plan.actions.length, 1);
  assert.equal(payload.plan.actions[0].beforeCount, 2);
  // State should remain unchanged after dry-run
  const aliases = JSON.parse(fs.readFileSync(path.join(localDir, 'learned-aliases.json'), 'utf8'));
  assert.equal(Object.keys(aliases.aliases).length, 2);
});

test('CLI qmd setup --dry-run shows plan without executing', () => {
  const root = tempDir('qmd-dry');
  spawnCli(['init'], { cwd: root });
  fs.writeFileSync(
    path.join(root, '.qmd-adaptive-search', 'config.json'),
    JSON.stringify({ qmdCommand: [process.execPath, '-e', 'process.exit(0)'] }, null, 2),
    'utf8'
  );
  const { stdout, status } = spawnCli(['qmd', 'setup', '--dry-run'], { cwd: root });
  assert.equal(status, 0);
  const payload = JSON.parse(stdout);
  assert.ok(payload.plan);
  assert.equal(payload.plan.operation, 'setup');
});

for (const operation of ['update', 'embed']) {
  test(`CLI qmd ${operation} --dry-run shows the plan without running the operation`, (t) => {
    const root = tempDir(`qmd-${operation}-dry`);
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));

    const marker = path.join(root, 'qmd-operation.txt');
    const stub = path.join(root, 'qmd-stub.cjs');
    // Plan generation probes `status`; record any command beyond that probe.
    fs.writeFileSync(stub, `
      const command = process.argv[2];
      if (command !== 'status') require('node:fs').writeFileSync(${JSON.stringify(marker)}, command ?? '(no command)');
    `);
    const qmdCommand = [process.execPath, stub];
    const configDir = path.join(root, '.qmd-adaptive-search');
    fs.mkdirSync(configDir);
    fs.writeFileSync(path.join(configDir, 'config.json'), JSON.stringify({ qmdCommand }));

    const { stdout, status, stderr } = spawnCli(['qmd', operation, '--dry-run'], { cwd: root });

    assert.equal(status, 0, stderr);
    const { plan } = JSON.parse(stdout);
    assert.equal(plan.operation, operation);
    assert.equal(plan.qmdAvailable, true);
    assert.deepEqual(plan.qmdCommand, qmdCommand);
    assert.equal(fs.existsSync(marker), false, `dry run must not execute qmd ${operation}`);
  });
}

/* ── CLI init and status ──────────────────────────────────────────────── */

test('CLI init creates project config', () => {
  const root = tempDir('init');
  const { stdout, status } = spawnCli(['init'], { cwd: root });
  assert.equal(status, 0);
  const payload = JSON.parse(stdout);
  assert.equal(payload.ok, true);
  assert.equal(fs.existsSync(path.join(root, '.qmd-adaptive-search', 'config.json')), true);
});

test('CLI init with --force reinitializes', () => {
  const root = tempDir('init-force');
  spawnCli(['init'], { cwd: root });
  // Modify config to test re-init
  const configPath = path.join(root, '.qmd-adaptive-search', 'config.json');
  fs.writeFileSync(configPath, JSON.stringify({ custom: true }, null, 2), 'utf8');
  const { stdout, status } = spawnCli(['init', '--force'], { cwd: root });
  assert.equal(status, 0);
  const payload = JSON.parse(stdout);
  assert.equal(payload.ok, true);
});

test('CLI status returns JSON with aliases and boosts', () => {
  const root = tempDir('status');
  spawnCli(['init'], { cwd: root });
  const { stdout, status } = spawnCli(['status'], { cwd: root });
  assert.equal(status, 0);
  const payload = JSON.parse(stdout);
  // Status should contain core fields
  assert.ok('aliases' in payload);
  assert.ok('boosts' in payload);
  assert.ok('qmd' in payload);
  assert.ok('manifest' in payload);
  assert.ok('diagnosis' in payload);
  assert.equal(payload.aliases.shared, 0);
  assert.equal(payload.aliases.learned, 0);
  assert.equal(payload.boosts.shared, 0);
  assert.equal(payload.boosts.learned, 0);
});

test('CLI status from uninitialized directory auto-initializes', () => {
  const root = tempDir('status-auto');
  const { stdout, status } = spawnCli(['status'], { cwd: root });
  assert.equal(status, 0);
  const payload = JSON.parse(stdout);
  assert.ok('aliases' in payload);
  // Should have auto-initialized
  assert.equal(fs.existsSync(path.join(root, '.qmd-adaptive-search', 'config.json')), true);
});

test('CLI /qmd-adaptive-init colon command works', () => {
  const root = tempDir('colon-init');
  const { stdout, status } = spawnCli(['/qmd-adaptive-init'], { cwd: root });
  assert.equal(status, 0);
  const payload = JSON.parse(stdout);
  assert.equal(payload.ok, true);
});

test('CLI configure --preset docs applies the preset', () => {
  const root = tempDir('cfg-docs');
  spawnCli(['init'], { cwd: root });
  const { stdout, status } = spawnCli(['configure', '--preset', 'docs'], { cwd: root });
  assert.equal(status, 0);
  const payload = JSON.parse(stdout);
  assert.equal(payload.preset, 'docs');
});

test('CLI configure with positional preset works', () => {
  const root = tempDir('cfg-pos');
  spawnCli(['init'], { cwd: root });
  const { stdout, status } = spawnCli(['configure', 'privacy'], { cwd: root });
  assert.equal(status, 0);
  const payload = JSON.parse(stdout);
  assert.equal(payload.preset, 'privacy');
});

test('CLI configure --reset applies defaults before preset', () => {
  const root = tempDir('cfg-reset');
  spawnCli(['init'], { cwd: root });
  const { stdout, status } = spawnCli(['configure', '--preset', 'code', '--reset'], { cwd: root });
  assert.equal(status, 0);
  const payload = JSON.parse(stdout);
  assert.equal(payload.preset, 'code');
});

/* ── MCP-style tool name aliases for init, status, configure ──────────── */

test('CLI /qmd-adaptive-status colon command returns status', () => {
  const root = tempDir('colon-status');
  spawnCli(['init'], { cwd: root });
  const { stdout, status } = spawnCli(['/qmd-adaptive-status'], { cwd: root });
  assert.equal(status, 0);
  const payload = JSON.parse(stdout);
  assert.ok('aliases' in payload);
});

test('CLI /qmd-adaptive-configure colon command works', () => {
  const root = tempDir('colon-cfg');
  spawnCli(['init'], { cwd: root });
  const { stdout, status } = spawnCli(['/qmd-adaptive-configure', 'mixed'], { cwd: root });
  assert.equal(status, 0);
  const payload = JSON.parse(stdout);
  assert.equal(payload.preset, 'mixed');
});

/* ── Malformed pending-suggestions regression ─────────────────────────── */

const validSuggestion = {
  id: 'valid-suggestion',
  createdAt: '2026-01-01T00:00:00.000Z',
  type: 'positive-feedback',
  rating: 'good',
  selectedPaths: ['docs/Guide.md'],
  anchors: ['guide'],
  confidence: 0.25,
  note: 'local boost/alias applied; approve in review to share'
};

function projectWithMalformedPending(t) {
  const root = tempDir('malformed-pending');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  spawnCli(['init'], { cwd: root });
  const pendingFile = path.join(root, '.qmd-adaptive-search', 'local', 'pending-suggestions.jsonl');
  fs.mkdirSync(path.dirname(pendingFile), { recursive: true });
  fs.writeFileSync(pendingFile, `${JSON.stringify(validSuggestion)}\nnot-json-at-all\n`, 'utf8');
  return { root, pendingFile };
}

test('CLI status reports malformed pending-suggestion lines instead of crashing', (t) => {
  const { root } = projectWithMalformedPending(t);
  const { stdout, status, stderr } = spawnCli(['status'], { cwd: root });
  assert.equal(status, 0, stderr);
  const payload = JSON.parse(stdout);
  assert.equal(payload.pendingSuggestions, 1);
  assert.equal(payload.pendingSuggestionsMalformed, 1);
  assert.equal(payload.warnings.length, 1);
  assert.match(payload.warnings[0], /pending-suggestions\.jsonl/);
  assert.match(payload.warnings[0], /1 malformed line/);
  const bucket = payload.diagnosis.buckets.find((b) => b.name === 'pending-suggestion-backlog');
  assert.equal(bucket.details.malformedLineCount, 1);
  assert.match(bucket.message, /Skipped 1 malformed line/);
});

test('CLI review lists only valid suggestions and reports the malformed count', (t) => {
  const { root } = projectWithMalformedPending(t);
  const { stdout, status, stderr } = spawnCli(['review'], { cwd: root });
  assert.equal(status, 0, stderr);
  const payload = JSON.parse(stdout);
  assert.equal(payload.count, 1);
  assert.equal(payload.malformedLineCount, 1);
  assert.deepEqual(payload.suggestions, [validSuggestion]);
});

test('CLI maintain pending-suggestions stays readable and clearable with a malformed line', (t) => {
  const { root, pendingFile } = projectWithMalformedPending(t);
  const dryRun = spawnCli(['maintain', 'pending-suggestions', '--dry-run'], { cwd: root });
  assert.equal(dryRun.status, 0, dryRun.stderr);
  const plan = JSON.parse(dryRun.stdout);
  assert.equal(plan.ok, true);
  assert.equal(plan.dryRun, true);
  assert.equal(plan.plan.actions[0].target, 'pending-suggestions');
  assert.equal(plan.plan.actions[0].beforeCount, 1);
  assert.match(fs.readFileSync(pendingFile, 'utf8'), /not-json-at-all/);

  const cleared = spawnCli(['maintain', 'pending-suggestions', '--yes'], { cwd: root });
  assert.equal(cleared.status, 0, cleared.stderr);
  const result = JSON.parse(cleared.stdout);
  assert.equal(result.ok, true);
  assert.equal(result.actions[0].cleared, 1);
  assert.equal(fs.readFileSync(pendingFile, 'utf8'), '');
});

/* ── --flag=value form and unknown-flag rejection ─────────────────────── */

test('parseArgs accepts --flag=value by splitting on the first =', () => {
  assert.deepEqual(parseArgs(['--max=10']), { _: [], max: '10' });
  assert.deepEqual(parseArgs(['--rating=bad']), { _: [], rating: 'bad' });
  assert.deepEqual(parseArgs(['--mode=auto', '--scope=docs']), { _: [], mode: 'auto', scope: 'docs' });
  assert.deepEqual(parseArgs(['--query=a=b']), { _: [], query: 'a=b' });
  assert.deepEqual(
    parseArgs(['search', 'q', '--max=5', '--read-only']),
    { _: ['search', 'q'], max: '5', 'read-only': true }
  );
});

test('parseArgs still returns true for documented boolean flags', () => {
  assert.deepEqual(parseArgs(['--read-only']), { _: [], 'read-only': true });
  assert.deepEqual(parseArgs(['--dry-run']), { _: [], 'dry-run': true });
  assert.deepEqual(parseArgs(['--approve']), { _: [], approve: true });
  assert.deepEqual(parseArgs(['--plan']), { _: [], plan: true });
});

function searchFixture(t) {
  const root = tempDir('flag-forms-search');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(root, 'docs', 'Decision.md'), '# Decision\nPortable evidence compiler.\n', 'utf8');
  return root;
}

for (const [label, flagArgs] of [
  ['space form', ['--mode', 'auto', '--scope', 'docs', '--max', '5', '--read-only']],
  ['equals form', ['--mode=auto', '--scope=docs', '--max=5', '--read-only']]
] as const) {
  test(`CLI search accepts documented flags in ${label} without state writes`, (t) => {
    const root = searchFixture(t);
    const { stdout, status, stderr } = spawnCli(
      ['search', 'portable evidence', ...flagArgs],
      { cwd: root, env: { PATH: root, Path: root } }
    );
    assert.equal(status, 0, stderr);
    const payload = JSON.parse(stdout);
    assert.equal(payload.readOnly, true);
    assert.equal(payload.results[0].path, 'docs/Decision.md');
    assert.equal(fs.existsSync(path.join(root, '.qmd-adaptive-search')), false);
  });
}

for (const [label, queryArgs] of [
  ['space form', ['--query', 'portable evidence']],
  ['equals form', ['--query=portable evidence']]
] as const) {
  test(`CLI search accepts --query in ${label}`, (t) => {
    const root = searchFixture(t);
    const { stdout, status, stderr } = spawnCli(
      ['search', ...queryArgs, '--read-only'],
      { cwd: root, env: { PATH: root, Path: root } }
    );
    assert.equal(status, 0, stderr);
    assert.equal(JSON.parse(stdout).results[0].path, 'docs/Decision.md');
  });
}

for (const [label, flagArgs] of [
  ['space form', ['--selected', 'docs/Guide.md', '--rating', 'bad', '--force']],
  ['equals form', ['--selected=docs/Guide.md', '--rating=bad', '--force']],
  ['equals boolean', ['--selected=docs/Guide.md', '--rating=bad', '--force=true']],
  ['selectedPath alias', ['--selectedPath=docs/Guide.md', '--rating=bad', '--force']],
  ['selectedPaths alias', ['--selectedPaths=docs/Guide.md', '--rating=bad', '--force']]
] as const) {
  test(`CLI feedback accepts documented flags in ${label}`, (t) => {
    const root = tempDir('flag-forms-feedback');
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const { stdout, status, stderr } = spawnCli(
      ['feedback', ...flagArgs],
      { cwd: root, env: { PATH: root, Path: root } }
    );
    assert.equal(status, 0, stderr);
    const payload = JSON.parse(stdout);
    assert.equal(payload.ok, true);
    assert.deepEqual(payload.selectedPaths, ['docs/Guide.md']);
  });
}

for (const [label, flagArgs] of [
  ['space form', ['--preset', 'docs', '--reset']],
  ['equals form', ['--preset=docs', '--reset']],
  ['equals boolean', ['--preset=docs', '--reset=true']]
] as const) {
  test(`CLI configure accepts documented flags in ${label}`, (t) => {
    const root = tempDir('flag-forms-configure');
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const { stdout, status, stderr } = spawnCli(['configure', ...flagArgs], { cwd: root });
    assert.equal(status, 0, stderr);
    assert.equal(JSON.parse(stdout).preset, 'docs');
  });
}

test('CLI configure accepts --dry-run', (t) => {
  const root = tempDir('flag-forms-configure-dry');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { status, stderr } = spawnCli(['configure', '--preset=code', '--dry-run'], { cwd: root });
  assert.equal(status, 0, stderr);
});

for (const forceArgs of [['--force'], ['--force=true']]) {
  test(`CLI init accepts ${forceArgs[0]}`, (t) => {
    const root = tempDir('flag-forms-init');
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const { stdout, status, stderr } = spawnCli(['init', ...forceArgs], { cwd: root });
    assert.equal(status, 0, stderr);
    assert.equal(JSON.parse(stdout).ok, true);
  });
}

for (const approveArgs of [['--approve'], ['--approve=true']]) {
  test(`CLI review accepts ${approveArgs[0]}`, (t) => {
    const root = tempDir('flag-forms-review');
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    spawnCli(['init'], { cwd: root });
    const { status, stderr } = spawnCli(['review', ...approveArgs], { cwd: root });
    assert.equal(status, 0, stderr);
  });
}

for (const managerArgs of [['--manager', 'bogus'], ['--manager=bogus'], ['--manager=bogus', '--yes']]) {
  test(`CLI install-qmd parses ${managerArgs.join(' ')} before rejecting the manager`, (t) => {
    const root = tempDir('flag-forms-install-qmd');
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const { stderr, status } = spawnCli(['install-qmd', ...managerArgs], { cwd: root });
    assert.equal(status, 1);
    assert.equal(stderr, 'Unknown manager: bogus');
  });
}

for (const [label, flagArgs] of [
  ['space form', ['--dry-run', '--yes']],
  ['equals form', ['--dry-run=true', '--yes=true']],
  ['plan alias', ['--plan']]
] as const) {
  test(`CLI qmd setup accepts documented flags in ${label}`, (t) => {
    const root = tempDir('flag-forms-qmd');
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const { stdout, status, stderr } = spawnCli(['qmd', 'setup', ...flagArgs], { cwd: root });
    assert.equal(status, 0, stderr);
    assert.equal(JSON.parse(stdout).plan.operation, 'setup');
  });
}

for (const forceArgs of [['--force'], ['--force=true']]) {
  test(`CLI qmd embed --dry-run accepts ${forceArgs[0]}`, (t) => {
    const root = tempDir('flag-forms-qmd-embed');
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const { stdout, status, stderr } = spawnCli(['qmd', 'embed', '--dry-run', ...forceArgs], { cwd: root });
    assert.equal(status, 0, stderr);
    assert.equal(JSON.parse(stdout).plan.operation, 'embed');
  });
}

test('CLI qmd setup keeps the --path target flag the planning code reads', (t) => {
  const root = tempDir('flag-forms-qmd-path');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
  for (const flagArgs of [['--path', 'docs'], ['--path=docs']] as const) {
    const { stdout, status, stderr } = spawnCli(['qmd', 'setup', '--dry-run', ...flagArgs], { cwd: root });
    assert.equal(status, 0, stderr);
    const target = JSON.parse(stdout).plan.target;
    assert.equal(typeof target, 'string');
    assert.equal(target.replace(/\\/g, '/').endsWith('/docs'), true, target);
  }
});

for (const [label, flagArgs] of [
  ['space form', ['--targets', 'learned-aliases', '--dry-run', '--yes']],
  ['equals form', ['--targets=learned-aliases', '--dry-run=true', '--yes=true']],
  ['plan alias', ['--targets=learned-aliases', '--plan']]
] as const) {
  test(`CLI maintain accepts documented flags in ${label}`, (t) => {
    const root = tempDir('flag-forms-maintain');
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const { stdout, status, stderr } = spawnCli(['maintain', ...flagArgs], { cwd: root });
    assert.equal(status, 0, stderr);
    const payload = JSON.parse(stdout);
    assert.equal(payload.dryRun, true);
    assert.equal(payload.plan.actions[0].target, 'learned-aliases');
    assert.equal(fs.existsSync(path.join(root, '.qmd-adaptive-search')), false);
  });
}

for (const [argv, flag, command] of [
  [['search', 'q', '--readonly'], 'readonly', 'search'],
  [['search', 'q', '--readonly=true'], 'readonly', 'search'],
  [['search', 'q', '--maxx=10'], 'maxx', 'search'],
  [['qmd_adaptive_search', 'q', '--readonly'], 'readonly', 'qmd_adaptive_search'],
  [['qmd', 'embed', '--dryrun'], 'dryrun', 'qmd'],
  [['qmd', 'embed', '--dryRun'], 'dryRun', 'qmd'],
  [['qmd', 'setup', '--dryrun'], 'dryrun', 'qmd'],
  [['maintain', '--dryrun'], 'dryrun', 'maintain'],
  [['feedback', '--selected=docs/Guide.md', '--dryrun'], 'dryrun', 'feedback'],
  [['status', '--read-only'], 'read-only', 'status']
] as const) {
  test(`CLI rejects --${flag} for ${command} before touching project state`, (t) => {
    const root = tempDir('unknown-flag');
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const { stdout, stderr, status } = spawnCli([...argv], { cwd: root, env: { PATH: root, Path: root } });
    assert.equal(status, 1);
    assert.equal(stderr, `Unknown flag --${flag} for "${command}"; see --help`);
    assert.equal(stdout, '');
    assert.deepEqual(fs.readdirSync(root), []);
  });
}

for (const argv of [['--help'], ['search', 'portable evidence', '--help']] as const) {
  test(`CLI ${argv.join(' ')} prints the help text instead of running the command`, (t) => {
    const root = tempDir('help-flag');
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const { stdout, status, stderr } = spawnCli([...argv], { cwd: root });
    assert.equal(status, 0, stderr);
    assert.match(stdout, /Usage:/);
    assert.match(stdout, /qmd-adaptive-search search <query>/);
    assert.equal(fs.existsSync(path.join(root, '.qmd-adaptive-search')), false);
  });
}

/* ── value-taking flags with no value ─────────────────────────────────── */

for (const [command, flag] of [
  ['search', 'query'],
  ['search', 'mode'],
  ['search', 'scope'],
  ['search', 'max'],
  ['feedback', 'selected'],
  ['feedback', 'rating'],
  ['configure', 'preset'],
  ['install-qmd', 'manager'],
  ['maintain', 'targets'],
  ['qmd', 'path']
] as const) {
  const expected = `--${flag} requires a value for "${command}"; see --help`;

  test(`parseArgs rejects a valueless --${flag} for ${command}`, () => {
    for (const argv of [
      [command, `--${flag}`],
      [command, `--${flag}`, '--dry-run'],
      [command, `--${flag}=`]
    ]) {
      assert.throws(() => parseArgs(argv), { message: expected }, argv.join(' '));
    }
  });

  test(`CLI ${command} rejects a valueless --${flag} before touching project state`, (t) => {
    const root = tempDir('valueless-flag');
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));

    for (const flagArgs of [[`--${flag}`], [`--${flag}=`]]) {
      const { stdout, stderr, status } = spawnCli([command, ...flagArgs], {
        cwd: root,
        env: { PATH: root, Path: root }
      });
      assert.equal(status, 1, flagArgs[0]);
      assert.equal(stderr, expected);
      assert.equal(stdout, '');
    }
    assert.deepEqual(fs.readdirSync(root), []);
  });
}

test('parseArgs reports a valueless flag without a command when none was given', () => {
  assert.throws(() => parseArgs(['--query']), { message: '--query requires a value; see --help' });
  assert.throws(() => parseArgs(['--max=']), { message: '--max requires a value; see --help' });
});

test('runCli rejects a valueless --query before searching', async (t) => {
  // Register the cwd restore before the fixture cleanup: node:test runs `after` hooks in
  // registration order, and Windows refuses to remove a directory this process is still in.
  const previousCwd = process.cwd();
  t.after(() => process.chdir(previousCwd));
  const root = tempDir('valueless-query');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  process.chdir(root);

  await assert.rejects(
    runCli(['search', 'portable evidence', '--query']),
    (error: Error) => {
      assert.equal(error.message, '--query requires a value for "search"; see --help');
      return true;
    }
  );
  assert.deepEqual(fs.readdirSync(root), []);
});

test('parseArgs keeps boolean flags boolean when no value follows', () => {
  assert.deepEqual(parseArgs(['qmd', 'embed', '--dry-run', '--force']), {
    _: ['qmd', 'embed'],
    'dry-run': true,
    force: true
  });
  assert.deepEqual(parseArgs(['init', '--force']), { _: ['init'], force: true });
  assert.deepEqual(parseArgs(['maintain', '--dry-run', 'learned-aliases']), {
    _: ['maintain', 'learned-aliases'],
    'dry-run': true
  });
  assert.deepEqual(parseArgs(['configure', '--dry-run=true']), { _: ['configure'], 'dry-run': true });
});

test('parseArgs keeps positionals and the --flag=value form for value-taking flags', () => {
  assert.deepEqual(parseArgs(['search', 'portable evidence', '--max', '5']), {
    _: ['search', 'portable evidence'],
    max: '5'
  });
  assert.deepEqual(parseArgs(['maintain', '--targets', 'learned-aliases', 'learned-boosts']), {
    _: ['maintain', 'learned-boosts'],
    targets: 'learned-aliases'
  });
  assert.deepEqual(parseArgs(['search', '--query=portable evidence']), {
    _: ['search'],
    query: 'portable evidence'
  });
  assert.deepEqual(parseArgs(['maintain', '--targets=learned-aliases']), {
    _: ['maintain'],
    targets: 'learned-aliases'
  });
});
