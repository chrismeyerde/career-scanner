import { sectionsHtml } from './shared.mjs';
import { children, value, xmlRows } from './xml.mjs';

const amount = text => text && /^\d+(?:\.\d+)?$/.test(text) ? Number(text) : null;

export async function personio(company, request, collect) {
  const base = `https://${company.slug}.jobs.personio.${company.region ?? 'de'}`;
  const endpoint = company.endpoint ?? `${base}/xml?language=${company.language ?? 'en'}`;
  const origin = new URL(endpoint).origin;
  for (const job of xmlRows(await request(endpoint, 'text'), 'workzag-jobs', 'position')) {
    const id = value(job, 'id');
    if (!/^\d+$/.test(id ?? '')) throw new Error('Invalid Personio position ID');
    const sections = children(job, 'jobDescriptions').flatMap(node => children(node, 'jobDescription'));
    const postingUrl = `${origin}/job/${id}`;
    collect({
      originalId: id, title: value(job, 'name'), department: value(job, 'department'),
      employmentType: value(job, 'employmentType'), location: value(job, 'office'),
      additionalLocations: children(job, 'additionalOffices').flatMap(node => children(node, 'office').map(office => office.text.trim())),
      descriptionHtml: sectionsHtml(sections.map(section => ({
        title: value(section, 'name'), text: value(section, 'value') ?? ''
      }))),
      postingUrl, applicationUrl: `${postingUrl}?display=en#apply`,
      compensation: children(job, 'salaryInformation').map(salary => ({
        type: 'salary', currency: value(salary, 'currencyCode'),
        min: amount(value(salary, 'min')), max: amount(value(salary, 'max')),
        interval: value(salary, 'type'), description: value(salary, 'description')
      })),
      source: {
        createdAt: value(job, 'createdAt'), schedule: value(job, 'schedule'),
        recruitingCategory: value(job, 'recruitingCategory')
      }
    });
  }
}
