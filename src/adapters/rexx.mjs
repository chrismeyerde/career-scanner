import { decode, requireHttps } from './shared.mjs';
import { children, value, xmlRoot } from './xml.mjs';

function postingId(url, origin) {
  const page = new URL(url, origin);
  return page.origin === origin ? page.pathname.match(/-[a-z]{2}-j(\d+)\.html$/i)?.[1] : undefined;
}

export async function rexx(company, request, collect) {
  const portal = new URL(requireHttps(company.providerPortal ?? company.careerPageUrl));
  const endpoint = new URL(requireHttps(company.endpoint));
  if (endpoint.origin !== portal.origin) throw new Error('Rexx feed and listing must share an origin');
  const html = await request(portal.href, 'text');
  const hrefs = [...html.matchAll(/\bhref=["']([^"']+)["']/gi)].map(match => decode(match[1]));
  if (!hrefs.some(href => new URL(href, portal).href === endpoint.href)) {
    throw new Error('Rexx board no longer advertises the configured feed');
  }
  const visible = new Set(hrefs.map(href => postingId(href, portal.origin)).filter(Boolean));
  const root = xmlRoot(await request(endpoint.href, 'text'), 'feed');
  if (root.attributes.xmlns !== 'http://www.w3.org/2005/Atom' ||
      (company.boardName && value(root, 'title') !== company.boardName) ||
      children(root, 'link').some(node => node.attributes.rel === 'next')) {
    throw new Error('Rexx feed could not be verified as complete');
  }

  const postings = new Map();
  for (const entry of children(root, 'entry')) {
    const link = children(entry, 'link').find(node => !node.attributes.rel || node.attributes.rel === 'alternate');
    const url = requireHttps(link?.attributes.href);
    const id = postingId(url, portal.origin);
    if (!id || !visible.has(id) || postings.has(id)) throw new Error('Rexx job feed and public board disagree');
    postings.set(id, url);
  }
  if (!postings.size || postings.size !== visible.size) throw new Error('Rexx job feed and public board disagree');

  for (const [id, url] of postings) {
    const detail = await request(url, 'text');
    const scripts = [...detail.matchAll(/<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
    const parsed = scripts.map(([, body]) => {
      try { return JSON.parse(body); } catch { return null; }
    });
    const job = parsed.find(item => item?.['@type'] === 'JobPosting');
    if (!job || !job.hiringOrganization?.name?.toLowerCase().includes(company.name.toLowerCase())) {
      throw new Error('Public Rexx job detail or employer could not be verified');
    }
    const addresses = [job.jobLocation].flat().map(item => item?.address).filter(Boolean);
    const locations = addresses.map(address => [address.addressLocality, address.addressRegion, address.addressCountry]
      .filter(part => typeof part === 'string').join(', '));
    collect({
      originalId: id, title: job.title, location: locations[0], additionalLocations: locations.slice(1),
      employmentType: [job.employmentType].flat().filter(part => typeof part === 'string').join(', '),
      descriptionHtml: job.description, publishedAt: job.datePosted, postingUrl: url
    });
  }
}
