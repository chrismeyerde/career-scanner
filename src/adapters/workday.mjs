import { list, requireHttps, workplace } from './shared.mjs';

function workdayBoard(value) {
  const url = new URL(requireHttps(value));
  const tenant = url.hostname.match(/^([a-z0-9-]+)\.wd\d+\.myworkdayjobs\.com$/i)?.[1];
  const parts = url.pathname.split('/').filter(Boolean);
  if (/^[a-z]{2}-[a-z]{2}$/i.test(parts[0] ?? '')) parts.shift();
  const site = parts[0];
  if (!tenant || !/^[a-z0-9_-]+$/i.test(site ?? '')) throw new Error('Invalid Workday board URL');
  return {
    api: `${url.origin}/wday/cxs/${tenant}/${site}`,
    portal: `${url.origin}/${site}`
  };
}

export async function workday(company, request, collect) {
  const { api, portal } = workdayBoard(company.providerPortal ?? company.careerPageUrl);
  const limit = 20;
  const postings = new Map();
  let total;
  do {
    const response = await request(`${api}/jobs`, 'json', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ limit, offset: postings.size, searchText: '', appliedFacets: {} })
    });
    const page = list(response?.jobPostings);
    total ??= response.total;
    if (!Number.isSafeInteger(total) || total < 0 || total > 10000 || response.total !== total ||
        page.length !== Math.min(limit, total - postings.size)) {
      throw new Error('Incomplete Workday page or listing total changed');
    }
    for (const row of page) {
      const path = row?.externalPath;
      if (typeof path !== 'string' || !/^\/job\/[^?#\\\x00-\x1f]+$/.test(path) ||
          /(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i.test(path) || postings.has(path)) {
        throw new Error('Invalid or repeated Workday posting path');
      }
      postings.set(path, row);
    }
  } while (postings.size < total);

  for (const [path, row] of postings) {
    const response = await request(`${api}${path}`);
    const job = response?.jobPostingInfo;
    if (!job || !job.jobReqId || typeof job.title !== 'string' || job.title.trim() !== row.title?.trim()) {
      throw new Error('Workday detail does not match listing');
    }
    collect({
      originalId: job.jobReqId, title: job.title, location: job.location ?? row.locationsText,
      additionalLocations: job.additionalLocations, employmentType: job.timeType,
      workplaceType: workplace(job.remoteType), descriptionHtml: job.jobDescription,
      postingUrl: `${portal}${path}`,
      source: { postedOn: job.postedOn ?? row.postedOn ?? null, startDate: job.startDate ?? null }
    });
  }
}
