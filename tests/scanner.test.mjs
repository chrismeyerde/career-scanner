import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createRequest, hash, normalize, run, validate } from '../src/scanner.mjs';
import { workday } from '../src/adapters/workday.mjs';
import { phenom } from '../src/adapters/phenom.mjs';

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

test('console reports companies in completion order and shows total duration', { timeout: 5000 }, async t => {
  const { directory } = await setup(t, board('ashby'));
  const companies = [
    { ...board('ashby'), id: 'slow', slug: 'slow', name: 'Fictional Slow' },
    { ...board('ashby'), id: 'fast', slug: 'fast', name: 'Fictional Fast' },
    { ...board('ashby'), id: 'disabled', enabled: false }
  ];
  await writeFile(join(directory, 'companies.json'), JSON.stringify(companies));
  const lines = [];
  const slow = Promise.withResolvers();
  const report = await run({
    directory,
    fetcher: url => url.includes('/slow?') ? slow.promise : json({ jobs: [posting] }),
    log: line => {
      lines.push(line);
      if (line.includes('Fictional Fast')) slow.resolve(json({}, 503));
    }
  });
  assert.deepEqual(lines.slice(0, 3), [
    'Scanning 2 companies',
    '[ashby] Fictional Fast: success, 1 jobs found | 1/2 companies scanned',
    '[ashby] Fictional Slow: failed, 0 jobs found (HTTP 503) | 2/2 companies scanned'
  ]);
  assert.match(lines.at(-1), /Scan partial:.*\| Total duration: \d+m \d+\.\ds$/);
  assert.deepEqual(report.companies.map(company => company.companyId), ['slow', 'fast']);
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

test('Workable checks board identity and imports complete descriptions', async t => {
  const { scan, read } = await setup(t, { ...board('workable'), boardName: 'Fictional Example' });
  const job = {
    shortcode: 'CODE42', title: 'Engineer', url: 'https://fictional.example/jobs/code42',
    application_url: 'https://fictional.example/apply/code42', description: '<p>Build examples.</p>',
    city: 'Sample City', country: 'Example Country', telecommuting: true
  };
  const fixture = (name, jobs) => (url) => {
    assert.match(url, /details=true$/);
    return json({ name, jobs });
  };
  assert.equal((await scan(fixture('Fictional Example', [job]))).new, 1);
  const before = (await read('jobs')).jobs;
  assert.equal(before[0].originalId, 'CODE42');
  assert.equal(before[0].descriptionText, 'Build examples.');
  assert.equal(before[0].applicationUrl, job.application_url);
  assert.equal((await scan(fixture('Other sample board', []))).failed, 1);
  assert.equal((await scan(fixture('Fictional Example', [job, { ...job, shortcode: 'CODE43', description: '' }]))).partial, 1);
  assert.deepEqual((await read('jobs')).jobs, before);
});

test('Recruitee formatted XML supplies job details, URLs and company name', async t => {
  const { scan, read } = await setup(t, { ...board('recruitee'), boardName: 'Fictional Example' });
  const offer = '<offer><id>42</id><company_name>Fictional Example</company_name><title>Engineer</title>' +
    '<description><![CDATA[<p>Build examples.</p>]]></description><requirements><![CDATA[<p>Know examples.</p>]]></requirements>' +
    '<hybrid>true</hybrid><location><country>Example Country</country><city>Sample City</city></location>' +
    '<careers_url>https://fictional.example/o/engineer</careers_url>' +
    '<apply_url>https://fictional.example/o/engineer/c/new</apply_url></offer>';
  const feed = text => url => {
    assert.match(url, /\/api\/feeds\/offers\.xml$/);
    return new Response(text);
  };
  assert.equal((await scan(feed('<offers>' + offer + '</offers>'))).new, 1);
  const before = (await read('jobs')).jobs;
  assert.equal(before[0].originalId, '42');
  assert.equal(before[0].workplaceType, 'hybrid');
  assert.match(before[0].descriptionText, /Build examples\.[\s\S]*Know examples\./);
  assert.equal((await scan(feed('<offers>' + offer))).failed, 1);
  assert.deepEqual((await read('jobs')).jobs, before);
  const mediaOnly = offer.replace('<p>Build examples.</p>', '<iframe src="https://fictional.example/video"></iframe>')
    .replace(/<requirements>[\s\S]*?<\/requirements>/, '');
  assert.equal((await scan(feed('<offers>' + mediaOnly + '</offers>'))).changed, 1);
  assert.equal((await read('jobs')).jobs[0].descriptionText, null);
});

test('Atom validates feed identity, decodes CDATA and rejects a next-page link', async t => {
  const { scan, read } = await setup(t, {
    ...board('atom'), endpoint: 'https://fictional.example/jobs/feed', boardName: 'Example jobs'
  });
  const entry = '<entry><id>urn:example:42</id><title>Engineer</title>' +
    '<link href="https://fictional.example/jobs/42"/><content type="html"><![CDATA[<p>Build examples.</p>]]></content></entry>';
  const feed = next => () => new Response('<feed xmlns="http://www.w3.org/2005/Atom">' +
    '<title>Example jobs</title>' + entry + next + '</feed>');
  assert.equal((await scan(feed(''))).new, 1);
  const before = (await read('jobs')).jobs;
  assert.equal(before[0].originalId, 'urn:example:42');
  assert.equal(before[0].descriptionText, 'Build examples.');
  assert.equal((await scan(feed('<link rel="next" href="https://fictional.example/next"/>'))).failed, 1);
  assert.deepEqual((await read('jobs')).jobs, before);
});

test('Comeet reads every public embedded description and rejects incomplete listings', async t => {
  const providerPortal = 'https://www.comeet.com/jobs/example/AA.111';
  const { scan, read } = await setup(t, { ...board('comeet'), providerPortal, boardName: 'Fictional Example' });
  const job = {
    uid: 'AA.222', name: 'Engineer', company_name: 'Fictional Example', is_internal: false,
    url_comeet_hosted_page: providerPortal + '/engineer/AA.222',
    custom_fields: { details: [
      { order: 2, name: 'Requirements', value: '<p>Know examples.</p>' },
      { order: 1, name: 'Description', value: '<p>Build examples.</p>' }
    ] }
  };
  const page = jobs => url => {
    assert.equal(url, providerPortal);
    const company = { name: 'Fictional Example', company_uid: 'AA.111' };
    return new Response(`<script>\nCOMPANY_DATA = ${JSON.stringify(company)};\n` +
      `COMPANY_POSITIONS_DATA = ${JSON.stringify(jobs)};\n</script>`);
  };
  assert.equal((await scan(page([job, { is_internal: true }]))).new, 1);
  const before = (await read('jobs')).jobs;
  assert.match(before[0].descriptionText, /Build examples\.[\s\S]*Know examples\./);
  assert.equal((await scan(page([{ ...job, custom_fields: { details: [] } }]))).failed, 1);
  assert.deepEqual((await read('jobs')).jobs, before);
});

test('switching a company to another ATS preserves previous IDs and starts a new namespace', async t => {
  const { directory, scan, read } = await setup(t, board('ashby'));
  await scan(() => json({ jobs: [posting] }));
  const earlier = (await read('jobs')).jobs[0];
  await writeFile(join(directory, 'companies.json'), JSON.stringify([board('workable')]));
  const result = await scan(() => json({ name: 'Fictional Example', jobs: [{
    shortcode: '1', title: 'Engineer', description: '<p>Build examples.</p>',
    url: 'https://fictional.example/jobs/1', application_url: 'https://fictional.example/apply/1'
  }] }));
  const [retained, current] = (await read('jobs')).jobs;
  assert.deepEqual(retained, earlier);
  assert.equal(current.companyId, earlier.companyId);
  assert.notEqual(current.id, earlier.id);
  assert.equal(result.new, 1);
  assert.equal(result.removed, 0);
});

test('Dayforce requires a public session and complete matching details', async t => {
  const { scan, read } = await setup(t, {
    ...board('dayforce'), providerPortal: 'https://jobs.dayforcehcm.com/example/BOARD'
  });
  const fixture = id => (url, options) => {
    if (url.endsWith('/csrf')) return Response.json({ csrfToken: 'example' }, {
      headers: { 'Set-Cookie': '__Host-next-auth.csrf-token=example; Secure; Path=/' }
    });
    if (url.endsWith('/search')) {
      assert.equal(options.headers['X-CSRF-TOKEN'], 'example');
      assert.equal(JSON.parse(options.body).paginationStart, 0);
      return json({ maxCount: 1, jobPostings: [{ clientNamespace: 'example', jobBoardId: 1, jobPostingId: 7, jobTitle: 'Engineer' }] });
    }
    return json({ jobPostingId: id, jobTitle: 'Engineer', jobPostingContent: { jobDescription: '<p>Build examples.</p>' } });
  };
  assert.equal((await scan(fixture(7))).new, 1);
  const before = (await read('jobs')).jobs;
  assert.equal(before[0].originalId, '7');
  assert.equal((await scan(fixture(6))).failed, 1);
  assert.deepEqual((await read('jobs')).jobs, before);
});

test('public HTML board follows the visible range and rejects a missing second page', async t => {
  const { scan, read } = await setup(t, {
    ...board('html-board'), providerPortal: 'https://fictional.example/search',
    htmlBoard: {
      section: { tag: 'table', attribute: 'id', value: 'sample-results' },
      item: { tag: 'tr', urlAttribute: 'data-item-url' }, linkPrefix: '/example-jobs/', countClass: 'result-range'
    }
  });
  const fetcher = missing => input => {
    const url = new URL(input);
    if (url.pathname === '/search') {
      const index = url.searchParams.has('page') ? 2 : 1;
      return new Response(`<table id="sample-results"><tr data-item-url="/example-jobs/${index}"></tr></table>` +
        `<div class="result-range">Displaying <b>${index}&nbsp;-&nbsp;${index}</b> of <b>2</b> in total</div>` +
        (index === 1 && !missing ? '<a rel="next" href="?page=2">Next</a>' : ''));
    }
    return new Response(`<script type="application/ld+json">${JSON.stringify({
      '@type': 'JobPosting', hiringOrganization: { name: 'Fictional Example' },
      identifier: { value: url.pathname.split('/').at(-1) }, title: 'Engineer',
      description: '<p>Build examples.</p>'
    })}</script>`);
  };
  assert.equal((await scan(fetcher(false))).new, 2);
  const before = (await read('jobs')).jobs;
  assert.equal((await scan(fetcher(true))).failed, 1);
  assert.deepEqual((await read('jobs')).jobs, before);
});

test('public HTML toggles match each role to its complete description', async t => {
  const { scan, read } = await setup(t, {
    ...board('html-toggles'), careerPageUrl: 'https://fictional.example/careers', togglesSection: 'example-positions'
  });
  const fixture = id => () => new Response('<section id="example-positions">' +
    '<button id="sample-button" aria-controls="sample-description"><h4>Engineer</h4></button>' +
    `<div id="${id}" itemprop="acceptedAnswer" aria-labelledby="sample-button"><div>Build examples.</div><p>More details.</p></div></section>`);
  assert.equal((await scan(fixture('sample-description'))).new, 1);
  const before = (await read('jobs')).jobs;
  assert.equal(before[0].originalId, 'sample-description');
  assert.match(before[0].descriptionText, /More details\./);
  assert.equal((await scan(fixture('different-description'))).failed, 1);
  assert.deepEqual((await read('jobs')).jobs, before);
});

test('public HTML board verifies a displayed count and matching application ID', async t => {
  const { scan, read } = await setup(t, {
    ...board('html-board'), careerPageUrl: 'https://fictional.example/search',
    htmlBoard: {
      section: { tag: 'div', attribute: 'id', value: 'sample-list' },
      item: { tag: 'a' }, linkPrefix: '/example-job',
      singleCount: { tag: 'span', attribute: 'id', value: 'sample-count' },
      detailSection: { tag: 'section', attribute: 'id', value: 'sample-details' },
      application: { baseUrl: 'https://apply.example.com/submit', postingParam: 'id', applicationParam: 'job' }
    }
  });
  const fixture = (count, id) => input => new Response(new URL(input).pathname === '/search' ?
    `<span id="sample-count">${count}</span><div id="sample-list"><a href="/example-job?id=1">Job</a></div>` :
    `<h1>Engineer</h1><section id="sample-details"><p>Build examples.</p></section><a href="https://apply.example.com/submit?job=${id}">Apply</a>`);
  assert.equal((await scan(fixture(1, 1))).new, 1);
  const before = (await read('jobs')).jobs;
  assert.equal(before[0].originalId, '1');
  assert.equal(before[0].applicationUrl, 'https://apply.example.com/submit?job=1');
  assert.equal((await scan(fixture(2, 1))).failed, 1);
  assert.equal((await scan(fixture(1, 2))).failed, 1);
  assert.deepEqual((await read('jobs')).jobs, before);
});

test('SuccessFactors preserves the configured locale and verifies each advertised range', async t => {
  const { scan, read } = await setup(t, {
    ...board('successfactors'), providerPortal: 'https://fictional.example/search/?locale=de_DE'
  });
  const fixture = missing => input => {
    const url = new URL(input);
    if (url.pathname === '/search/') {
      assert.equal(url.searchParams.get('locale'), 'de_DE');
      const step = url.searchParams.has('startrow') ? 2 : 1;
      const link = `<a class="jobTitle-link" href="/example/job/Engineer/${step}/">Engineer</a>`;
      return new Response(`<table id="searchresults" aria-label="Seite ${step} von 2, Ergebnisse ${step} bis ${step} von 2">${link}${link}</table>` +
        (step === 1 && !missing ? '<a href="?startrow=1" title="Seite 2">2</a>' : ''));
    }
    return new Response('<h1>Engineer</h1><h1>Engineer</h1><meta itemprop="hiringOrganization" content="Fictional Example">' +
      '<span itemprop="description"><h1>About the role</h1><p>Build examples.</p></span><span itemprop="description"><h1>About the role</h1><p>Build examples.</p></span>');
  };
  assert.equal((await scan(fixture(false))).new, 2);
  const before = (await read('jobs')).jobs;
  assert.equal((await scan(fixture(true))).failed, 1);
  assert.deepEqual((await read('jobs')).jobs, before);
});

test('d.vinci expands the public list and preserves stored jobs when listings or details are incomplete', async t => {
  const { scan, read } = await setup(t, {
    ...board('dvinci'), careerPageUrl: 'https://fictional.example/careers',
    endpoint: 'https://fictional.example/list?locale=de', providerPortal: 'https://jobs.fictional.example/',
    publicationPortals: ['https://subsidiary.fictional.example/']
  });
  const results = Array.from({ length: 21 }, (_, id) => ({
    position: 'Engineer', companies: [{ displayName: 'Fictional Example' }],
    jobPublicationUrl: id === 20 ? 'https://subsidiary.fictional.example/de/jobs/0/engineer' :
      `https://jobs.fictional.example/de/jobs/${id}/engineer`
  }));
  const fixture = ({ capped, wrongEmployer } = {}) => input => {
    const url = new URL(input);
    if (url.pathname === '/list') {
      const limit = Number(url.searchParams.get('limit'));
      assert.equal(url.searchParams.get('locale'), 'de');
      return json({ count: results.length, results: results.slice(0, capped ? 20 : limit) });
    }
    if (url.hostname === 'subsidiary.fictional.example' && !wrongEmployer) {
      return new Response(`<link rel="canonical" href="${url.href}"><main class="job-publication-liquid-design">
        <h1>Engineer</h1>
        <div id="liquidDesignTasksPublication" class="liquid-design-box"><p>Build examples.</p></div>
        <div id="liquidDesignProfilePublication" class="liquid-design-box"><p>Know examples.</p></div>
      </main>`);
    }
    return new Response(`<script type="application/ld+json">${JSON.stringify({
      '@type': 'JobPosting', title: 'Engineer', description: '<p>Build examples.</p>',
      hiringOrganization: { name: url.hostname === 'subsidiary.fictional.example' ? 'Other' : 'Fictional Example' }
    })}</script>`);
  };
  assert.equal((await scan(fixture())).new, 21);
  const before = (await read('jobs')).jobs;
  assert.equal(before[0].descriptionText, 'Build examples.');
  assert.match(before.at(-1).descriptionText, /Know examples/);
  assert.equal((await scan(fixture({ capped: true }))).failed, 1);
  assert.equal((await scan(fixture({ wrongEmployer: true }))).partial, 1);
  assert.deepEqual((await read('jobs')).jobs, before);
});

test('Eightfold follows filtered search pages and preserves stored jobs if a detail fails', async t => {
  const origin = 'https://fictional.eightfold.ai';
  const { scan, read } = await setup(t, {
    ...board('eightfold'), domain: 'fictional.example',
    providerPortal: `${origin}/careers?domain=fictional.example&location=Example&pid=1&start=20`
  });
  const rows = Array.from({ length: 11 }, (_, i) => ({
    id: i + 1, name: 'Engineer', positionUrl: `/careers/job/${i + 1}`
  }));
  const fixture = badDetail => input => {
    const url = new URL(input);
    if (url.pathname === '/api/pcsx/search') {
      assert.equal(url.searchParams.get('location'), 'Example');
      assert.equal(url.searchParams.has('pid'), false);
      const start = Number(url.searchParams.get('start'));
      assert.ok(start === 0 || start === 10);
      return json({ status: 200, data: { count: rows.length, positions: rows.slice(start, start + 10) } });
    }
    const id = Number(url.pathname.split('/').at(-1));
    return json({
      id, name: badDetail && id === 11 ? 'Other' : 'Engineer', isPrivate: false,
      canonicalPositionUrl: `${origin}/careers/job/${id}`, job_description: '<p>Build examples.</p>'
    });
  };
  assert.equal((await scan(fixture(false))).new, 11);
  const before = (await read('jobs')).jobs;
  assert.equal(before[0].descriptionText, 'Build examples.');
  assert.equal((await scan(fixture(true))).partial, 1);
  assert.deepEqual((await read('jobs')).jobs, before);
});

test('Oracle Recruiting checks the site, count and detail identity', async t => {
  const { scan, read } = await setup(t, {
    ...board('oracle-recruiting'),
    providerPortal: 'https://example.oraclecloud.com/hcmUI/CandidateExperience/en/sites/EXAMPLE'
  });
  const fixture = total => input => {
    const url = new URL(input);
    if (url.pathname.endsWith('recruitingCEJobRequisitions')) {
      assert.match(url.searchParams.get('finder'), /offset=0,sortBy=POSTING_DATES_ASC/);
      return json({ items: [{ SiteNumber: 'EXAMPLE', Offset: 0, TotalJobsCount: total,
        requisitionList: [{ Id: '7', Title: 'Engineer' }] }] });
    }
    return json({ items: [{ Id: '7', Title: 'Engineer', ExternalDescriptionStr: '<p>Build examples.</p>' }] });
  };
  assert.equal((await scan(fixture(1))).new, 1);
  const before = (await read('jobs')).jobs;
  assert.equal(before[0].descriptionText, 'Build examples.');
  assert.equal((await scan(fixture(2))).failed, 1);
  assert.deepEqual((await read('jobs')).jobs, before);
});

test('Oracle opt-in confirms one missing ID across both orders and preserves absent jobs', async t => {
  const { scan, read } = await setup(t, {
    ...board('oracle-recruiting'), oracleAllowOneMissing: true,
    providerPortal: 'https://example.oraclecloud.com/hcmUI/CandidateExperience/en/sites/EXAMPLE'
  });
  const fixture = ({ total, ids, reverse = ids, edited = false }) => input => {
    const url = new URL(input);
    const finder = url.searchParams.get('finder');
    if (url.pathname.endsWith('recruitingCEJobRequisitions')) {
      const postings = (finder.includes('POSTING_DATES_DESC') ? reverse : ids)
        .map(Id => ({ Id, Title: 'Engineer' }));
      return json({ items: [{ SiteNumber: 'EXAMPLE', Offset: 0, TotalJobsCount: total, requisitionList: postings }] });
    }
    return json({ items: [{ Id: finder.match(/Id="(\d+)"/)[1], Title: 'Engineer',
      ExternalDescriptionStr: edited ? '<p>Build more examples.</p>' : '<p>Build examples.</p>' }] });
  };
  assert.equal((await scan(fixture({ total: 2, ids: ['7', '8'] }))).new, 2);
  const short = await scan(fixture({ total: 2, ids: ['7'], edited: true }));
  assert.equal(short.status, 'success');
  assert.equal(short.changed, 1);
  assert.equal(short.removed, 0);
  assert.equal(short.companies[0].complete, false);
  assert.equal(short.companies[0].advertisedJobs, 2);
  assert.match(short.companies[0].warning, /absent jobs were preserved/);
  const stored = (await read('jobs')).jobs;
  assert.equal(stored.find(job => job.originalId === '8').status, 'active');
  assert.equal((await scan(fixture({ total: 2, ids: ['7'], reverse: ['8'] }))).failed, 1);
  assert.equal((await scan(fixture({ total: 3, ids: ['7'] }))).failed, 1);
  assert.deepEqual((await read('jobs')).jobs, stored);
  assert.equal((await scan(fixture({ total: 1, ids: ['7'], edited: true }))).removed, 1);
});

test('Oracle opt-in skips verified empty descriptions but rejects missing detail fields', async t => {
  const { scan, read } = await setup(t, {
    ...board('oracle-recruiting'), oracleSkipUnpublishedDescriptions: true,
    providerPortal: 'https://example.oraclecloud.com/hcmUI/CandidateExperience/en/sites/EXAMPLE'
  });
  const fixture = kind => input => {
    const url = new URL(input);
    if (url.pathname.endsWith('recruitingCEJobRequisitions')) return json({ items: [{
      SiteNumber: 'EXAMPLE', Offset: 0, TotalJobsCount: 2,
      requisitionList: [{ Id: '7', Title: 'Engineer' }, { Id: '8', Title: 'Designer' }]
    }] });
    const Id = url.searchParams.get('finder').match(/Id="(\d+)"/)[1];
    if (Id === '7') return json({ items: [{ Id, Title: 'Engineer', ExternalDescriptionStr: '<p>Build examples.</p>' }] });
    const job = { Id, Title: 'Designer' };
    if (kind === 'published') job.ExternalDescriptionStr = '<p>Design examples.</p>';
    if (kind === 'empty') Object.assign(job, {
      ExternalDescriptionStr: '', ExternalResponsibilitiesStr: null, ExternalQualificationsStr: null
    });
    return json({ items: [job] });
  };
  assert.equal((await scan(fixture('published'))).new, 2);
  const empty = await scan(fixture('empty'));
  assert.equal(empty.status, 'success');
  assert.equal(empty.removed, 0);
  assert.equal(empty.companies[0].complete, false);
  assert.equal(empty.companies[0].unpublishedDescriptions, 1);
  assert.equal((await read('jobs')).jobs.find(job => job.originalId === '8').descriptionText, 'Design examples.');
  assert.equal((await scan(fixture('missing'))).partial, 1);
});

test('rexx cross-checks its official feed against public links and verifies descriptions', async t => {
  const root = 'https://fictional.example';
  const { scan, read } = await setup(t, {
    ...board('rexx'), endpoint: root + '/feed.xml', providerPortal: root + '/careers'
  });
  const url = root + '/Engineer-en-j7.html';
  const fixture = missing => input => {
    if (input.endsWith('/careers')) return new Response(`<a href="/feed.xml">Feed</a><a href="${url}">Job</a>`);
    if (input.endsWith('/feed.xml')) {
      const entry = missing ? '' : `<entry><link href="${url}"/></entry>`;
      return new Response(`<feed xmlns="http://www.w3.org/2005/Atom">${entry}</feed>`);
    }
    return new Response(`<script type="application/ld+json">${JSON.stringify({
      '@type': 'JobPosting', hiringOrganization: { name: 'Fictional Example' },
      title: 'Engineer', description: '<p>Build examples.</p>'
    })}</script>`);
  };
  assert.equal((await scan(fixture(false))).new, 1);
  const before = (await read('jobs')).jobs;
  assert.equal((await scan(fixture(true))).failed, 1);
  assert.deepEqual((await read('jobs')).jobs, before);
});

test('Taleo checks the public count and parses detail literals without executing JavaScript', async t => {
  const { scan, read } = await setup(t, {
    ...board('taleo'), slug: '12', providerPortal: 'https://fictional.taleo.net/careersection/ex/joblist.ftl'
  });
  const fixture = visible => input => {
    const url = new URL(input);
    if (url.pathname.endsWith('/jobsearch.ftl')) return new Response(`Search Results (${visible} jobs found)`);
    if (url.pathname.endsWith('/searchjobs')) return json({
      careerSectionUnAvailable: false, pagingData: { currentPageNo: 1, pageSize: 25, totalCount: 2 },
      requisitionList: [{ jobId: '7', contestNo: 'REQ7' }]
    });
    return new Response("descRequisition: {_hlid:['reqlistitem.no','reqlistitem.contestnumber','reqlistitem.title','reqlistitem.description']};" +
      "api.fillList('requisitionDescriptionInterface','descRequisition',['7','REQ7','Engineer','%3Cp%3EBuild%20examples.%3C%2Fp%3E']);");
  };
  assert.equal((await scan(fixture(1))).new, 1);
  const before = (await read('jobs')).jobs;
  assert.equal(before[0].descriptionText, 'Build examples.');
  assert.equal((await scan(fixture(2))).failed, 1);
  assert.deepEqual((await read('jobs')).jobs, before);
});

const workdayCompany = {
  ...board('workday'), providerPortal: 'https://fictional.wd1.myworkdayjobs.com/en-US/Example_Jobs'
};
const workdayFixture = count => Array.from({ length: count }, (_, index) => ({
  externalPath: `/job/Example/Engineer_REQ-${index}`, title: 'Engineer'
}));

test('Workday follows the advertised total and reads every detail once', async () => {
  const rows = workdayFixture(21);
  const offsets = [];
  const jobs = [];
  await workday(workdayCompany, async (url, format, options) => {
    assert.match(url, /\/wday\/cxs\/fictional\/Example_Jobs\//);
    if (options?.method === 'POST') {
      const { offset, limit } = JSON.parse(options.body);
      offsets.push(offset);
      return { total: rows.length, jobPostings: rows.slice(offset, offset + limit) };
    }
    return { jobPostingInfo: { jobReqId: url.split('_').at(-1), title: 'Engineer', jobDescription: '<p>Build examples.</p>' } };
  }, job => jobs.push(job));
  assert.deepEqual(offsets, [0, 20]);
  assert.equal(new Set(jobs.map(job => job.originalId)).size, 21);
  assert.match(jobs[20].postingUrl, /Example_Jobs\/job\/Example\/Engineer_REQ-20$/);
  await assert.rejects(workday(workdayCompany, async (url, format, options) => ({
    total: rows.length, jobPostings: rows.slice(0, JSON.parse(options.body).offset ? 1 : 20)
  }), () => assert.fail('No job can be collected from a repeated page')), /repeated Workday/);
});

test('Workday detail or page failure preserves the previous snapshot', async t => {
  const { scan, read } = await setup(t, workdayCompany);
  const rows = workdayFixture(1);
  const fetcher = status => (url, options) => options.method === 'POST'
    ? json({ total: 1, jobPostings: rows })
    : json({ jobPostingInfo: { jobReqId: 'REQ-0', title: 'Engineer', jobDescription: '<p>Build examples.</p>' } }, status);
  assert.equal((await scan(fetcher(200))).new, 1);
  const before = (await read('jobs')).jobs;
  assert.equal((await scan(fetcher(429))).failed, 1);
  assert.deepEqual((await read('jobs')).jobs, before);
  assert.equal((await scan(() => json({ total: 1, jobPostings: [] }))).failed, 1);
  assert.deepEqual((await read('jobs')).jobs, before);
});

const phenomCompany = {
  ...board('phenom'), slug: 'EXAMPLE', providerPortal: 'https://fictional.example/us/en/search-results'
};
const phenomRow = index => ({ jobSeqNo: `EXAMPLE${index}EXTERNALENUS`, title: 'Engineer' });

test('Phenom requests each page and rejects repeated rows before fetching details', async () => {
  const firstPage = Array.from({ length: 500 }, (_, index) => phenomRow(index));
  const offsets = [];
  await assert.rejects(phenom(phenomCompany, async (url, format, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.ddoKey, 'refineSearch');
    assert.equal(body.refNum, 'EXAMPLE');
    assert.equal(body.sort.field, 'dateCreated');
    offsets.push(body.from);
    return { refineSearch: { status: 200, totalHits: 501, data: { jobs: body.from ? firstPage.slice(0, 1) : firstPage } } };
  }, () => assert.fail('Unexpected posting')), /repeated Phenom/);
  assert.deepEqual(offsets, [0, 500]);
});

test('Phenom requires matching complete detail records and preserves earlier jobs on errors', async t => {
  const { scan, read } = await setup(t, phenomCompany);
  const row = phenomRow(1);
  const fixture = (hits, empty = false) => (url, options) => {
    assert.equal(url, 'https://fictional.example/widgets');
    const body = JSON.parse(options.body);
    const jobs = empty ? [] : [row];
    if (body.ddoKey === 'refineSearch') return json({ refineSearch: { status: 200, totalHits: jobs.length, data: { jobs } } });
    assert.equal(body.jobSeqNo, row.jobSeqNo);
    return json({ jobDetail: { status: 200, hits, data: { job: {
      ...row, refNum: 'EXAMPLE', description: '<p>Build examples.</p>', applyUrl: '/apply/1'
    } } } });
  };
  assert.equal((await scan(fixture(1))).new, 1);
  const before = (await read('jobs')).jobs;
  assert.equal(before[0].descriptionText, 'Build examples.');
  assert.equal(before[0].applicationUrl, 'https://fictional.example/apply/1');
  assert.equal((await scan(fixture(0))).failed, 1);
  assert.equal((await scan(fixture(1, true))).failed, 1);
  assert.deepEqual((await read('jobs')).jobs, before);
});

test('configuration validation and output locking', async t => {
  const config = { outputDir: 'output' };
  const company = board('ashby');
  assert.throws(() => validate({ ...config, concurrency: 0 }, [company]), /concurrency/);
  assert.throws(() => validate(config, [company, company]), /duplicate/);
  assert.throws(() => validate(config, [{ ...company, enabled: 'false' }]), /configuration/);
  assert.equal(validate(config, [{ ...board('workable'), slug: undefined, enabled: false }]).companies[0].enabled, false);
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
  let longBackoffCalls = 0;
  const longBackoff = createRequest(settings, () => {
    longBackoffCalls++;
    return new Response(null, { status: 429, headers: { 'Retry-After': '180' } });
  });
  await assert.rejects(longBackoff('https://fictional.example'), /HTTP 429 \(Retry-After received\)/);
  assert.equal(longBackoffCalls, 1);
});
