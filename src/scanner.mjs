import { createHash, randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { ashby, normalizeAshby } from './adapters/ashby.mjs';
import { atom } from './adapters/atom.mjs';
import { comeet } from './adapters/comeet.mjs';
import { dayforce } from './adapters/dayforce.mjs';
import { dvinci } from './adapters/dvinci.mjs';
import { eightfold } from './adapters/eightfold.mjs';
import { greenhouse } from './adapters/greenhouse.mjs';
import { htmlBoard } from './adapters/html-board.mjs';
import { htmlToggles } from './adapters/html-toggles.mjs';
import { lever } from './adapters/lever.mjs';
import { oracleRecruiting } from './adapters/oracle-recruiting.mjs';
import { personio } from './adapters/personio.mjs';
import { phenom } from './adapters/phenom.mjs';
import { recruitee } from './adapters/recruitee.mjs';
import { rexx } from './adapters/rexx.mjs';
import { smartrecruiters } from './adapters/smartrecruiters.mjs';
import { successfactors } from './adapters/successfactors.mjs';
import { taleo } from './adapters/taleo.mjs';
import { workable } from './adapters/workable.mjs';
import { workday } from './adapters/workday.mjs';
import { plain } from './adapters/shared.mjs';

const adapters = new Map(Object.entries({ ashby, atom, comeet, dayforce, dvinci, eightfold, greenhouse, lever, personio, phenom, recruitee, rexx, smartrecruiters, successfactors, taleo, workable, workday }));
const schemaVersion = 1;
adapters.set('oracle-recruiting', oracleRecruiting);
adapters.set('html-board', htmlBoard);
adapters.set('html-toggles', htmlToggles);

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const string = value => typeof value === 'string' && value.trim() ? value.trim() : null;
const number = value => Number.isFinite(value) ? value : null;
const date = value => string(value) && Number.isFinite(Date.parse(value)) ? value : null;
const identifier = value => Number.isSafeInteger(value) ? String(value) : string(value);
const urls = value => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
};

