import { decode, sectionsHtml } from './shared.mjs';

// The public feed uses elements, text and CDATA. Reject unfamiliar markup and
// malformed documents before treating an empty feed as a complete snapshot.
function parseFeed(xml) {
  const root = { children: [], text: '' };
  const stack = [root];
  const tokens = /<!--[^]*?-->|<\?xml\s+[^]*?\?>|<!\[CDATA\[([^]*?)\]\]>|<(\/)?([\w-]+)(\s*\/?)>|([^<]+)/gy;
  let offset = 0;
  while (offset < xml.length) {
    const token = tokens.exec(xml);
    if (!token) throw new Error('Invalid Personio XML feed');
    offset = tokens.lastIndex;
    const [, cdata, closing, name, suffix, text] = token;
    const parent = stack.at(-1);
    if (name && closing) {
      if (parent.name !== name || suffix.includes('/')) throw new Error('Unbalanced Personio XML feed');
      stack.pop();
    } else if (name) {
      const node = { name, children: [], text: '' };
      parent.children.push(node);
      if (!suffix.includes('/')) stack.push(node);
    } else if (cdata !== undefined || text !== undefined) {
      parent.text += cdata ?? decode(text);
    }
  }
  const feed = root.children[0];
  if (stack.length !== 1 || root.text.trim() || root.children.length !== 1 ||
      feed.name !== 'workzag-jobs' || feed.text.trim() || feed.children.some(node => node.name !== 'position')) {
    throw new Error('Invalid Personio job list');
  }
  return feed.children;
}

const children = (node, name) => node.children.filter(child => child.name === name);
const value = (node, name) => children(node, name)[0]?.text.trim() || null;
const amount = text => text && /^\d+(?:\.\d+)?$/.test(text) ? Number(text) : null;

export async function personio(company, request, collect) {
  const base = `https://${company.slug}.jobs.personio.${company.region ?? 'de'}`;
  const endpoint = company.endpoint ?? `${base}/xml?language=${company.language ?? 'en'}`;
  const origin = new URL(endpoint).origin;
  for (const job of parseFeed(await request(endpoint, 'text'))) {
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
