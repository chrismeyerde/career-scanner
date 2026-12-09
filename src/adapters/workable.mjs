import { list, requireHttps, workplace } from './shared.mjs';

export async function workable(company, request, collect) {
  const board = await request(`https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(company.slug)}?details=true`);
  if (typeof board?.name !== 'string' || !board.name.trim() ||
      (company.boardName && board.name.trim() !== company.boardName)) {
    throw new Error('Workable account identity could not be verified');
  }
  for (const job of list(board.jobs)) {
    const location = ({ city, state, country }) => [city, state, country].filter(Boolean).join(', ');
    collect({
      originalId: job.shortcode, title: job.title, department: job.department,
      employmentType: job.employment_type, location: location(job),
      additionalLocations: job.locations?.map(location),
      workplaceType: workplace(job.workplace_type, job.telecommuting), remoteIndicator: job.telecommuting,
      descriptionHtml: job.description, publishedAt: job.published_on,
      postingUrl: requireHttps(job.url ?? job.shortlink), applicationUrl: requireHttps(job.application_url)
    });
  }
}