export function validate(config, entries) {
  if (!record(config) || !string(config.outputDir) || !Array.isArray(entries)) {
    throw new Error('Expected an outputDir in config.json and an array in companies.json');
  }
  const settings = { concurrency: 3, timeoutMs: 30000, retries: 2, ...config };
  for (const [key, min, max] of [['concurrency', 1, 16], ['timeoutMs', 1, 120000], ['retries', 0, 5]]) {
    if (!Number.isInteger(settings[key]) || settings[key] < min || settings[key] > max) {
      throw new Error(`Invalid config setting: ${key}`);
    }
  }

  const ids = new Set();
  const companies = entries.map((entry, index) => {
    const invalid = () => new Error(`Invalid or duplicate company configuration at entry ${index + 1}`);
    if (!record(entry) || !string(entry.name) || !string(entry.ats)) throw invalid();
    const ats = entry.ats.toLowerCase();
    const slug = string(entry.slug);
    const enabled = entry.enabled ?? true;
    const id = entry.id === undefined && slug ? `${ats}:${slug.toLowerCase()}` : string(entry.id);
    if (!id || ids.has(id) || (entry.enabled !== undefined && typeof entry.enabled !== 'boolean') ||
        (entry.domain !== undefined && !/^[a-z0-9][a-z0-9.-]*\.[a-z0-9-]+$/i.test(entry.domain)) ||
        (entry.careerPageUrl !== undefined && !urls(entry.careerPageUrl)) ||
        (entry.endpoint !== undefined && (!['atom', 'dvinci', 'personio', 'rexx'].includes(ats) || !urls(entry.endpoint))) ||
        (entry.publicationPortals !== undefined && (ats !== 'dvinci' ||
          !Array.isArray(entry.publicationPortals) || !entry.publicationPortals.every(urls))) ||
        (entry.oracleAllowOneMissing !== undefined &&
          (ats !== 'oracle-recruiting' || typeof entry.oracleAllowOneMissing !== 'boolean')) ||
        (entry.oracleSkipUnpublishedDescriptions !== undefined &&
          (ats !== 'oracle-recruiting' || typeof entry.oracleSkipUnpublishedDescriptions !== 'boolean')) ||
        (entry.region !== undefined && !({ lever: ['eu', 'us'], personio: ['de', 'com'] }[ats] ?? []).includes(entry.region)) ||
        (entry.language !== undefined && (ats !== 'personio' || !/^[a-z]{2}$/.test(entry.language))) ||
        (['workable', 'recruitee'].includes(ats) && entry.boardName !== undefined && !string(entry.boardName)) ||
        (enabled && (
          (ats === 'personio' && !entry.endpoint && !/^[a-z0-9-]+$/i.test(slug ?? '')) ||
          (['dayforce', 'successfactors', 'workday', 'oracle-recruiting'].includes(ats) && !urls(entry.providerPortal ?? entry.careerPageUrl)) ||
          (ats === 'phenom' && (!/^[a-z0-9]+$/i.test(slug ?? '') || !urls(entry.providerPortal ?? entry.careerPageUrl))) ||
          (ats === 'taleo' && (!/^\d+$/.test(slug ?? '') || !urls(entry.providerPortal ?? entry.careerPageUrl))) ||
          (['html-board', 'html-toggles'].includes(ats) && !urls(entry.providerPortal ?? entry.careerPageUrl)) ||
          (ats === 'html-board' && !record(entry.htmlBoard)) ||
          (ats === 'html-toggles' && !string(entry.togglesSection)) ||
          (ats === 'comeet' && (!string(entry.boardName) || !urls(entry.providerPortal ?? entry.careerPageUrl))) ||
          (ats === 'atom' && (!string(entry.boardName) || !urls(entry.endpoint))) ||
          (ats === 'rexx' && (!urls(entry.endpoint) || !urls(entry.providerPortal ?? entry.careerPageUrl))) ||
          (ats === 'dvinci' && (!urls(entry.providerPortal) || !urls(entry.careerPageUrl) ||
            !urls(entry.endpoint) || urls(entry.endpoint).origin !== urls(entry.careerPageUrl).origin)) ||
          (ats === 'eightfold' && (!entry.domain ||
            urls(entry.providerPortal ?? entry.careerPageUrl)?.searchParams.get('domain') !== entry.domain)) ||
          (ats === 'recruitee' && !/^[a-z0-9-]+$/i.test(slug ?? '')) ||
          (adapters.has(ats) && !['comeet', 'dayforce', 'eightfold', 'html-board', 'html-toggles', 'oracle-recruiting', 'successfactors', 'workday'].includes(ats) && !slug && !entry.endpoint)
        ))) throw invalid();
    ids.add(id);
    return { ...entry, id, ats, slug, enabled };
  });
  return { settings, companies };
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!record(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}

export function hash(value) {
  return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
}

function compensationType(value) {
  const name = string(value)?.toLowerCase();
  if (!name) return null;
  if (/salary|base|hourly|^wage$/.test(name)) return 'baseSalary';
  if (/bonus/.test(name)) return 'bonus';
  if (/equity|stock/.test(name)) return 'equity';
  return 'other';
}

export function normalize(company, input) {
  const originalId = identifier(input.originalId);
  const title = string(input.title);
  const descriptionHtml = string(input.descriptionHtml);
  const descriptionText = string(input.descriptionText) ?? (descriptionHtml ? string(plain(descriptionHtml)) : null);
  if (!originalId || !title || !(descriptionText || (input.mediaDescription && descriptionHtml))) {
    throw new Error('Incomplete job: missing ID, title or full description');
  }
  const location = string(input.location);
  return {
    id: JSON.stringify([company.id, company.ats, originalId]),
    companyId: company.id, companyName: company.name, ats: company.ats, originalId, title,
    department: string(input.department), team: string(input.team),
    employmentType: string(input.employmentType), location,
    additionalLocations: [...new Set((input.additionalLocations ?? []).map(string).filter(value => value && value !== location))].sort(),
    workplaceType: input.workplaceType ?? 'unknown', remoteIndicator: input.remoteIndicator ?? null,
    descriptionText, descriptionHtml,
    compensation: (input.compensation ?? []).map(item => ({
      type: compensationType(item.type), originalType: string(item.type),
      currency: string(item.currency), min: number(item.min), max: number(item.max),
      interval: string(item.interval), description: string(item.description)
    })),
    postingUrl: urls(input.postingUrl)?.href ?? null,
    applicationUrl: urls(input.applicationUrl)?.href ?? null,
    publishedAt: date(input.publishedAt),
    source: input.source ?? {}
  };
}

export function reconcile(previous, found, complete, timestamp) {
  const jobs = new Map(previous.map(job => [job.id, job]));
  const changes = { new: [], changed: [], removed: [], reactivated: [] };
  let unchanged = 0;
  for (const content of found) {
    const old = jobs.get(content.id);
    const contentHash = hash(content);
    const event = !old ? 'new' : old.status === 'removed' ? 'reactivated' :
      old.contentHash !== contentHash ? 'changed' : null;
    const job = {
      ...content, contentHash, status: 'active',
      firstObservedAt: old?.firstObservedAt ?? timestamp, lastObservedAt: timestamp,
      lastChangedAt: event ? timestamp : old.lastChangedAt
    };
    jobs.set(job.id, job);
    if (event) changes[event].push(job);
    else unchanged++;
  }
  if (complete) {
    const observed = new Set(found.map(job => job.id));
    for (const old of previous) {
      if (observed.has(old.id) || old.status === 'removed') continue;
      const job = { ...old, status: 'removed', lastChangedAt: timestamp };
      jobs.set(job.id, job);
      changes.removed.push(job);
    }
  }
  return { jobs: [...jobs.values()], changes, unchanged };
}

class RequestError extends Error {}

export function createRequest(settings, fetcher = fetch) {
  let nextWorkdayRequest = 0;
  return async (url, format = 'json', options = {}) => {
    for (let attempt = 0; ; attempt++) {
      let retryAfter = 0;
      let message = 'Network request failed or timed out';
      try {
        const workday = new URL(url).hostname.endsWith('.myworkdayjobs.com');
        if (workday) {
          const now = performance.now();
          const slot = Math.max(now, nextWorkdayRequest);
          nextWorkdayRequest = slot + 1000;
          if (slot > now) await delay(slot - now);
        }
        const response = await fetcher(url, { ...options, signal: AbortSignal.timeout(settings.timeoutMs) });
        if (response.ok && response.status !== 206) {
          const body = await response.text();
          if (format === 'text') return body;
          try {
            const data = JSON.parse(body);
            return format === 'json-with-headers' ? { data, headers: response.headers } : data;
          } catch {
            throw new RequestError('Invalid JSON response');
          }
        }
        await response.body?.cancel().catch(() => {});
        message = `HTTP ${response.status}`;
        if (![408, 425, 429, 500, 502, 503, 504].includes(response.status)) throw new RequestError(message);
        const header = response.headers.get('retry-after');
        if (header) retryAfter = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
        if (retryAfter > 0) message += ' (Retry-After received)';
      } catch (error) {
        if (error instanceof RequestError) throw error;
      }
      if (attempt >= settings.retries || retryAfter > 120000) throw new RequestError(message);
      await delay(Math.max(250 * 2 ** attempt, retryAfter || 0));
    }
  };
}

async function scanCompany(company, request, previous) {
  const found = new Map();
  let error;
  let snapshot;
  const adapter = adapters.get(company.ats);
  try {
    if (!adapter) throw new Error('Unsupported ATS provider');
    snapshot = await adapter(company, request, input => {
      const job = normalize(company, input);
      if (found.has(job.id)) throw new Error('Duplicate posting ID within scan');
      found.set(job.id, job);
    });
  } catch (failure) {
    error = failure instanceof TypeError ? 'Invalid ATS response structure' : failure.message;
  }
  const status = !error ? 'success' : found.size ? 'partial' : 'failed';
  const complete = status === 'success' && !snapshot?.preserveMissing;
  // Only successful validations may update records; an opted-in shortfall never removes absent jobs.
  const result = reconcile(previous, status === 'success' ? [...found.values()] : [], complete, new Date().toISOString());
  const counts = Object.fromEntries(Object.entries(result.changes).map(([key, jobs]) => [key, jobs.length]));
  const report = {
    companyId: company.id, ats: company.ats, status, complete,
    jobsFound: found.size, unchanged: result.unchanged, ...counts, error: error ?? null,
    ...(snapshot?.warning ? {
      warning: snapshot.warning, advertisedJobs: snapshot.advertisedJobs,
      unpublishedDescriptions: snapshot.unpublishedDescriptions
    } : {})
  };
  return { ...result, report };
}

async function readJson(path, optional = false) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (optional && error.code === 'ENOENT') return undefined;
    throw error;
  }
}

