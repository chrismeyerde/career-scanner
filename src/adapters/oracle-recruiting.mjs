import { setTimeout as delay } from 'node:timers/promises';
import { list, requireHttps, sectionsHtml, workplace } from './shared.mjs';

export async function oracleRecruiting(company, request, collect) {
  const portal = new URL(requireHttps(company.providerPortal ?? company.careerPageUrl));
  const path = portal.pathname.match(/^\/hcmUI\/CandidateExperience\/[\w-]+\/sites\/[\w-]+/i)?.[0];
  const site = path?.split('/').at(-1);
  if (!site || !portal.hostname.endsWith('.oraclecloud.com')) throw new Error('Invalid public Oracle career site');

  const read = async (resource, finder, expand) => {
    const url = new URL('/hcmRestApi/resources/latest/' + resource, portal.origin);
    url.search = new URLSearchParams({ onlyData: 'true', finder, expand });
    const data = await request(url.href);
    const items = list(data?.items);
    if (items.length !== 1) throw new Error('Unexpected public Oracle response envelope');
    return items[0];
  };

  const limit = 200;
  let total;
  const tolerance = company.oracleAllowOneMissing ? 1 : 0;
  const getListing = async sort => {
    const rows = new Map();
    for (let offset = 0; total === undefined || offset < total; offset += limit) {
      const page = await read('recruitingCEJobRequisitions',
        `findReqs;siteNumber=${site},limit=${limit},offset=${offset},sortBy=${sort}`,
        'requisitionList.secondaryLocations');
      const postings = list(page?.requisitionList);
      total ??= page.TotalJobsCount;
      const expected = Math.min(limit, total - offset);
      if (page.SiteNumber !== site || Number(page.Offset) !== offset || !Number.isSafeInteger(total) ||
          total < 1 || total > 10000 || page.TotalJobsCount !== total ||
          postings.length > expected || postings.length < expected - tolerance) {
        throw new Error('Incomplete or unverified Oracle listing');
      }
      for (const row of postings) {
        const id = String(row?.Id ?? '');
        if (!/^[\w-]+$/.test(id) || rows.has(id)) throw new Error('Invalid or repeated Oracle posting ID');
        rows.set(id, row);
      }
    }
    if (!rows.size || total - rows.size > tolerance) throw new Error('Incomplete or unverified Oracle listing');
    return rows;
  };
  const rows = await getListing('POSTING_DATES_ASC');
  const shortfall = total - rows.size;
  if (shortfall) {
    const reverse = await getListing('POSTING_DATES_DESC');
    if (reverse.size !== rows.size || [...rows].some(([id, row]) => reverse.get(id)?.Title !== row.Title)) {
      throw new Error('Oracle listing discrepancy could not be independently reproduced');
    }
  }

  const entries = [...rows];
  let unpublished = 0;
  for (let index = 0; index < entries.length; index += 4) {
    if (index) await delay(250);
    const batch = await Promise.allSettled(entries.slice(index, index + 4).map(async ([id, row]) => {
      const job = await read('recruitingCEJobRequisitionDetails', `ById;Id="${id}",siteNumber=${site}`, 'all');
      if (String(job?.Id) !== id || job.Title !== row.Title) {
        throw new Error('Oracle detail does not match the public listing');
      }
      const sections = [
        { text: job.ExternalDescriptionStr },
        { title: 'Responsibilities', text: job.ExternalResponsibilitiesStr },
        { title: 'Qualifications', text: job.ExternalQualificationsStr }
      ].filter(section => typeof section.text === 'string' && section.text.trim());
      if (!sections.length) {
        const fields = ['ExternalDescriptionStr', 'ExternalResponsibilitiesStr', 'ExternalQualificationsStr'];
        if (company.oracleSkipUnpublishedDescriptions &&
            fields.every(key => Object.hasOwn(job, key) && (job[key] === null || typeof job[key] === 'string')) &&
            !job.ShortDescriptionStr?.trim() && !row.ShortDescriptionStr?.trim()) return null;
        throw new Error('Missing public Oracle job description');
      }
      return {
        originalId: id, title: job.Title, department: job.Department ?? row.Department,
        employmentType: job.ContractType ?? job.JobSchedule, location: job.PrimaryLocation ?? row.PrimaryLocation,
        workplaceType: workplace(job.WorkplaceType), descriptionHtml: sectionsHtml(sections),
        publishedAt: job.ExternalPostedStartDate ?? row.PostedDate,
        postingUrl: `${portal.origin}${path}/job/${encodeURIComponent(id)}`
      };
    }));
    for (const item of batch) {
      if (item.status === 'rejected') throw item.reason;
      if (item.value) collect(item.value);
      else unpublished++;
    }
  }
  if (unpublished === rows.size) throw new Error('Oracle did not expose any public job descriptions');
  if (shortfall || unpublished) return {
    preserveMissing: true, advertisedJobs: total, unpublishedDescriptions: unpublished,
    warning: [
      shortfall ? 'Oracle reported one more job than both listing orders returned' : null,
      unpublished ? `${unpublished} public job details did not publish a description` : null,
      'absent jobs were preserved'
    ].filter(Boolean).join('; ')
  };
}
