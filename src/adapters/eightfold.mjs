import { list, plain, requireHttps, workplace } from './shared.mjs';

export async function eightfold(company, request, collect) {
  const portal = new URL(requireHttps(company.providerPortal ?? company.careerPageUrl));
  if (!portal.hostname.endsWith('.eightfold.ai') || !/^\/careers\/?$/.test(portal.pathname) ||
      !company.domain || portal.searchParams.get('domain') !== company.domain) {
    throw new Error('Invalid Eightfold career portal or tenant domain');
  }

  const search = new URL('/api/pcsx/search', portal);
  search.search = portal.search;
  search.searchParams.delete('pid');
  const postings = new Map();
  const pageSize = 10;
  let total;
  do {
    search.searchParams.set('start', String(postings.size));
    const response = await request(search.href);
    const data = response?.data;
    const page = list(data?.positions);
    total ??= data.count;
    if (response.status !== 200 || !Number.isSafeInteger(total) || total < 1 || total > 10000 ||
        data.count !== total || page.length !== Math.min(pageSize, total - postings.size)) {
      throw new Error('Eightfold listing count or page could not be verified');
    }
    for (const row of page) {
      if (!Number.isSafeInteger(row?.id) || row.id < 1 || postings.has(row.id) ||
          row.positionUrl !== `/careers/job/${row.id}` || !row.name?.trim()) {
        throw new Error('Invalid or repeated Eightfold posting');
      }
      postings.set(row.id, row);
    }
  } while (postings.size < total);

  for (const [id, row] of postings) {
    const endpoint = new URL(`/api/apply/v2/jobs/${id}`, portal);
    endpoint.searchParams.set('domain', company.domain);
    const locale = portal.searchParams.get('hl');
    if (locale) endpoint.searchParams.set('hl', locale);
    const job = await request(endpoint.href);
    const posting = new URL(row.positionUrl, portal);
    if (job?.id !== id || job.isPrivate !== false || job.name?.trim() !== row.name.trim() ||
        job.canonicalPositionUrl !== posting.href || typeof job.job_description !== 'string' ||
        !plain(job.job_description)) {
      throw new Error('Eightfold detail does not match the public listing');
    }
    posting.searchParams.set('domain', company.domain);
    const type = job.work_location_option ?? row.workLocationOption;
    collect({
      originalId: id, title: job.name, department: job.department ?? row.department,
      location: job.location ?? row.locations?.[0], additionalLocations: job.locations ?? row.locations,
      workplaceType: workplace(type === 'remote_local' ? 'remote' : type),
      descriptionHtml: job.job_description, postingUrl: posting.href,
      publishedAt: Number.isSafeInteger(row.postedTs) && row.postedTs > 0 ? new Date(row.postedTs * 1000).toJSON() : null,
      source: { requisitionId: job.ats_job_id ?? row.atsJobId ?? null }
    });
  }
}