function previousJobs(data, legacy, companies) {
  if (data !== undefined) {
    if (data?.schemaVersion !== schemaVersion || !Array.isArray(data.jobs) ||
        data.jobs.some(job => !record(job) || !string(job.id) || !string(job.companyId) ||
          !string(job.ats) || !/^[a-f0-9]{64}$/.test(job.contentHash) ||
          !['active', 'removed', 'unknown'].includes(job.status) ||
          !date(job.firstObservedAt) || !date(job.lastObservedAt) || !date(job.lastChangedAt)) ||
        new Set(data.jobs.map(job => job.id)).size !== data.jobs.length) {
      throw new Error('Unsupported or invalid stored jobs snapshot');
    }
    return data.jobs;
  }
  if (legacy === undefined) return [];
  if (!Array.isArray(legacy?.results) || !date(legacy.scannedAt)) throw new Error('Invalid legacy snapshot');
  const jobs = new Map();
  for (const result of legacy.results) {
    if (result.status !== 'success') continue;
    const matches = companies.filter(company => company.ats === 'ashby' && company.name === result.company);
    if (matches.length !== 1) continue;
    for (const source of result.jobs) {
      if (source.isListed === false) continue;
      const job = normalize(matches[0], normalizeAshby(source));
      jobs.set(job.id, {
        ...job, contentHash: hash(job), status: 'active',
        firstObservedAt: legacy.scannedAt, lastObservedAt: legacy.scannedAt, lastChangedAt: legacy.scannedAt
      });
    }
  }
  return [...jobs.values()];
}

