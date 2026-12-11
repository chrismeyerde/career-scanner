import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { comparisonPatterns, inspectIndex } from '../scripts/check-git-index.mjs';
import { validate } from '../src/scanner.mjs';

const examples = ['companies', 'config', 'criteria'].map(name => `examples/${name}.example.json`);
const companyExamples = () => JSON.parse(readFileSync(new URL('../' + examples[0], import.meta.url), 'utf8'));
function inspect(entries, comparison) {
  const content = new Map([
    ...[...examples, 'examples/.env.example'].map(path => [path, readFileSync(new URL('../' + path, import.meta.url), 'utf8')]),
    ...entries
  ]);
  const blobs = new Map();
  const index = [...content].map(([path, text], i) => {
    const id = i.toString(16).padStart(40, '0');
    blobs.set(id, text);
    return `100644 ${id} 0\t${path}\0`;
  }).join('');
  return inspectIndex(index, id => blobs.get(id), comparison);
}

test('privacy check accepts public examples and source', () => {
  assert.deepEqual(inspect([['README.md', 'Uses local public example settings.']]), []);
});

test('company examples are disabled and can be validated with their adapter settings enabled', () => {
  const companies = companyExamples();
  assert.ok(companies.every(company => company.enabled === false));
  assert.equal(new Set(companies.map(company => company.ats)).size, companies.length);
  validate({ outputDir: './output' }, companies.map(company => ({ ...company, enabled: true })));
});

test('privacy check blocks private files and modifications to examples', () => {
  for (const path of ['private/settings.txt', 'companies.json', 'jobs.json', 'raw/board.html', '.env']) {
    assert.match(inspect([[path, 'synthetic data']]).join(), /disallowed path/);
  }
  assert.match(inspect([[examples[2], '{"keywords":["sample phrase"]}']]).join(), /example differs/);
  const companies = companyExamples();
  companies.find(company => company.ats === 'eightfold').enabled = true;
  assert.match(inspect([[examples[0], JSON.stringify(companies)]]).join(), /example differs/);
});

test('privacy check blocks synthetic sensitive content in allowed file paths', () => {
  const prefix = 'gh' + 'p_';
  const syntheticCredential = prefix + 'A'.repeat(30);
  const localPath = ['C:', 'Users', 'fixture-name', 'file.json'].join('\\');
  const privateDomain = 'reserved-fixture' + '.invalid';
  const privateSlug = ['sample', 'private', 'board'].join('-');
  const privateCriterion = ['sample', 'personal', 'criterion'].join(' ');
  const privatePortal = new URL('/jobs/' + privateSlug + '/11.222', 'https://other.invalid').href;
  const comparison = comparisonPatterns({
    config: { outputDir: localPath },
    companies: [{ domain: privateDomain, slug: privateSlug, providerPortal: privatePortal }],
    criteria: { keywords: [privateCriterion] }
  });
  const cases = [
    [syntheticCredential, /credential pattern/],
    [localPath, /personal filesystem path/],
    [`https://careers.${privateDomain}/jobs`, /private company domain or ATS mapping/],
    [`https://fictional.example/job-board/${privateSlug}?details=true`, /ATS mapping/],
    [privatePortal, /ATS mapping/],
    [JSON.stringify(privateCriterion), /private path or search criterion/],
    [JSON.stringify({ scanId:'synthetic-scan', completedAt:'2000-01-01' }), /generated scanner payload/]
  ];
  for (const [text, pattern] of cases) assert.match(inspect([['README.md', text]], comparison).join(), pattern);
});

test('privacy check fails closed if staged content cannot be read', () => {
  const id = '0'.repeat(40);
  const index = `100644 ${id} 0\tREADME.md\0`;
  assert.match(inspectIndex(index, () => { throw new Error('Missing object'); }).join(), /could not be inspected/);
});
