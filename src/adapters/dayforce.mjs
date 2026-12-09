import { list, requireHttps, workplace } from './shared.mjs';

export async function dayforce(company, request, collect) {
  const portal = new URL(requireHttps(company.providerPortal ?? company.careerPageUrl));
  const parts = portal.pathname.split('/').filter(Boolean);
  const namespace = parts.at(-2);
  const board = parts.at(-1);
  const culture = parts.find(part => /^[a-z]{2}-[A-Z]{2}$/.test(part)) ?? 'en-US';
  if (portal.hostname !== 'jobs.dayforcehcm.com' || !/^[\w-]+$/.test(namespace ?? '') ||
      !/^[\w-]+$/.test(board ?? '')) throw new Error('Invalid public Dayforce portal');

  const { data: session, headers } = await request(portal.origin + '/api/auth/csrf', 'json-with-headers');
  const cookies = headers.getSetCookie().filter(item => item.startsWith('__Host-next-auth.csrf-token='));
  if (!session?.csrfToken || cookies.length !== 1) throw new Error('Dayforce public session unavailable');
  const api = `${portal.origin}/api/geo/${namespace}/jobposting`;
  const postings = new Map();
  let total;
  do {
    const paginationStart = postings.size;
    const search = await request(api + '/search', 'json', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json', 'X-CSRF-TOKEN': session.csrfToken, Cookie: cookies[0].split(';')[0]
      },
      body: JSON.stringify({ clientNamespace: namespace, jobBoardCode: board, cultureCode: culture, paginationStart })
    });
    const page = list(search?.jobPostings);
    total ??= search.maxCount;
    if (!Number.isSafeInteger(total) || total < 1 || total > 10000 || search.maxCount !== total ||
        page.length !== Math.min(25, total - paginationStart)) throw new Error('Incomplete or unverified Dayforce listing');
    for (const row of page) {
      if (row?.clientNamespace !== namespace || !Number.isSafeInteger(row.jobPostingId) ||
          !Number.isSafeInteger(row.jobBoardId) || postings.has(row.jobPostingId)) {
        throw new Error('Invalid or repeated Dayforce posting ID');
      }
      postings.set(row.jobPostingId, row);
    }
  } while (postings.size < total);

  for (const [id, row] of postings) {
    const job = await request(`${api}/${namespace}/${culture}/${row.jobBoardId}/${id}`);
    const content = job?.jobPostingContent;
    if (job?.jobPostingId !== id || job.jobTitle !== row.jobTitle || job.isInternal === true || !content) {
      throw new Error('Dayforce detail does not match the public listing');
    }
    const description = [content.jobDescriptionHeader, content.jobDescription, content.jobDescriptionFooter]
      .filter(value => typeof value === 'string' && value.trim()).join('\n');
    const locations = (job.postingLocations ?? row.postingLocations ?? []).map(item => item.formattedAddress);
    collect({
      originalId: id, title: job.jobTitle, location: locations[0], additionalLocations: locations.slice(1),
      workplaceType: workplace(null, job.hasVirtualLocation), descriptionHtml: description,
      publishedAt: job.postingStartTimestampUTC,
      postingUrl: `${portal.origin}/${culture}/${namespace}/${board}/jobs/${id}`
    });
  }
}