async function publish(output, lock, files) {
  const serialized = Object.entries(files).map(([name, data]) => [name, JSON.stringify(data, null, 2) + '\n']);
  const backups = new Set();
  for (const [name, content] of serialized) {
    await writeFile(join(lock, name), content, { flag: 'wx' });
    try {
      await copyFile(join(output, name), join(lock, name + '.previous'));
      backups.add(name);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  const replaced = [];
  try {
    for (const [name] of serialized) {
      await rename(join(lock, name), join(output, name));
      replaced.push(name);
    }
  } catch (error) {
    const restored = await Promise.allSettled(replaced.reverse().map(name => backups.has(name) ?
      rename(join(lock, name + '.previous'), join(output, name)) : rm(join(output, name))));
    if (restored.some(result => result.status === 'rejected')) {
      throw new RecoveryError('Output replacement and rollback failed. Review backups in .scanner-lock');
    }
    throw error;
  }
}

class RecoveryError extends Error {}

export async function run({ directory, fetcher = fetch, log = console.log }) {
  const start = performance.now();
  const startedAt = new Date().toISOString();
  const scanId = randomUUID();
  const { settings, companies } = validate(await readJson(join(directory, 'config.json')),
    await readJson(join(directory, 'companies.json')));
  const output = resolve(directory, settings.outputDir);
  const lock = join(output, '.scanner-lock');
  await mkdir(output, { recursive: true });
  try {
    await mkdir(lock);
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('Output is locked by another scan or an interrupted run');
    throw error;
  }
  let retainLock = false;
  try {
    const stored = await readJson(join(output, 'jobs.json'), true);
    const localLegacy = stored === undefined && output !== resolve(directory) ?
      await readJson(join(directory, 'jobs.json'), true) : undefined;
    const legacy = stored?.results ? stored : localLegacy;
    const previous = previousJobs(stored?.results ? undefined : stored, legacy, companies);
    const enabled = companies.filter(company => company.enabled);
    const byCompany = new Map();
    for (const job of previous) {
      const key = JSON.stringify([job.companyId, job.ats]);
      if (!byCompany.has(key)) byCompany.set(key, []);
      byCompany.get(key).push(job);
    }
    const request = createRequest(settings, fetcher);
    const results = [];
    let index = 0;
    let completed = 0;
    log(`Scanning ${enabled.length} companies`);
    await Promise.all(Array.from({ length: Math.min(settings.concurrency, enabled.length) }, async () => {
      while (index < enabled.length) {
        const position = index++;
        const company = enabled[position];
        const key = JSON.stringify([company.id, company.ats]);
        const jobs = byCompany.get(key) ?? [];
        byCompany.delete(key);
        const result = await scanCompany(company, request, jobs);
        results[position] = result;
        const { ats, status, jobsFound, error, warning } = result.report;
        const notice = error ?? warning;
        completed++;
        log(`[${ats}] ${company.name}: ${status}, ${jobsFound} jobs found${notice ? ` (${notice})` : ''} | ${completed}/${enabled.length} companies scanned`);
      }
    }));

    const jobs = [...byCompany.values()].flat().concat(results.flatMap(result => result.jobs));
    const companiesReport = results.map(result => result.report);
    const counts = { success: 0, partial: 0, failed: 0, jobsFound: 0, unchanged: 0 };
    const changes = { new: [], changed: [], removed: [], reactivated: [] };
    for (const result of results) {
      counts[result.report.status]++;
      counts.jobsFound += result.report.jobsFound;
      counts.unchanged += result.unchanged;
      for (const type of Object.keys(changes)) changes[type] = changes[type].concat(result.changes[type]);
    }
    for (const type of Object.keys(changes)) counts[type] = changes[type].length;
    const metadata = { schemaVersion, scanId, startedAt, completedAt: new Date().toISOString() };
    const status = counts.failed + counts.partial === 0 ? 'success' :
      counts.failed === enabled.length ? 'failed' : 'partial';
    const report = { ...metadata, status, companiesScanned: enabled.length, ...counts, companies: companiesReport };
    await publish(output, lock, {
      'jobs.json': { ...metadata, jobs },
      'changes.json': { ...metadata, ...changes },
      'scan-report.json': report
    });
    const tenths = Math.round((performance.now() - start) / 100);
    const duration = `${Math.floor(tenths / 600)}m ${((tenths % 600) / 10).toFixed(1)}s`;
    log(`Scan ${status}: ${counts.jobsFound} found, ${counts.new} new, ${counts.changed} changed, ${counts.removed} removed, ${counts.reactivated} reactivated, ${counts.unchanged} unchanged | Total duration: ${duration}`);
    return report;
  } catch (error) {
    if (error instanceof RecoveryError) retainLock = true;
    throw error;
  } finally {
    if (!retainLock) await rm(lock, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: { 'config-dir': { type: 'string' } } });
    const directory = values['config-dir'] ?? string(process.env.CAREER_SCANNER_CONFIG_DIR) ??
      resolve(dirname(fileURLToPath(import.meta.url)), '../private');
    if (!string(directory)) throw new Error('Set --config-dir or CAREER_SCANNER_CONFIG_DIR');
    const report = await run({ directory: resolve(directory) });
    if (report.status !== 'success') process.exitCode = 1;
  } catch (error) {
    console.error(`Scan aborted: ${error.code ?? (error instanceof SyntaxError ? 'Invalid JSON file' : error.message)}`);
    process.exitCode = 1;
  }
}
