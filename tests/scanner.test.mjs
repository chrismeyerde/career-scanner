import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createRequest, hash, normalize, run, validate } from '../src/scanner.mjs';

const board = ats => ({ id: 'fictional', ats, slug: 'fictional', name: 'Fictional Example' });
const posting = { id: '1', title: 'Engineer', descriptionHtml: '<p>Build examples.</p>' };
const json = (body, status = 200) => Response.json(body, { status });
const silent = () => {};

async function setup(t, company) {
  const directory = await mkdtemp(join(tmpdir(), 'career-scanner-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, 'config.json'), JSON.stringify({ outputDir: 'output', retries: 0 }));
  await writeFile(join(directory, 'companies.json'), JSON.stringify([company]));
  const read = async file => JSON.parse(await readFile(join(directory, 'output', file + '.json'), 'utf8'));
  return { scan: fetcher => run({ directory, fetcher, log: silent }), read, directory };
}

test('normalization preserves unknowns and hashes independent of object key order', () => {
  const company = board('ashby');
  const input = { originalId: 1, title: 'Engineer', descriptionHtml: '<p>One &amp; two.</p>' };
  const job = normalize(company, input);
  assert.equal(job.id, normalize(company, { ...input, originalId: '1', title: 'New title' }).id);
  assert.notEqual(job.id, normalize({ ...company, id: 'another' }, input).id);
  assert.equal(job.descriptionText, 'One & two.');
  assert.equal(job.workplaceType, 'unknown');
  assert.equal(job.remoteIndicator, null);
  assert.equal(job.publishedAt, null);
  assert.deepEqual(job.compensation, []);
  assert.equal(hash({ b: 2, a: { x: 1, y: 0 } }), hash({ a: { y: 0, x: 1 }, b: 2 }));
});

test('Ashby lifecycle and consistent output metadata', async t => {
  const { scan, read } = await setup(t, board('ashby'));
  const jobs = list => () => json({ jobs: list });
  const remote = { ...posting, isRemote: false, compensation: { summaryComponents: [
    { compensationType: 'Salary', currencyCode: 'EUR', minValue: 40000, interval: 'year' },
    { compensationType: 'Bonus', maxValue: 5000 }, { compensationType: 'EquityPercentage' }
  ] } };
  const first = await scan(jobs([remote]));
  assert.equal(first.new, 1);
  const dataset = await read('jobs');
  const [job] = dataset.jobs;
  assert.equal(job.workplaceType, 'unknown');
  assert.equal(job.remoteIndicator, false);
  assert.deepEqual(job.compensation.map(item => item.type), ['baseSalary', 'bonus', 'equity']);
  assert.equal(job.compensation[0].max, null);
  assert.equal(job.compensation[1].max, 5000);
  for (const file of [dataset, await read('changes'), await read('scan-report')]) {
    for (const key of ['scanId', 'schemaVersion', 'startedAt', 'completedAt']) assert.equal(file[key], first[key]);
  }
  assert.equal((await scan(jobs([remote]))).unchanged, 1);
  assert.equal((await read('jobs')).jobs[0].lastChangedAt, job.lastChangedAt);
  assert.equal((await scan(jobs([{ ...remote, title: 'Senior Engineer' }]))).changed, 1);
  const changed = (await read('jobs')).jobs[0];
  const failed = await scan(() => json({ error: 'unavailable' }, 503));
  assert.equal(failed.failed, 1);
  assert.deepEqual((await read('jobs')).jobs[0], changed);
  assert.equal((await scan(jobs([remote, { id: '2' }]))).partial, 1);
  assert.deepEqual((await read('jobs')).jobs[0], changed);
  const empty = await scan(jobs([]));
  assert.equal(empty.success, 1);
  assert.equal(empty.jobsFound, 0);
  assert.equal(empty.removed, 1);
  assert.equal((await read('changes')).removed[0].status, 'removed');
  assert.equal((await scan(jobs([remote]))).reactivated, 1);
  assert.equal((await read('jobs')).jobs[0].firstObservedAt, job.firstObservedAt);
});

test('Greenhouse decodes content and checks advertised total', async t => {
  const { scan, read } = await setup(t, board('greenhouse'));
  const response = total => () => json({ meta: { total }, jobs: [{
    id: 1, title: 'Engineer', content: '&lt;p&gt;One &amp;amp; two.&lt;/p&gt;',
    pay_input_ranges: [{ min_cents: 4000000, currency_type: 'EUR' }]
  }] });
  assert.equal((await scan(response(1))).success, 1);
  const [job] = (await read('jobs')).jobs;
  assert.equal(job.descriptionText, 'One & two.');
  assert.equal(job.compensation[0].min, 40000);
  assert.equal((await scan(response(2))).failed, 1);
  assert.deepEqual((await read('jobs')).jobs, [job]);
});

test('Lever paginates exact page boundaries and preserves description sections', async t => {
  const { scan, read } = await setup(t, { ...board('lever'), region: 'eu' });
  const urls = [];
  const page = Array.from({ length: 100 }, (_, id) => ({
    id: String(id), text: 'Engineer', description: '<p>Overview</p>',
    lists: [{ text: 'Tasks', content: '<li>Build examples</li>' }],
    categories: { allLocations: ['B', 'A'] }, workplaceType: 'hybrid'
  }));
  const result = await scan(input => {
    const url = new URL(input);
    urls.push(url);
    return json(url.searchParams.get('skip') === '0' ? page : []);
  });
  assert.equal(result.jobsFound, 100);
  assert.deepEqual(urls.map(url => [url.hostname, url.searchParams.get('skip')]),
    [['api.eu.lever.co', '0'], ['api.eu.lever.co', '100']]);
  const [job] = (await read('jobs')).jobs;
  assert.match(job.descriptionText, /Overview\s+Tasks\s+Build examples/);
  assert.deepEqual(job.additionalLocations, ['A', 'B']);
  assert.equal(job.workplaceType, 'hybrid');
  const partial = await scan(input => json(page));
  assert.equal(partial.partial, 1);
  assert.equal(partial.removed, 0);
});

test('Personio XML handles CDATA, empty feeds and truncated responses', async t => {
  const { scan, read } = await setup(t, board('personio'));
  const position = '<position><id>12</id><name>Research &amp; Development</name><jobDescriptions>' +
    '<jobDescription><name>Tasks</name><value><![CDATA[<p>Build examples.</p>]]></value></jobDescription>' +
    '</jobDescriptions></position>';
  const fetchXml = xml => () => new Response(xml);
  assert.equal((await scan(fetchXml('<?xml version="1.0"?><workzag-jobs>' + position + '</workzag-jobs>'))).new, 1);
  const [job] = (await read('jobs')).jobs;
  assert.equal(job.title, 'Research & Development');
  assert.match(job.descriptionText, /Build examples/);
  assert.equal((await scan(fetchXml('<workzag-jobs>' + position))).failed, 1);
  assert.equal((await scan(fetchXml('<workzag-jobs/>'))).removed, 1);
});

test('SmartRecruiters follows pages and requires the complete detail snapshot', async t => {
  const { scan, read } = await setup(t, board('smartrecruiters'));
  const fetchPage = fail => input => {
    const url = new URL(input);
    const offset = Number(url.searchParams.get('offset'));
    if (url.pathname.endsWith('/postings')) {
      return json({ offset, totalFound: 2, content: [{ id: String(offset + 1) }] });
    }
    const id = url.pathname.split('/').at(-1);
    if (fail && id === '2') return json({}, 404);
    return json({ id, name: 'Engineer', location: { remote: true },
      jobAd: { sections: { jobDescription: { title: 'Tasks', text: '<p>Build examples.</p>' } } } });
  };
  assert.equal((await scan(fetchPage(false))).new, 2);
  const before = (await read('jobs')).jobs;
  assert.equal(before[0].workplaceType, 'remote');
  const partial = await scan(fetchPage(true));
  assert.equal(partial.partial, 1);
  assert.equal(partial.companies[0].complete, false);
  assert.deepEqual((await read('jobs')).jobs, before);
});

test('configuration validation and output locking', async t => {
  const config = { outputDir: 'output' };
  const company = board('ashby');
  assert.throws(() => validate({ ...config, concurrency: 0 }, [company]), /concurrency/);
  assert.throws(() => validate(config, [company, company]), /duplicate/);
  assert.throws(() => validate(config, [{ ...company, enabled: 'false' }]), /configuration/);
  const { scan, directory } = await setup(t, board('unsupported'));
  const report = await scan(() => assert.fail('Unexpected request'));
  assert.equal(report.failed, 1);
  assert.match(report.companies[0].error, /Unsupported/);
  await mkdir(join(directory, 'output', '.scanner-lock'));
  await assert.rejects(scan(() => assert.fail('Unexpected request')), /locked/);
});

test('legacy Ashby migration preserves first observation and failed jobs', async t => {
  const { directory, scan, read } = await setup(t, board('ashby'));
  const scannedAt = '2025-01-01T00:00:00.000Z';
  await writeFile(join(directory, 'jobs.json'), JSON.stringify({ scannedAt,
    results: [{ company: 'Fictional Example', status: 'success', jobs: [posting] }]
  }));
  const result = await scan(() => json({}, 503));
  assert.equal(result.failed, 1);
  assert.equal(result.removed, 0);
  assert.equal((await read('jobs')).jobs[0].firstObservedAt, scannedAt);
});

test('HTTP retry is limited and malformed JSON stops the scan', async () => {
  let calls = 0;
  const settings = { timeoutMs: 1000, retries: 1 };
  const request = createRequest(settings, () => {
    if (++calls === 1) return new Response(null, { status: 429, headers: { 'Retry-After': '0' } });
    return json({ jobs: [] });
  });
  assert.deepEqual(await request('https://fictional.example'), { jobs: [] });
  assert.equal(calls, 2);
  const malformed = createRequest(settings, () => new Response('invalid'));
  await assert.rejects(malformed('https://fictional.example'), /Invalid JSON response/);
});
