import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { helpText, COMMAND_FLAGS } from '../src/cli.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

test('README install-from-source uses the GitHub repository URL', () => {
  const readme = fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));

  assert.doesNotMatch(readme, /<repo-url>/, 'README must not keep placeholder clone URLs');
  assert.match(
    readme,
    new RegExp(pkg.repository.url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
    'README clone instructions should match package.json repository.url',
  );
  const sourceInstall = readme.match(/git clone[\s\S]*?npm link/);
  assert.ok(sourceInstall, 'README should include source installation instructions');
  assert.match(sourceInstall[0], /npm ci/, 'Source installation should install locked dependencies before testing');
});

test('README Development section documents local CI validation commands', () => {
  const readme = fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8');

  const developmentSection = readme.match(/## Development[\s\S]*?(?=\n## |$)/);
  assert.ok(developmentSection, 'README should include a Development section');
  assert.match(
    developmentSection![0],
    /npm run check/,
    'Development should document npm run check as the local validation gate',
  );
  assert.match(
    developmentSection![0],
    /npm run ci/,
    'Development should document npm run ci as the closest CI equivalent',
  );
});

test('README versioning policy matches the current package major line', () => {
  const readme = fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  const [major] = pkg.version.split('.').map(Number);

  assert.ok(Number.isInteger(major) && major >= 1, 'package major must be a valid stable major');
  assert.match(
    readme,
    new RegExp(`Release line: .*${major}\\.x`),
    'README release line must match package major',
  );
  assert.match(
    readme,
    new RegExp(`status-${major}\\.x`),
    'README status badge must match package major',
  );
  assert.doesNotMatch(
    readme,
    /Initial version: `0\.1\.0`/,
    'README must not describe the project as pre-1.0 MVP',
  );
  assert.doesNotMatch(
    readme,
    /status-MVP%200\.x/,
    'README status badge must not claim MVP 0.x after 1.x release',
  );

  const versioningSection = readme.match(/## Versioning policy[\s\S]*?(?=\n## |$)/);
  assert.ok(versioningSection, 'README should include a Versioning policy section');
  assert.match(
    versioningSection![0],
    /1\.0\.0 = stable schemas/,
    'Versioning policy should document the 1.0.0 stable baseline',
  );
  assert.match(
    versioningSection![0],
    /2\.0\.0 = breaking config\/schema\/API changes/,
    'Versioning policy should document the next major bump line',
  );
});

test('README Library API uses ESM import for type module package', () => {
  const readme = fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));

  assert.equal(pkg.type, 'module', 'package.json must declare type module');
  const librarySection = readme.match(/## Library API[\s\S]*?(?=\n## |$)/);
  assert.ok(librarySection, 'README should include a Library API section');
  assert.doesNotMatch(
    librarySection![0],
    /require\(['"]pi-qmd-adaptive-search['"]\)/,
    'Library API must not use CommonJS require for an ESM package',
  );
  assert.match(
    librarySection![0],
    /from ['"]pi-qmd-adaptive-search['"]/,
    'Library API should document ESM import syntax',
  );
});

test('README CLI section documents install-instructions referenced in troubleshooting', () => {
  const readme = fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8');

  const troubleshootingSection = readme.match(
    /### `qmd was not found`[\s\S]*?(?=\n### |\n## |$)/,
  );
  assert.ok(troubleshootingSection, 'README should include the troubleshooting section');
  assert.match(
    troubleshootingSection[0],
    /qmd-adaptive-search install-instructions/,
    'troubleshooting should reference install-instructions',
  );

  const cliSection = readme.match(/## CLI[\s\S]*?## Examples/);
  assert.ok(cliSection, 'README should include a CLI section');
  assert.match(
    cliSection![0],
    /qmd-adaptive-search install-instructions/,
    'README CLI section should list install-instructions',
  );
});

test('README CLI section documents every flag qmd and maintain accept', () => {
  const readme = fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8');
  // Anchor on a line-start `## CLI` so `### CLI installation` cannot start the match.
  const cliSection = readme.match(/^## CLI\n[\s\S]*?(?=^## )/m);
  assert.ok(cliSection, 'README should include a CLI section');
  const section = cliSection![0];
  const readmeLines = section.split('\n').map((line) => line.trim());
  const helpLines = helpText().split('\n').map((line) => line.trim());

  for (const command of ['qmd', 'maintain'] as const) {
    const readmeLine = readmeLines.find((line) => line.startsWith(`qmd-adaptive-search ${command} `));
    assert.ok(readmeLine, `README CLI block should include a usage line for ${command}`);
    for (const flag of COMMAND_FLAGS[command]) {
      assert.match(
        readmeLine!,
        new RegExp(`--${flag}\\b`),
        `README CLI block should document --${flag} for ${command}`,
      );
    }
    assert.equal(
      readmeLine,
      helpLines.find((line) => line.startsWith(`qmd-adaptive-search ${command} `)),
      `README CLI block and --help should show the same ${command} usage line`,
    );
  }

  const planParagraph = section.split(/\n{2,}/).find((paragraph) => paragraph.includes('`--plan`'));
  assert.ok(planParagraph, 'README CLI section should explain --plan');
  assert.match(planParagraph!, /preview/, '--plan should be described as a preview');
  assert.match(
    planParagraph!,
    /without asking for confirmation/,
    '--plan should be described as confirming nothing',
  );
  assert.match(
    planParagraph!,
    /no learned state is modified/,
    '--plan should say it modifies no learned state',
  );
  assert.match(
    planParagraph!,
    /creates `\.qmd-adaptive-search\/config\.json`/,
    '--plan should say it still creates the project scaffold on an uninitialized directory',
  );
  assert.match(planParagraph!, /--yes/, '--plan should be distinguished from --yes');
});
