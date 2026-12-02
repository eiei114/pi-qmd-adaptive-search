import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readJsonLines, readJsonLinesReport } from '../src/fs-utils.js';

function tempFile(t, content?: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qmd-fs-utils-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'pending-suggestions.jsonl');
  if (content !== undefined) fs.writeFileSync(file, content, 'utf8');
  return file;
}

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
