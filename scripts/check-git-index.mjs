import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const allowed = new Set([
  '.gitattributes', '.gitignore', '.githooks/pre-commit', 'AGENTS.md', 'LICENSE', 'README.md', 'package.json',
  'examples/.env.example', 'examples/companies.example.json', 'examples/config.example.json', 'examples/criteria.example.json',
  'scripts/check-git-index.mjs', 'src/scanner.mjs', 'tests/scanner.test.mjs', 'tests/privacy.test.mjs',
  'src/adapters/ashby.mjs', 'src/adapters/atom.mjs', 'src/adapters/comeet.mjs', 'src/adapters/dayforce.mjs', 'src/adapters/dvinci.mjs',
  'src/adapters/eightfold.mjs', 'src/adapters/greenhouse.mjs', 'src/adapters/html-board.mjs', 'src/adapters/html-toggles.mjs', 'src/adapters/html.mjs',
  'src/adapters/lever.mjs', 'src/adapters/oracle-recruiting.mjs',
  'src/adapters/personio.mjs', 'src/adapters/phenom.mjs', 'src/adapters/recruitee.mjs', 'src/adapters/rexx.mjs', 'src/adapters/shared.mjs',
  'src/adapters/smartrecruiters.mjs', 'src/adapters/successfactors.mjs', 'src/adapters/taleo.mjs', 'src/adapters/workable.mjs', 'src/adapters/workday.mjs', 'src/adapters/xml.mjs'
]);

const companyExamples = [
  ...['ashby', 'greenhouse', 'lever', 'personio', 'smartrecruiters'].map((ats, index) =>
    [ats, { slug: `fictional-board-${index + 1}` }]),
  ['atom', { endpoint: 'https://fictional-6.example/jobs.atom', boardName: 'Fictional Example 6' }],
  ['comeet', { providerPortal: 'https://www.comeet.com/jobs/fictional-example/11.222', boardName: 'Fictional Example 7' }],
  ['dayforce', { providerPortal: 'https://jobs.dayforcehcm.com/en-US/fictional-tenant/fictional-board' }],
  ['dvinci', {
    endpoint: 'https://fictional-9.example/jobs.json?locale=en',
    providerPortal: 'https://jobs.fictional-9.example/'
  }],
  ['eightfold', { providerPortal: 'https://fictional-tenant.eightfold.ai/careers?domain=fictional-10.example' }],
  ['html-board', {
    htmlBoard: {
      section: { tag: 'section', attribute: 'id', value: 'open-roles' },
      item: { tag: 'a', urlAttribute: 'href' },
      linkPrefix: '/jobs/',
      singleCount: { tag: 'span', attribute: 'class', value: 'job-count' }
    }
  }],
  ['html-toggles', { togglesSection: 'open-roles' }],
  ['oracle-recruiting', { providerPortal: 'https://fictional-tenant.oraclecloud.com/hcmUI/CandidateExperience/en/sites/EXAMPLE' }],
  ['phenom', { providerPortal: 'https://fictional-14.example/global/en/search-results', slug: 'EXAMPLE14' }],
  ['recruitee', { slug: 'fictional-board-15', boardName: 'Fictional Example 15' }],
  ['rexx', { endpoint: 'https://fictional-16.example/jobs.atom', boardName: 'Fictional Example 16' }],
  ['successfactors', { providerPortal: 'https://fictional-17.example/search/?locale=de_DE' }],
  ['taleo', { providerPortal: 'https://fictional-tenant.taleo.net/careersection/example/jobsearch.ftl', slug: '12345' }],
  ['workable', { slug: 'fictional-board-19', boardName: 'Fictional Example 19' }],
  ['workday', { providerPortal: 'https://fictional-tenant.wd1.myworkdayjobs.com/en-US/Example' }]
];
const envExample = 'examples/.env.example';
const expected = new Map([
  ['examples/config.example.json', { outputDir: './output', concurrency: 3, timeoutMs: 30000, retries: 2 }],
  ['examples/criteria.example.json', { keywords: [], locations: [], workplaceTypes: [] }],
  ['examples/companies.example.json', companyExamples.map(([ats, options], index) => {
    const number = index + 1;
    const domain = `fictional-${number}.example`;
    return {
      id: `fictional-${number}`, name: `Fictional Example ${number}`, domain,
      careerPageUrl: `https://${domain}/careers`, ats, ...options, enabled: false
    };
  })]
]);

