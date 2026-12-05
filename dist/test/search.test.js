import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { adaptiveSearch, recordFeedback, reviewSuggestions, approveSuggestions, adaptiveStatus, initProject, installInstructions, qmdOperationPlan, runQmdOperation } from '../src/index.js';
import { detectQmd, parseQmdSearchOutput } from '../src/qmd.js';
import { walkFiles, CONTENT_SAMPLE_CHARS } from '../src/fs-utils.js';
function tempProject() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qmd-adaptive-'));
    fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(root, 'docs', 'ProductSpec.md'), '---\nlead: Workout product decisions.\n---\n# Product Spec\nData portability and export decisions.\n', 'utf8');
    fs.writeFileSync(path.join(root, 'README.md'), '# Test Project\n', 'utf8');
    return root;
}
function configureMockQmd(root, body) {
    initProject(root);
    const mockPath = path.join(root, 'mock-qmd.cjs');
    fs.writeFileSync(mockPath, body, 'utf8');
    fs.writeFileSync(path.join(root, '.qmd-adaptive-search', 'config.json'), JSON.stringify({ qmdCommand: [process.execPath, mockPath] }, null, 2), 'utf8');
    return mockPath;
}
function writeFakeQmd(root, options = {}) {
    const script = path.join(root, 'fake-qmd.mjs');
    fs.writeFileSync(script, `
const command = process.argv[2];
if (command === 'status' || command === '--version') {
  console.log('fake qmd ready');
  process.exit(0);
}
if (command === 'search') {
  ${options.searchStatus === 1 ? `console.error(${JSON.stringify(options.searchStderr || 'search failed')}); process.exit(1);` : `console.log(${JSON.stringify(options.searchStdout || '')}); process.exit(0);`}
}
if (command === 'query') {
  ${options.queryStatus === 1 ? `console.error(${JSON.stringify(options.queryStderr || 'query failed')}); process.exit(1);` : `console.log(${JSON.stringify(options.queryStdout || '')}); process.exit(0);`}
}
console.error('unexpected command: ' + command);
process.exit(1);
`, 'utf8');
    return [process.execPath, script];
}
function configureFakeQmd(root, options = {}) {
    initProject(root);
    const configPath = path.join(root, '.qmd-adaptive-search', 'config.json');
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    config.qmdCommand = writeFakeQmd(root, options);
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
}
function configureSearchOptions(root, search) {
    const configPath = path.join(root, '.qmd-adaptive-search', 'config.json');
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    config.search = { ...(config.search || {}), ...search };
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
}
function writeLearnedAliases(root, aliases) {
    const p = path.join(root, '.qmd-adaptive-search', 'local', 'learned-aliases.json');
    fs.writeFileSync(p, JSON.stringify({ aliases }, null, 2), 'utf8');
}
function writeLearnedBoosts(root, boosts) {
    const p = path.join(root, '.qmd-adaptive-search', 'local', 'learned-boosts.json');
    fs.writeFileSync(p, JSON.stringify({ boosts }, null, 2), 'utf8');
}
function withPathPrefix(prefix, run) {
    const pathKey = Object.keys(process.env).find((key) => key.toLowerCase() === 'path') || 'PATH';
    const oldPath = process.env[pathKey];
    process.env[pathKey] = `${prefix}${path.delimiter}${oldPath || ''}`;
    try {
        return run();
    }
    finally {
        if (oldPath === undefined)
            delete process.env[pathKey];
        else
            process.env[pathKey] = oldPath;
    }
}
function readAllFiles(root) {
    const values = [];
    function walk(dir) {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const abs = path.join(dir, entry.name);
            if (entry.isDirectory())
                walk(abs);
            else
                values.push(fs.readFileSync(abs, 'utf8'));
        }
    }
    walk(root);
    return values.join('\n');
}
function fileMtimes(root) {
    const values = {};
    function walk(dir) {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const abs = path.join(dir, entry.name);
            if (entry.isDirectory())
                walk(abs);
            else
                values[path.relative(root, abs)] = fs.statSync(abs).mtimeMs;
        }
    }
    walk(root);
    return values;
}
test('shared project walker excludes VCS and dependency trees while preserving relative paths', () => {
    const root = tempProject();
    fs.mkdirSync(path.join(root, 'node_modules', 'ignored'), { recursive: true });
    fs.mkdirSync(path.join(root, '.git', 'ignored'), { recursive: true });
    fs.writeFileSync(path.join(root, 'docs', 'nested.txt'), 'nested', 'utf8');
    fs.writeFileSync(path.join(root, 'node_modules', 'ignored', 'package.json'), '{}', 'utf8');
    fs.writeFileSync(path.join(root, '.git', 'ignored', 'state'), 'state', 'utf8');
    assert.deepEqual(walkFiles(root).sort(), ['README.md', 'docs/ProductSpec.md', 'docs/nested.txt']);
});
test('search creates lightweight config and returns fallback result', () => {
    const root = tempProject();
    initProject(root);
    configureFakeQmd(root, { searchStatus: 1, searchStderr: 'search failed' });
    const result = adaptiveSearch({ query: 'product decisions', maxResults: 5 }, { root });
    assert.equal(fs.existsSync(path.join(root, '.qmd-adaptive-search', 'config.json')), true);
    assert.equal(result.results[0].path, 'docs/ProductSpec.md');
    assert.equal(result.results[0].lead, 'Workout product decisions.');
    assert.ok(result.warnings.some((warning) => warning.includes('fallback used')));
});
test('feedback learns from recent result without storing raw query', () => {
    const root = tempProject();
    adaptiveSearch({ query: 'product decisions', maxResults: 5 }, { root });
    const feedback = recordFeedback({ selectedPath: 'docs/ProductSpec.md', rating: 'good' }, { root });
    assert.equal(feedback.ok, true);
    const recent = JSON.parse(fs.readFileSync(path.join(root, '.qmd-adaptive-search', 'local', 'recent-searches.json'), 'utf8'));
    assert.equal(Object.hasOwn(recent.searches[0], 'query'), false);
    assert.equal(Object.hasOwn(recent.searches[0], 'queryHash'), false);
    const boosts = JSON.parse(fs.readFileSync(path.join(root, '.qmd-adaptive-search', 'local', 'learned-boosts.json'), 'utf8'));
    assert.ok(boosts.boosts['docs/ProductSpec.md'] > 0);
});
test('forced positive feedback can be reviewed and promoted to shared learning', () => {
    const root = tempProject();
    initProject(root);
    const feedback = recordFeedback({ selectedPath: 'docs/ProductSpec.md', rating: 'good', force: true, query: 'export decisions' }, { root });
    assert.equal(feedback.ok, true);
    assert.ok(feedback.warnings.some((warning) => warning.includes('forced feedback')));
    const review = reviewSuggestions({ root });
    assert.equal(review.count, 1);
    assert.equal(review.suggestions[0].confidence, 0.25);
    const approved = approveSuggestions({ root });
    assert.equal(approved.ok, true);
    assert.equal(approved.approved, 1);
    const sharedAliases = JSON.parse(fs.readFileSync(path.join(root, '.qmd-adaptive-search', 'shared-aliases.json'), 'utf8'));
    const sharedBoosts = JSON.parse(fs.readFileSync(path.join(root, '.qmd-adaptive-search', 'shared-boosts.json'), 'utf8'));
    assert.ok(sharedBoosts.boosts['docs/ProductSpec.md'] > 0);
    assert.ok(sharedAliases.aliases.export.includes('productspec'));
    assert.equal(reviewSuggestions({ root }).count, 0);
});
test('privacy store excludes exact raw query and query hash', () => {
    const root = tempProject();
    const query = 'product decisions raw privacy sentinel';
    adaptiveSearch({ query, maxResults: 5 }, { root });
    recordFeedback({ selectedPath: 'docs/ProductSpec.md', rating: 'good' }, { root });
    const stored = readAllFiles(path.join(root, '.qmd-adaptive-search'));
    const queryHash = createHash('sha256').update(query).digest('hex');
    assert.equal(stored.includes(query), false);
    assert.equal(stored.includes(queryHash), false);
});
test('read-only search does not initialize or mutate project state', () => {
    const root = tempProject();
    const pathKey = Object.keys(process.env).find((key) => key.toLowerCase() === 'path') || 'PATH';
    const oldPath = process.env[pathKey];
    process.env[pathKey] = '';
    try {
        const result = adaptiveSearch({ query: 'product decisions', maxResults: 5 }, { root, readOnly: true });
        assert.equal(result.readOnly, true);
        assert.equal(result.results[0].path, 'docs/ProductSpec.md');
        assert.equal(fs.existsSync(path.join(root, '.qmd-adaptive-search')), false);
    }
    finally {
        if (oldPath === undefined)
            delete process.env[pathKey];
        else
            process.env[pathKey] = oldPath;
    }
});
test('read-only search leaves existing adaptive state byte-for-byte unchanged', () => {
    const root = tempProject();
    configureFakeQmd(root, {
        searchStdout: 'docs/ProductSpec.md:1 Product Spec'
    });
    writeLearnedAliases(root, { product: ['workout'] });
    writeLearnedBoosts(root, { 'docs/ProductSpec.md': 0.2 });
    const stateRoot = path.join(root, '.qmd-adaptive-search');
    const before = readAllFiles(stateRoot);
    const beforeMtimes = fileMtimes(stateRoot);
    const result = adaptiveSearch({ query: 'product decisions', maxResults: 5 }, { root, readOnly: true });
    assert.equal(result.readOnly, true);
    assert.equal(result.results[0].path, 'docs/ProductSpec.md');
    assert.equal(readAllFiles(stateRoot), before);
    assert.deepEqual(fileMtimes(stateRoot), beforeMtimes);
});
test('status reports core counts', () => {
    const root = tempProject();
    initProject(root);
    const status = adaptiveStatus({ root });
    assert.equal(status.aliases.shared, 0);
    assert.equal(status.boosts.learned, 0);
    assert.equal(status.manifest.enabled, true);
    assert.equal(typeof status.qmdNextOperation.command, 'string');
});
test('qmd setup plan shows target side effects and confirmation command', () => {
    const root = tempProject();
    const plan = qmdOperationPlan('setup', { name: 'docs', mask: '**/*.md' }, { root, qmd: { available: true, command: ['qmd'] } });
    assert.deepEqual(plan.command, ['qmd', 'collection', 'add', '.', '--name', 'docs', '--mask', '**/*.md']);
    assert.ok(plan.sideEffects.some((item) => item.includes('collection')));
    assert.equal(plan.dryRunCommand, 'qmd-adaptive-search qmd setup --dry-run');
    assert.equal(plan.confirmCommand, 'qmd-adaptive-search qmd setup --yes');
});
test('qmd update plan shows its command, re-index side effects, target, and estimate', () => {
    const root = tempProject();
    const plan = qmdOperationPlan('update', {}, { root, qmd: { available: true, command: ['qmd'] } });
    assert.deepEqual(plan.command, ['qmd', 'update']);
    assert.equal(plan.target, 'all qmd collections unless qmd config narrows the scope');
    assert.deepEqual(plan.sideEffects, [
        'qmd re-indexes changed files',
        'qmd local index metadata may be rewritten',
        'new or changed documents may become pending for embedding'
    ]);
    assert.equal(plan.estimatedTime, 'minutes on medium projects; longer on large document sets');
});
test('qmd embed plans distinguish regular and forced embedding', () => {
    const root = tempProject();
    const qmd = { available: true, command: ['qmd'] };
    const regularPlan = qmdOperationPlan('embed', {}, { root, qmd });
    const forcedPlan = qmdOperationPlan('embed', { force: true }, { root, qmd });
    assert.deepEqual(regularPlan.command, ['qmd', 'embed']);
    assert.equal(regularPlan.target, 'qmd chunks missing embeddings');
    assert.deepEqual(forcedPlan.command, ['qmd', 'embed', '-f']);
    assert.equal(forcedPlan.target, 'all qmd chunks (force re-embed)');
    assert.deepEqual(forcedPlan.sideEffects, [
        'qmd downloads or loads embedding model if needed',
        'qmd writes vector embeddings to its local index',
        'CPU/GPU and disk activity can be high during embedding'
    ]);
    assert.equal(regularPlan.estimatedTime, 'minutes to much longer, depending on corpus size and model');
    assert.equal(forcedPlan.estimatedTime, regularPlan.estimatedTime);
});
test('qmd plan warns with install instructions and falls back to the qmd command when unavailable', () => {
    const root = tempProject();
    const plan = qmdOperationPlan('embed', {}, { root, qmd: { available: false, command: ['missing-qmd'] } });
    assert.deepEqual(plan.command, ['qmd', 'embed']);
    assert.deepEqual(plan.warnings, [installInstructions()]);
});
test('qmd plan rejects unknown operations with the supported operation list', () => {
    const root = tempProject();
    assert.throws(() => qmdOperationPlan('purge', {}, { root, qmd: { available: true, command: ['qmd'] } }), { message: 'Unknown qmd operation: purge. Use one of: setup, update, embed' });
});
test('qmd operation dry run does not execute heavy command', () => {
    const root = tempProject();
    const result = runQmdOperation('embed', { dryRun: true }, { root, qmd: { available: true, command: ['definitely-must-not-run'] } });
    assert.equal(result.ok, true);
    assert.equal(result.dryRun, true);
    assert.deepEqual(result.plan.command, ['definitely-must-not-run', 'embed']);
});
test('confirmed qmd update records job state', () => {
    const root = tempProject();
    const fakeQmd = path.join(root, 'fake-qmd.cjs');
    fs.writeFileSync(fakeQmd, 'console.log(process.argv.slice(2).join(" "));\n', 'utf8');
    const result = runQmdOperation('update', { yes: true }, { root, qmd: { available: true, command: ['node', fakeQmd] } });
    assert.equal(result.ok, true);
    assert.match(result.stdout, /update/);
    const jobState = JSON.parse(fs.readFileSync(path.join(root, '.qmd-adaptive-search', 'local', 'job-state.json'), 'utf8'));
    assert.equal(jobState.currentJob, null);
    assert.equal(jobState.lastUpdateJob.operation, 'update');
});
test('failed qmd operation records failed job and recovery hint', () => {
    const root = tempProject();
    const fakeQmd = path.join(root, 'failing-qmd.cjs');
    fs.writeFileSync(fakeQmd, 'console.error("fatal embed failure"); process.exit(9);\n', 'utf8');
    const result = runQmdOperation('embed', { yes: true, timeoutMs: 1000 }, { root, qmd: { available: true, command: [process.execPath, fakeQmd] } });
    assert.equal(result.ok, false);
    assert.equal(result.status, 9);
    assert.match(result.humanMessage, /fatal embed failure/);
    const status = adaptiveStatus({ root });
    assert.equal(status.failedBackgroundJobs.length, 1);
    assert.equal(status.failedBackgroundJobs[0].type, 'qmd-embed');
    assert.match(status.failedBackgroundJobs[0].recoveryHint, /qmd embed failed/);
    assert.equal(status.lastEmbedJob.status, 'failed');
});
test('search records completed qmd job state', () => {
    const root = tempProject();
    configureMockQmd(root, `
const command = process.argv[2];
if (command === 'status') process.exit(0);
if (command === 'search') {
  console.log('docs/ProductSpec.md:1 Product Spec');
  process.exit(0);
}
process.exit(1);
`);
    const result = adaptiveSearch({ query: 'product decisions', maxResults: 5 }, { root });
    assert.equal(result.backgroundJobStatus.lastSearchStatus, 'completed');
    assert.equal(result.backgroundJobStatus.qmdFallbackUsed, false);
    assert.equal(Object.hasOwn(result, 'backgroundJobs'), false);
    const status = adaptiveStatus({ root });
    assert.equal(status.backgroundJobs.pending.length, 0);
    assert.equal(status.backgroundJobs.lastSearchJob.status, 'completed');
    assert.equal(status.lastSearchJob.result.resultCount, 1);
    assert.equal(status.lastSearchJob.id, status.backgroundJobs.lastSearchJob.id);
});
test('search records failed qmd job state with recovery hint', () => {
    const root = tempProject();
    configureMockQmd(root, `
const command = process.argv[2];
if (command === 'status') process.exit(0);
if (command === 'search') {
  console.error('index unavailable');
  process.exit(2);
}
process.exit(1);
`);
    const result = adaptiveSearch({ query: 'product decisions', maxResults: 5 }, { root });
    assert.equal(result.backgroundJobStatus.lastSearchStatus, 'failed');
    assert.equal(result.backgroundJobStatus.qmdFallbackUsed, true);
    assert.equal(result.backgroundJobStatus.failedCount, 1);
    assert.equal(Object.hasOwn(result, 'backgroundJobs'), false);
    const status = adaptiveStatus({ root });
    assert.equal(status.failedBackgroundJobs.length, 1);
    assert.equal(status.failedBackgroundJobs[0].status, 'failed');
    assert.match(status.failedBackgroundJobs[0].error, /index unavailable/);
    assert.ok(status.recoveryHints[0].hint.includes('qmd status'));
});
test('qmd URI paths resolve to local paths with underscores and spaces', () => {
    const root = tempProject();
    fs.mkdirSync(path.join(root, '4_Project', 'Roblox-Market-Research'), { recursive: true });
    fs.writeFileSync(path.join(root, '4_Project', 'Roblox-Market-Research', 'CONTEXT.md'), '# Roblox Market Research\n', 'utf8');
    fs.mkdirSync(path.join(root, '1_Fleeting'), { recursive: true });
    fs.writeFileSync(path.join(root, '1_Fleeting', 'Memo_0503.md'), '# Memo\n', 'utf8');
    const results = parseQmdSearchOutput([
        'qmd://obsidian-note/4-Project/Roblox-Market-Research/CONTEXT.md:3 #abc',
        'qmd://obsidian-note/1-Fleeting/Memo-0503.md:1 #def'
    ].join('\n'), root);
    assert.deepEqual(results.map((result) => result.path), [
        '4_Project/Roblox-Market-Research/CONTEXT.md',
        '1_Fleeting/Memo_0503.md'
    ]);
});
test('qmd output resolves Windows, macOS, and Linux style paths back to project files', () => {
    const root = tempProject();
    fs.mkdirSync(path.join(root, 'notes'), { recursive: true });
    fs.writeFileSync(path.join(root, 'docs', 'Windows Note.md'), '# Windows\n', 'utf8');
    fs.writeFileSync(path.join(root, 'docs', 'Mac Note.md'), '# Mac\n', 'utf8');
    fs.writeFileSync(path.join(root, 'notes', 'linux-guide.md'), '# Linux\n', 'utf8');
    const results = parseQmdSearchOutput([
        'qmd://obsidian-note/C:/Users/alice/Vault/docs/Windows Note.md:12 match',
        'qmd://obsidian-note/Users/alice/Vault/docs/Mac Note.md:4 match',
        'qmd://obsidian-note/home/alice/vault/notes/linux-guide.md:7 match'
    ].join('\n'), root);
    assert.deepEqual(results.map((result) => result.path), [
        'docs/Windows Note.md',
        'docs/Mac Note.md',
        'notes/linux-guide.md'
    ]);
});
test('detects qmd from configured command', () => {
    const root = tempProject();
    const command = writeFakeQmd(root);
    const detected = detectQmd({ qmdCommand: command }, root);
    assert.equal(detected.available, true);
    assert.deepEqual(detected.command, command);
});
test('detects qmd on macOS/Linux PATH', { skip: process.platform === 'win32' }, () => {
    const root = tempProject();
    const bin = path.join(root, 'bin');
    fs.mkdirSync(bin, { recursive: true });
    const script = path.join(bin, 'qmd');
    fs.writeFileSync(script, `#!/usr/bin/env node\nif (process.argv[2] === 'status') { console.log('ok'); process.exit(0); } process.exit(1);\n`, 'utf8');
    fs.chmodSync(script, 0o755);
    withPathPrefix(bin, () => {
        const detected = detectQmd({ qmdCommand: null }, root);
        assert.equal(detected.available, true);
        assert.deepEqual(detected.command, ['qmd']);
    });
});
test('detects qmd from Windows npm shim', { skip: process.platform !== 'win32' }, () => {
    const root = tempProject();
    const bin = path.join(root, 'bin');
    const qmdDir = path.join(root, 'node_modules', '@tobilu', 'qmd', 'dist', 'cli');
    fs.mkdirSync(bin, { recursive: true });
    fs.mkdirSync(qmdDir, { recursive: true });
    const qmdJs = path.join(qmdDir, 'qmd.js');
    fs.writeFileSync(qmdJs, `if (process.argv[2] === 'status') { console.log('ok'); process.exit(0); } process.exit(1);\n`, 'utf8');
    fs.writeFileSync(path.join(bin, 'qmd.cmd'), `@ECHO OFF\r\nnode "${qmdJs.replace(/\//g, '\\')}" %*\r\n`, 'utf8');
    withPathPrefix(bin, () => {
        const detected = detectQmd({ qmdCommand: null }, root);
        assert.equal(detected.available, true);
        assert.deepEqual(detected.command, ['node', qmdJs]);
    });
});
test('fallback handles Japanese query content in docs', () => {
    const root = tempProject();
    configureFakeQmd(root, { searchStatus: 1, searchStderr: 'skip real qmd for fallback test' });
    fs.writeFileSync(path.join(root, 'docs', '検索メモ.md'), '# 検索メモ\n日本語検索の仕様決定をここに保存する。\n', 'utf8');
    const result = adaptiveSearch({ query: '日本語 仕様 決定', maxResults: 5 }, { root });
    assert.equal(result.results[0].path, 'docs/検索メモ.md');
    assert.ok(result.results[0].highlights.some((highlight) => highlight.includes('日本語検索')));
});
test('fallback ranks docs scope above archive matches', () => {
    const root = tempProject();
    configureFakeQmd(root, { searchStatus: 1, searchStderr: 'skip real qmd for fallback test' });
    fs.mkdirSync(path.join(root, 'archive'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'archive', 'ProductSpec.md'), '# Old Product Spec\nData portability and export decisions.\n', 'utf8');
    fs.writeFileSync(path.join(root, 'src', 'ProductSpec.md'), '# Source Product Spec\nData portability and export decisions.\n', 'utf8');
    const result = adaptiveSearch({ query: 'product decisions', mode: 'project', scopeHint: 'docs', maxResults: 10 }, { root });
    const archived = result.results.find((item) => item.path === 'archive/ProductSpec.md');
    assert.equal(result.results[0].path, 'docs/ProductSpec.md');
    assert.ok(result.results[0].why.includes('scope boost: docs'));
    assert.ok(archived?.why.includes('archive penalty'));
    assert.ok(result.results[0].score > (archived?.score || 0));
});
test('qmd query fallback is used for project searches when qmd search has no parseable paths', () => {
    const root = tempProject();
    initProject(root);
    const configPath = path.join(root, '.qmd-adaptive-search', 'config.json');
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    config.qmdCommand = writeFakeQmd(root, {
        searchStdout: 'no file paths here',
        queryStdout: 'qmd://obsidian-note/docs/ProductSpec.md:1 semantic match'
    });
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
    const result = adaptiveSearch({ query: 'export decisions', mode: 'project', maxResults: 5 }, { root });
    assert.equal(result.results[0].path, 'docs/ProductSpec.md');
    assert.ok(result.results[0].source.includes('qmd'));
    assert.ok(result.results[0].why.includes('qmd query match'));
});
test('qmd search failure still returns fallback results with warning', () => {
    const root = tempProject();
    initProject(root);
    const configPath = path.join(root, '.qmd-adaptive-search', 'config.json');
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    config.qmdCommand = writeFakeQmd(root, { searchStatus: 1, searchStderr: 'boom' });
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
    const result = adaptiveSearch({ query: 'product decisions', maxResults: 5 }, { root });
    assert.equal(result.results[0].path, 'docs/ProductSpec.md');
    assert.ok(result.warnings.some((warning) => warning.includes('qmd search failed; fallback used')));
});
test('generic learned aliases do not dominate unrelated vague searches', () => {
    const root = tempProject();
    configureFakeQmd(root, { searchStatus: 1, searchStderr: 'skip qmd for polluted-state regression' });
    fs.mkdirSync(path.join(root, 'content'), { recursive: true });
    fs.writeFileSync(path.join(root, 'content', 'templates.md'), '# Templates\n', 'utf8');
    fs.writeFileSync(path.join(root, 'content', 'single-post.md'), '# Single Post\n', 'utf8');
    writeLearnedAliases(root, {
        content: ['templates', 'single', 'post'],
        post: ['templates', 'content'],
        templates: ['content', 'single']
    });
    writeLearnedBoosts(root, {
        'content/templates.md': 1.2,
        'content/single-post.md': 0.9
    });
    const result = adaptiveSearch({ query: 'product decisions', maxResults: 5 }, { root });
    const polluted = result.results.find((item) => item.path === 'content/templates.md');
    assert.equal(result.results[0].path, 'docs/ProductSpec.md');
    assert.ok(result.results[0].score > (polluted?.score || 0));
});
test('informative learned aliases still help durable project vocabulary', () => {
    const root = tempProject();
    configureFakeQmd(root, { searchStatus: 1, searchStderr: 'skip qmd for learned-state success case' });
    initProject(root);
    writeLearnedAliases(root, {
        portability: ['productspec', 'export']
    });
    writeLearnedBoosts(root, {
        'docs/ProductSpec.md': 0.12
    });
    const result = adaptiveSearch({ query: 'data portability', maxResults: 5 }, { root });
    assert.equal(result.results[0].path, 'docs/ProductSpec.md');
    assert.ok(result.results[0].why.some((line) => String(line).includes('matched alias: portability')));
    assert.ok(result.results[0].why.some((line) => String(line).includes('learned boost: docs/ProductSpec.md')));
});
test('adaptiveSearch clamps invalid and fractional maxResults instead of returning empty', () => {
    const root = tempProject();
    configureFakeQmd(root, { searchStatus: 1, searchStderr: 'skip qmd for maxResults normalization' });
    for (const maxResults of [-1, -5, 'abc', 1.9, Number.NaN]) {
        const result = adaptiveSearch({ query: 'product decisions', maxResults }, { root });
        assert.ok(result.results.length > 0, `expected non-empty results for maxResults=${String(maxResults)}`);
    }
    const fractional = adaptiveSearch({ query: 'product decisions', maxResults: 1.9 }, { root });
    assert.ok(fractional.results.length <= 1, 'expected fractional maxResults to be truncated before capping');
});
test('adaptiveSearch caps oversized maxResults at the hard maximum', () => {
    const root = tempProject();
    configureFakeQmd(root, { searchStatus: 1, searchStderr: 'skip qmd for maxResults hard cap' });
    for (let i = 0; i < 35; i++) {
        fs.writeFileSync(path.join(root, 'docs', `max-results-${i}.md`), 'max results normalization hard cap sentinel', 'utf8');
    }
    const result = adaptiveSearch({ query: 'max results normalization hard cap sentinel', maxResults: 31 }, { root });
    assert.ok(result.results.length > 0, 'expected matching results for an oversized maxResults value');
    assert.equal(result.results.length, 30, 'expected results to be capped at the hard maximum of 30');
});
// A lone surrogate is what a code-unit cut through an astral character leaves behind.
const loneSurrogate = /[\ud800-\udfff]/u;
function writeLeadFixture(root, lead) {
    fs.writeFileSync(path.join(root, 'docs', 'ProductSpec.md'), `---\nlead: ${lead}\n---\n# Product Spec\nData portability and export decisions.\n`, 'utf8');
}
test('fallback lead clamps on a code-point boundary instead of splitting a surrogate pair', () => {
    const root = tempProject();
    configureFakeQmd(root, { searchStatus: 1, searchStderr: 'skip real qmd for lead clamp test' });
    writeLeadFixture(root, `${'a'.repeat(299)}😀tail`);
    const result = adaptiveSearch({ query: 'product decisions', maxResults: 5 }, { root });
    const lead = result.results[0].lead;
    assert.equal(result.results[0].path, 'docs/ProductSpec.md');
    assert.equal(lead, 'a'.repeat(299));
    assert.ok(lead.length <= 300);
    assert.doesNotMatch(lead, loneSurrogate);
});
test('fallback lead keeps the 300-character ASCII budget and short leads untouched', () => {
    const root = tempProject();
    configureFakeQmd(root, { searchStatus: 1, searchStderr: 'skip real qmd for lead budget test' });
    writeLeadFixture(root, 'x'.repeat(900));
    const long = adaptiveSearch({ query: 'product decisions', maxResults: 5 }, { root }).results[0].lead;
    assert.equal(long, 'x'.repeat(300));
    assert.equal(long.length, 300);
    writeLeadFixture(root, '製品メモ 😀');
    const short = adaptiveSearch({ query: 'product decisions', maxResults: 5 }, { root }).results[0].lead;
    assert.equal(short, '製品メモ 😀');
    assert.doesNotMatch(short, loneSurrogate);
});
test('fallback highlight clamps on a code-point boundary instead of splitting a surrogate pair', () => {
    const root = tempProject();
    configureFakeQmd(root, { searchStatus: 1, searchStderr: 'skip real qmd for highlight clamp test' });
    const line = `export decisions ${'b'.repeat(222)}😀tail`;
    fs.writeFileSync(path.join(root, 'docs', 'ProductSpec.md'), `# Product Spec\n${line}\n`, 'utf8');
    const result = adaptiveSearch({ query: 'export decisions', maxResults: 5 }, { root });
    const target = result.results.find((item) => item.path === 'docs/ProductSpec.md');
    const highlight = target.highlights[0];
    assert.equal(highlight, `export decisions ${'b'.repeat(222)}`);
    assert.equal(highlight.length, 239);
    assert.ok(highlight.length <= 240);
    assert.doesNotMatch(highlight, loneSurrogate);
});
test('fallback highlight keeps the 240-character ASCII budget', () => {
    const root = tempProject();
    configureFakeQmd(root, { searchStatus: 1, searchStderr: 'skip real qmd for highlight budget test' });
    fs.writeFileSync(path.join(root, 'docs', 'ProductSpec.md'), `# Product Spec\nsentinel${'y'.repeat(900)}\n`, 'utf8');
    const result = adaptiveSearch({ query: 'sentinel', maxResults: 5 }, { root });
    const target = result.results.find((item) => item.path === 'docs/ProductSpec.md');
    const highlight = target.highlights[0];
    assert.equal(highlight, `sentinel${'y'.repeat(232)}`);
    assert.equal(highlight.length, 240);
});
test('fallback qmd failure warning clamps on a code-point boundary', () => {
    const root = tempProject();
    configureFakeQmd(root, {
        searchStatus: 1,
        searchStderr: `${'a'.repeat(239)}😀tail`
    });
    const result = adaptiveSearch({ query: 'product decisions', maxResults: 5 }, { root });
    const warning = result.warnings.find((entry) => entry.includes('qmd search failed; fallback used:'));
    assert.equal(warning, `qmd search failed; fallback used: ${'a'.repeat(239)}`);
    assert.doesNotMatch(warning, loneSurrogate);
});
test('maxLeadChars overrides keep their budget and cut on a code-point boundary', () => {
    const root = tempProject();
    configureFakeQmd(root, { searchStatus: 1, searchStderr: 'skip real qmd for lead override test' });
    writeLeadFixture(root, `${'a'.repeat(118)}😀${'b'.repeat(50)}`);
    configureSearchOptions(root, { maxLeadChars: 120 });
    const onBoundary = adaptiveSearch({ query: 'product decisions', maxResults: 5 }, { root }).results[0].lead;
    assert.equal(onBoundary, `${'a'.repeat(118)}😀`);
    assert.equal(onBoundary.length, 120);
    assert.doesNotMatch(onBoundary, loneSurrogate);
    configureSearchOptions(root, { maxLeadChars: 119 });
    const splitsPair = adaptiveSearch({ query: 'product decisions', maxResults: 5 }, { root }).results[0].lead;
    assert.equal(splitsPair, 'a'.repeat(118));
    assert.equal(splitsPair.length, 118);
    assert.doesNotMatch(splitsPair, loneSurrogate);
});
test('maxHighlightChars overrides keep their budget and cut on a code-point boundary', () => {
    const root = tempProject();
    configureFakeQmd(root, { searchStatus: 1, searchStderr: 'skip real qmd for highlight override test' });
    fs.writeFileSync(path.join(root, 'docs', 'ProductSpec.md'), `# Product Spec\n${'a'.repeat(10)}😀${'b'.repeat(30)} sentinel\n`, 'utf8');
    configureSearchOptions(root, { maxHighlightChars: 12 });
    const onBoundary = adaptiveSearch({ query: 'sentinel', maxResults: 5 }, { root })
        .results.find((item) => item.path === 'docs/ProductSpec.md').highlights[0];
    assert.equal(onBoundary, `${'a'.repeat(10)}😀`);
    assert.equal(onBoundary.length, 12);
    assert.doesNotMatch(onBoundary, loneSurrogate);
    configureSearchOptions(root, { maxHighlightChars: 11 });
    const splitsPair = adaptiveSearch({ query: 'sentinel', maxResults: 5 }, { root })
        .results.find((item) => item.path === 'docs/ProductSpec.md').highlights[0];
    assert.equal(splitsPair, 'a'.repeat(10));
    assert.equal(splitsPair.length, 10);
    assert.doesNotMatch(splitsPair, loneSurrogate);
});
// The lead and highlight reads share the CONTENT_SAMPLE_CHARS window that content
// scoring uses, so a fixture past that window is what pins the bound.
const largeNoteFiller = 'Generic filler line without the searched keywords.\n';
function writeLargeNote(root, body) {
    assert.ok(body.length > CONTENT_SAMPLE_CHARS, `large-note fixture must exceed the ${CONTENT_SAMPLE_CHARS}-character window`);
    fs.writeFileSync(path.join(root, 'docs', 'LargeNote.md'), body, 'utf8');
}
function largeNoteResult(root, query) {
    const result = adaptiveSearch({ query, maxResults: 5 }, { root });
    const target = result.results.find((item) => item.path === 'docs/LargeNote.md');
    assert.ok(target, 'expected the large note to rank on its in-window match');
    return target;
}
test('fallback lead still reports the front-matter lead of a file larger than the window', () => {
    const root = tempProject();
    configureFakeQmd(root, { searchStatus: 1, searchStderr: 'skip real qmd for large-file lead test' });
    writeLargeNote(root, `---\nlead: Large note product decisions.\n---\n# Large Note\nData portability and export decisions.\n${largeNoteFiller.repeat(600)}lead: tail lead below the window\n`);
    const target = largeNoteResult(root, 'product decisions');
    assert.equal(target.lead, 'Large note product decisions.');
});
test('fallback lead ignores a lead line below the bounded window', () => {
    const root = tempProject();
    configureFakeQmd(root, { searchStatus: 1, searchStderr: 'skip real qmd for bounded lead test' });
    writeLargeNote(root, `# Large Note\nData portability and export decisions.\n${largeNoteFiller.repeat(600)}lead: tail lead below the window\n`);
    const target = largeNoteResult(root, 'product decisions');
    assert.equal(target.lead, 'Data portability and export decisions.');
});
test('fallback highlights scan the bounded window and skip matches below it', () => {
    const root = tempProject();
    configureFakeQmd(root, { searchStatus: 1, searchStderr: 'skip real qmd for bounded highlight test' });
    // Raise the per-result cap so a missing tail line is the window's doing, not maxPer's.
    configureSearchOptions(root, { maxHighlightsPerResult: 5 });
    writeLargeNote(root, `# Large Note\nsentinel line near the top of a large note.\n${largeNoteFiller.repeat(600)}sentinel line below the bounded window.\n`);
    const target = largeNoteResult(root, 'sentinel');
    assert.deepEqual(target.highlights, ['sentinel line near the top of a large note.']);
});
//# sourceMappingURL=search.test.js.map