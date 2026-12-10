import { contentOf, openingTags, sectionOf, structuredJob } from './html.mjs';
import { plain, requireHttps } from './shared.mjs';

const employerKey = value => value?.trim().toLowerCase().replace(/\s+(?:ag|gmbh)$/, '');

function publicationDetails(html, url) {
  const job = structuredJob(html, { optional: true });
  if (job) return { ...job, structured: true };
  const canonical = openingTags(html, 'link').find(node => node.attributes.rel === 'canonical')?.attributes.href;
  if (canonical !== url.href) throw new Error('Public d.vinci detail link does not match the listing');
  const main = sectionOf(html, { tag: 'main', attribute: 'class', value: 'job-publication-liquid-design' });
  const titles = openingTags(main, 'h1');
  if (titles.length !== 1) throw new Error('Public d.vinci detail title is missing or ambiguous');
  const boxes = openingTags(main, 'div').filter(node =>
    node.attributes.class?.split(/\s+/).includes('liquid-design-box'));
  const tasks = boxes.find(node => node.attributes.id === 'liquidDesignTasksPublication');
  const profile = boxes.find(node => node.attributes.id === 'liquidDesignProfilePublication');
  if (!tasks || !profile || ![tasks, profile].every(node => plain(contentOf(main, 'div', node)))) {
    throw new Error('Public d.vinci detail sections are incomplete');
  }
  return {
    title: plain(contentOf(main, 'h1', titles[0])),
    description: boxes.map(node => contentOf(main, 'div', node)).join('\n')
  };
}

export async function dvinci(company, request, collect) {
  const endpoint = new URL(requireHttps(company.endpoint));
  const portal = new URL(requireHttps(company.providerPortal));
  const origins = new Set([portal.origin, ...(company.publicationPortals ?? []).map(value => new URL(requireHttps(value)).origin)]);
  endpoint.searchParams.set('limit', '20');
  let board = await request(endpoint.href);
  const total = board?.count;
  if (!Number.isSafeInteger(total) || total < 1 || total > 10000 ||
      !Array.isArray(board.results) || board.results.length !== Math.min(total, 20)) {
    throw new Error('Public d.vinci listing count could not be verified');
  }
  if (total > 20) {
    endpoint.searchParams.set('limit', String(total));
    board = await request(endpoint.href);
  }
  if (board?.count !== total || !Array.isArray(board.results) || board.results.length !== total) {
    throw new Error('Public d.vinci listing is incomplete');
  }

  const jobs = new Map();
  const employers = new Set();
  for (const row of board.results) {
    const url = new URL(requireHttps(row?.jobPublicationUrl));
    const id = url.pathname.match(/^\/[a-z]{2}\/jobs\/(\d+)\/[^/]+\/?$/i)?.[1] ??
      url.pathname.match(/^\/job\/(\d+)\/?$/)?.[1];
    const originalId = id && `${url.hostname}:${id}`;
    if (!origins.has(url.origin) || !id || jobs.has(originalId) || !row.position?.trim() ||
        !Array.isArray(row.companies) || !row.companies.length ||
        !row.companies.every(employer => employerKey(employer?.displayName))) {
      throw new Error('Public d.vinci listing contains an invalid or repeated posting');
    }
    for (const employer of row.companies) employers.add(employerKey(employer.displayName));
    jobs.set(originalId, { row, url });
  }

  for (const [originalId, { row, url }] of jobs) {
    const job = publicationDetails(await request(url.href, 'text'), url);
    const employer = job.hiringOrganization?.name;
    const title = job.title?.trim();
    if ((job.structured && !employers.has(employerKey(employer))) ||
        title !== row.position.trim() || typeof job.description !== 'string' || !plain(job.description)) {
      throw new Error('Public d.vinci posting title, employer or description could not be verified');
    }
    const locations = (row.locations ?? []).map(location => location.displayName);
    collect({
      originalId, title, descriptionHtml: job.description, postingUrl: url.href,
      location: locations[0], additionalLocations: locations.slice(1),
      publishedAt: job.datePosted, source: { employer: row.companies.map(entry => entry.displayName).join(', ') }
    });
  }
}
