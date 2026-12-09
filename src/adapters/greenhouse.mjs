import { decode, list } from './shared.mjs';

export async function greenhouse(company, request, collect) {
  const board = encodeURIComponent(company.slug);
  const data = await request(`https://boards-api.greenhouse.io/v1/boards/${board}/jobs?content=true&pay_transparency=true`);
  const jobs = list(data?.jobs);
  if (data.meta?.total !== undefined && data.meta.total !== jobs.length) {
    throw new Error('Incomplete Greenhouse job list');
  }
  for (const job of jobs) {
    const ranges = job.pay_input_ranges ?? [];
    collect({
      originalId: job.id, title: job.title,
      department: job.departments?.map(item => item.name).join(', '),
      location: job.location?.name, additionalLocations: job.offices?.map(item => item.location || item.name),
      descriptionHtml: typeof job.content === 'string' ? decode(job.content) : null,
      publishedAt: job.first_published, postingUrl: job.absolute_url,
      compensation: ranges.map(item => ({
        type: item.pay_type, currency: item.currency_type,
        min: item.min_cents == null ? null : item.min_cents / 100,
        max: item.max_cents == null ? null : item.max_cents / 100,
        interval: item.interval, description: item.title
      })),
      source: { metadata: job.metadata ?? null, payRanges: ranges }
    });
  }
}