const indicators = [
  ['credential pattern', /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|(?:AKIA|ASIA)[A-Z0-9]{16}|sk-(?:proj-)?[A-Za-z0-9_-]{20,}|xox[baprs]-[A-Za-z0-9-]{15,}|AIza[A-Za-z0-9_-]{35}|glpat-[A-Za-z0-9_-]{15,})\b|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:api[_-]?key|client[_-]?secret|access[_-]?token|password)\s*["']?\s*[:=]\s*["'][^"'\n]{12,}["']/i],
  ['personal filesystem path', /(?:[a-z]:[\\/]+(?:users|googledrive|documents|desktop)[\\/]|\/(?:home|Users|mnt\/[a-z]\/Users)\/[^\s/"']+)/i],
  ['generated scanner payload', /"scanId"\s*:\s*"[^"]+"[\s\S]*"(?:completedAt|jobsFound|firstObservedAt|lastObservedAt)"\s*:/]
];

const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const useful = value => typeof value === 'string' && value.trim().length > 2;
const strings = value => typeof value === 'string' ? [value] :
  value && typeof value === 'object' ? Object.values(value).flatMap(strings) : [];

export function comparisonPatterns({ config, companies, criteria }) {
  const values = companies.flatMap(company => [
    company.domain, company.careerPageUrl, company.endpoint, company.providerPortal
  ]);
  const privateValues = [...new Set(values.filter(useful))].map(value =>
    new RegExp(`(?:^|[^\\w-])${escapeRegex(value)}(?![\\w-]|\\.[a-z0-9])`, 'i'));
  for (const slug of new Set(companies.map(company => company.slug).filter(useful))) {
    privateValues.push(new RegExp(`(?:["']${escapeRegex(slug)}["']|/(?:job-board/|boards/|postings/)?${escapeRegex(slug)}(?=[/?#"'\\s]|$))`, 'i'));
  }
  const personal = strings(criteria).filter(useful).map(value => new RegExp(
    /\s/.test(value) ? `\\b${escapeRegex(value)}\\b` : `["']${escapeRegex(value)}["']`, 'i'));
  const storage = config.outputDir;
  if (/^(?:[a-z]:[\\/]|[\\/])/i.test(storage)) {
    for (const spelling of new Set([storage, storage.replace(/\\/g,'/'), JSON.stringify(storage).slice(1,-1)])) {
      personal.push(new RegExp(escapeRegex(spelling), 'i'));
    }
  }
  return { privateValues, personal };
}

export function inspectIndex(index, readBlob, comparison = { privateValues: [], personal: [] }) {
  const violations = [];
  const files = new Set();
  for (const entry of index.split('\0').filter(Boolean)) {
    const tab = entry.indexOf('\t');
    const [mode, objectId, stage] = entry.slice(0, tab).split(' ');
    const path = entry.slice(tab + 1);
    if (!allowed.has(path) || !['100644', '100755'].includes(mode) || stage !== '0' ||
        !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(objectId ?? '') || files.has(path)) {
      violations.push('Git index: disallowed path, file type or unresolved stage');
      continue;
    }
    files.add(path);
    let blob;
    try {
      blob = readBlob(objectId);
    } catch {
      violations.push(`${path}: staged blob could not be inspected`);
      continue;
    }
    if (blob.includes('\0') || blob.includes('\uFFFD')) violations.push(`${path}: unexpected binary content`);
    for (const [category, pattern] of indicators) {
      if (pattern.test(blob)) violations.push(`${path}: ${category}`);
    }
    if (comparison.privateValues.some(pattern => pattern.test(blob))) violations.push(`${path}: private company domain or ATS mapping`);
    if (comparison.personal.some(pattern => pattern.test(blob))) violations.push(`${path}: private path or search criterion`);
    if (path === envExample && blob.trim() !== 'CAREER_SCANNER_CONFIG_DIR=') {
      violations.push(`${path}: environment example must use empty placeholders`);
    }
    if (expected.has(path)) {
      try {
        if (!isDeepStrictEqual(JSON.parse(blob), expected.get(path))) throw new Error();
      } catch {
        violations.push(`${path}: example differs from its public sample values`);
      }
    }
  }
  for (const path of [...expected.keys(), envExample]) {
    if (!files.has(path)) violations.push(`${path}: expected staged example is missing`);
  }
  return violations;
}

function readPrivate(root, required) {
  function read(name) {
    try {
      return JSON.parse(readFileSync(join(root, 'private', name), 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return undefined;
      throw new Error('Private comparison file could not be read or parsed');
    }
  }
  const config = read('config.json');
  const companies = read('companies.json');
  const criteria = read('criteria.json');
  if (!required && config === undefined && companies === undefined && criteria === undefined) return undefined;
  if (!useful(config?.outputDir) || !Array.isArray(companies) || !companies.length ||
      companies.some(company => !company || !useful(company.domain))) {
    throw new Error('Personal privacy mode requires valid private settings and company domains');
  }
  return comparisonPatterns({ config, companies, criteria });
}

function main() {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const root = git('rev-parse', '--show-toplevel').trim();
  const mode = spawnSync('git', ['config', '--local', '--get', 'career-scanner.privacyMode'], { encoding: 'utf8' });
  if (mode.error || ![0, 1].includes(mode.status) || (mode.status === 0 && mode.stdout.trim() !== 'personal')) {
    throw new Error('Unable to verify repository privacy mode');
  }
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 1 || args[0] !== '--generic')) throw new Error('Unknown privacy check option');
  const comparison = readPrivate(root, mode.status === 0);
  if (args[0] === '--generic' && comparison) throw new Error('Generic mode is unavailable with personal configuration');
  const index = git('ls-files', '--stage', '-z');
  const violations = inspectIndex(index, id => git('cat-file', 'blob', id), comparison);
  if (violations.length) {
    console.error(violations.join('\n'));
    process.exitCode = 1;
  } else {
    console.log(`Git index privacy check passed (${comparison ? 'personal' : 'generic'} mode).`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(error.status !== undefined ? 'Unable to inspect Git index' : error.message);
    process.exitCode = 1;
  }
}
