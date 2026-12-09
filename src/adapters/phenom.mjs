import { setTimeout as delay } from 'node:timers/promises';
import { list, requireHttps, workplace } from './shared.mjs';

export async function phenom(company, request, collect) {
  const portal = new URL(requireHttps(company.providerPortal ?? company.careerPageUrl));
  const [country, language] = portal.pathname.split('/').filter(Boolean);
  if (!/^(?:global|[a-z]{2})$/.test(country ?? '') || !/^[a-z]{2}$/.test(language ?? '')) {
    throw new Error('Phenom career portal must specify country and language');
  }
  const refNum = company.slug;
  const widget = async fields => request(portal.origin + '/widgets', 'json', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      refNum, country, lang: `${language}_${country}`, siteType: 'external', deviceType: 'desktop', ...fields
    })
  });

  const positions = new Map();
  const pageSize = 500;
  let total;
  do {
    const size = total === undefined ? pageSize : Math.min(pageSize, total - positions.size);
    const { refineSearch: result } = await widget({
      pageName: 'search-results', ddoKey: 'refineSearch', jobs: true, global: true,
      keywords: '', selected_fields: {}, sort: { order: 'asc', field: 'dateCreated' },
      from: positions.size, size
    });
    const page = list(result?.data?.jobs);
    total ??= result.totalHits;
    if (result.status !== 200 || !Number.isSafeInteger(total) || total < 1 || total > 10000 ||
        result.totalHits !== total || page.length !== Math.min(size, total - positions.size)) {
      throw new Error('Phenom source is empty, changed total, or returned an incomplete page');
    }
    for (const row of page) {
      if (typeof row?.jobSeqNo !== 'string' || !row.jobSeqNo.startsWith(refNum) ||
          !/^[a-z0-9_-]+$/i.test(row.jobSeqNo) || positions.has(row.jobSeqNo)) {
        throw new Error('Invalid or repeated Phenom job identifier');
      }
      positions.set(row.jobSeqNo, row);
    }
  } while (positions.size < total);

  const entries = [...positions];
  const batchSize = 4;
  for (let index = 0; index < entries.length; index += batchSize) {
    if (index) await delay(250);
    const batch = await Promise.allSettled(entries.slice(index, index + batchSize).map(async ([id, row]) => {
      const { jobDetail } = await widget({ pageName: 'job', ddoKey: 'jobDetail', jobSeqNo: id });
      const job = jobDetail?.data?.job;
      if (jobDetail?.status !== 200 || jobDetail.hits !== 1 || job?.jobSeqNo !== id || job.refNum !== refNum ||
          job.title !== row.title || job.confidential === true || job.confidentialJobReq === true) {
        throw new Error('Phenom job detail does not match the public listing');
      }
      const applyUrl = job.applyUrl ?? row.applyUrl;
      return {
        originalId: id, title: job.title, department: job.department ?? row.department,
        employmentType: job.type ?? row.type, location: job.location ?? row.location,
        additionalLocations: Array.isArray(row.multi_location) ? row.multi_location : [],
        workplaceType: workplace(job.RemoteType, job.isRemote), descriptionHtml: job.description,
        postingUrl: `${portal.origin}/${country}/${language}/job/${encodeURIComponent(id)}`,
        applicationUrl: applyUrl ? requireHttps(new URL(applyUrl, portal.origin)) : null,
        source: { postedDate: job.postedDate ?? row.postedDate ?? null }
      };
    }));
    for (const item of batch) {
      if (item.status === 'rejected') throw item.reason;
      collect(item.value);
    }
  }
}
