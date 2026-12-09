import { list, workplace } from './shared.mjs';

export function normalizeAshby(job) {
  return {
    originalId: job.id ?? job.jobUrl?.match(/\/([\w-]+)\/?$/)?.[1],
    title: job.title, department: job.department, team: job.team,
    employmentType: job.employmentType, location: job.location,
    additionalLocations: job.secondaryLocations?.map(item => item.location),
    workplaceType: workplace(job.workplaceType, job.isRemote),
    remoteIndicator: job.isRemote, descriptionText: job.descriptionPlain,
    descriptionHtml: job.descriptionHtml, publishedAt: job.publishedAt,
    postingUrl: job.jobUrl, applicationUrl: job.applyUrl,
    compensation: (job.compensation?.summaryComponents ?? []).map(item => ({
      type: item.compensationType, currency: item.currencyCode,
      min: item.minValue, max: item.maxValue, interval: item.interval,
      description: item.description
    })),
    source: { compensation: job.compensation ?? null, workplaceType: job.workplaceType ?? null }
  };
}

export async function ashby(company, request, collect) {
  const board = encodeURIComponent(company.slug);
  const data = await request(`https://api.ashbyhq.com/posting-api/job-board/${board}?includeCompensation=true`);
  for (const job of list(data?.jobs)) {
    if (job.isListed !== false) collect(normalizeAshby(job));
  }
}
