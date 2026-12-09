import { list, plain, sectionsHtml, workplace } from './shared.mjs';

export async function lever(company, request, collect) {
  const host = company.region === 'eu' ? 'api.eu.lever.co' : 'api.lever.co';
  const board = encodeURIComponent(company.slug);
  const size = 100;
  for (let skip = 0; skip < 100000; skip += size) {
    const jobs = list(await request(`https://${host}/v0/postings/${board}?mode=json&limit=${size}&skip=${skip}`));
    if (jobs.length > size) throw new Error('Invalid Lever page size');
    for (const job of jobs) {
      const categories = job.categories ?? {};
      const html = sectionsHtml([
        { text: job.description ?? '' },
        ...(job.lists ?? []).map(item => ({ title: item.text, text: item.content })),
        { text: job.additional ?? '' },
        { text: job.salaryDescription ?? '' }
      ]);
      const range = job.salaryRange;
      collect({
        originalId: job.id, title: job.text, department: categories.department,
        team: categories.team, employmentType: categories.commitment, location: categories.location,
        additionalLocations: categories.allLocations, workplaceType: workplace(job.workplaceType),
        descriptionHtml: html.trim() ? html : null,
        descriptionText: [job.descriptionPlain ?? plain(job.description ?? ''),
          ...(job.lists ?? []).map(item => [item.text, plain(item.content)].filter(Boolean).join('\n')),
          job.additionalPlain ?? plain(job.additional ?? ''),
          job.salaryDescriptionPlain ?? plain(job.salaryDescription ?? '')].filter(Boolean).join('\n\n'),
        postingUrl: job.hostedUrl, applicationUrl: job.applyUrl,
        compensation: range || job.salaryDescriptionPlain ? [{
          type: range ? 'salary' : null, currency: range?.currency,
          min: range?.min, max: range?.max, interval: range?.interval,
          description: job.salaryDescriptionPlain ?? (job.salaryDescription ? plain(job.salaryDescription) : null)
        }] : [],
        source: { workplaceType: job.workplaceType ?? null, categories }
      });
    }
    if (jobs.length < size) return;
  }
  throw new Error('Lever pagination limit reached');
}
