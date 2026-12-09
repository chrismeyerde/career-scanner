import { list, sectionsHtml, workplace } from './shared.mjs';

export async function smartrecruiters(company, request, collect) {
  const base = `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(company.slug)}/postings`;
  let expected;
  for (let offset = 0; offset < 100000;) {
    const page = await request(`${base}?limit=100&offset=${offset}`);
    const jobs = list(page?.content);
    expected ??= page.totalFound;
    if (!Number.isSafeInteger(expected) || expected < 0 || expected !== page.totalFound ||
        page.offset !== offset || jobs.length > 100 || jobs.length + offset > expected ||
        (!jobs.length && offset < expected)) {
      throw new Error('Incomplete SmartRecruiters job list');
    }
    for (const item of jobs) {
      if (typeof item?.id !== 'string' || !item.id) throw new Error('Missing SmartRecruiters posting ID');
      const job = await request(`${base}/${encodeURIComponent(item.id)}`);
      if (job?.id !== item.id || !job.jobAd?.sections) throw new Error('Invalid SmartRecruiters posting detail');
      const location = job.location ?? item.location ?? {};
      const sections = Object.values(job.jobAd.sections).filter(Boolean);
      collect({
        originalId: item.id, title: job.name, department: job.department?.label,
        employmentType: job.typeOfEmployment?.label,
        location: location.fullLocation || [location.city, location.region, location.country].filter(Boolean).join(', '),
        workplaceType: workplace(location.workplaceType ?? job.workplaceType, location.remote),
        remoteIndicator: location.remote,
        descriptionHtml: sectionsHtml(sections), publishedAt: job.releasedDate ?? item.releasedDate,
        postingUrl: job.postingUrl ?? `https://jobs.smartrecruiters.com/${encodeURIComponent(company.slug)}/${encodeURIComponent(item.id)}`,
        applicationUrl: job.applyUrl,
        source: { location, additionalLocations: job.additionalLocations ?? null }
      });
    }
    offset += jobs.length;
    if (offset === expected) return;
  }
  throw new Error('SmartRecruiters pagination limit reached');
}
