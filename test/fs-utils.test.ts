import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readJsonLines, readJsonLinesReport, updateGitignore } from '../src/fs-utils.js';
import { initProject } from '../src/config.js';

function tempFile(t, content?: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qmd-fs-utils-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'pending-suggestions.jsonl');
  if (content !== undefined) fs.writeFileSync(file, content, 'utf8');
  return file;
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qmd-fs-utils-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const GITIGNORE_ENTRIES = '.qmd-adaptive-search/local/\n.qmd-adaptive-search/logs/\n';

test('readJsonLinesReport returns all values for a valid-only file', (t) => {
  const values = [{ id: 'first' }, { id: 'second' }];
  const file = tempFile(t, values.map((value) => JSON.stringify(value)).join('\n') + '\n');

  assert.deepEqual(readJsonLinesReport(file), { values, malformedLineCount: 0 });
  assert.deepEqual(readJsonLines(file), values);
});

test('readJsonLinesReport skips malformed lines and reports the count', (t) => {
  const valid = { id: 'valid', rating: 'good' };
  const file = tempFile(t, `${JSON.stringify(valid)}\nnot-json-at-all\n`);

  assert.deepEqual(readJsonLinesReport(file), { values: [valid], malformedLineCount: 1 });
  assert.deepEqual(readJsonLines(file), [valid]);
});

test('readJsonLinesReport handles CRLF and blank lines without counting them as malformed', (t) => {
  const valid = { id: 'crlf' };
  const file = tempFile(t, `\r\n${JSON.stringify(valid)}\r\n\r\nbroken{\r\n`);

  assert.deepEqual(readJsonLinesReport(file), { values: [valid], malformedLineCount: 1 });
});

test('readJsonLinesReport on a blank-line-only file returns no values and no malformed lines', (t) => {
  const file = tempFile(t, '\n\r\n\n');

  assert.deepEqual(readJsonLinesReport(file), { values: [], malformedLineCount: 0 });
  assert.deepEqual(readJsonLines(file), []);
});

test('readJsonLinesReport on a missing file returns empty values and zero malformed count', (t) => {
  const file = tempFile(t);

  assert.deepEqual(readJsonLinesReport(file), { values: [], malformedLineCount: 0 });
  assert.deepEqual(readJsonLines(file), []);
});

test('readJsonLinesReport on an all-malformed file drops every line and counts them', (t) => {
  const file = tempFile(t, 'not-json-at-all\n{truncated\n');

  assert.deepEqual(readJsonLinesReport(file), { values: [], malformedLineCount: 2 });
  assert.deepEqual(readJsonLines(file), []);
});

test('initProject creates .gitignore with both entries when none exists', (t) => {
  const root = tempDir(t);
  const gitignore = path.join(root, '.gitignore');

  const result = initProject(root);

  assert.equal(result.gitignoreUpdated, true);
  assert.equal(fs.readFileSync(gitignore, 'utf8'), GITIGNORE_ENTRIES);
});

test('updateGitignore starts the appended block on a new line when the file lacks a final newline', (t) => {
  const root = tempDir(t);
  const gitignore = path.join(root, '.gitignore');
  const existing = 'node_modules/\n*.log';
  fs.writeFileSync(gitignore, existing, 'utf8');

  const result = initProject(root);

  assert.equal(result.gitignoreUpdated, true);
  const written = fs.readFileSync(gitignore);
  // Existing content must be byte-identical before the append.
  assert.deepEqual(written.subarray(0, Buffer.byteLength(existing)), Buffer.from(existing, 'utf8'));
  assert.equal(written.toString('utf8'), `${existing}\n${GITIGNORE_ENTRIES}`);
});

test('updateGitignore leaves a .gitignore that already lists both entries untouched', (t) => {
  const root = tempDir(t);
  const gitignore = path.join(root, '.gitignore');
  const existing = `node_modules/\n${GITIGNORE_ENTRIES}`;
  fs.writeFileSync(gitignore, existing, 'utf8');
  // Pin mtime to a fixed past instant so any rewrite is detectable even on
  // filesystems with coarse timestamp resolution.
  const pinned = new Date('2020-01-01T00:00:00Z');
  fs.utimesSync(gitignore, pinned, pinned);
  const beforeBytes = fs.readFileSync(gitignore);
  const beforeMtimeMs = fs.statSync(gitignore).mtimeMs;

  const result = initProject(root);

  assert.equal(result.gitignoreUpdated, false);
  assert.deepEqual(fs.readFileSync(gitignore), beforeBytes);
  assert.equal(fs.statSync(gitignore).mtimeMs, beforeMtimeMs);
});

test('updateGitignore appends only the missing entry and never repeats the existing one', (t) => {
  const root = tempDir(t);
  const gitignore = path.join(root, '.gitignore');
  fs.writeFileSync(gitignore, 'node_modules/\n.qmd-adaptive-search/local/\n', 'utf8');

  const result = initProject(root);

  assert.equal(result.gitignoreUpdated, true);
  assert.equal(
    fs.readFileSync(gitignore, 'utf8'),
    'node_modules/\n.qmd-adaptive-search/local/\n.qmd-adaptive-search/logs/\n'
  );
});

test('updateGitignore keeps CRLF content as-is and appends LF lines', (t) => {
  const root = tempDir(t);
  const gitignore = path.join(root, '.gitignore');
  fs.writeFileSync(gitignore, 'node_modules/\r\n', 'utf8');

  const result = initProject(root);

  assert.equal(result.gitignoreUpdated, true);
  // Current behaviour: no normalisation. The text ends with '\n' (from CRLF),
  // so no prefix newline is added, and the appended block uses LF, leaving
  // mixed line endings. If the implementation ever normalises CRLF, update
  // this expectation deliberately.
  assert.equal(fs.readFileSync(gitignore, 'utf8'), `node_modules/\r\n${GITIGNORE_ENTRIES}`);
});

test('two consecutive inits never duplicate entries and the second reports gitignoreUpdated false', (t) => {
  const root = tempDir(t);
  const gitignore = path.join(root, '.gitignore');

  const first = initProject(root);
  const afterFirst = fs.readFileSync(gitignore);
  const second = initProject(root);

  assert.equal(first.gitignoreUpdated, true);
  assert.equal(second.gitignoreUpdated, false);
  assert.deepEqual(fs.readFileSync(gitignore), afterFirst);
  assert.equal(afterFirst.toString('utf8'), GITIGNORE_ENTRIES);
});

test('updateGitignore rethrows non-ENOENT read errors instead of dropping the entries', (t) => {
  const root = tempDir(t);
  // A directory at the .gitignore path makes readFileSync fail with EISDIR.
  fs.mkdirSync(path.join(root, '.gitignore'));

  assert.throws(() => updateGitignore(root), { code: 'EISDIR' });
  assert.throws(() => initProject(root), { code: 'EISDIR' });
});
