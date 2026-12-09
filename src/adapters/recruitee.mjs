import { requireHttps, workplace } from './shared.mjs';
import { children, value, xmlRows } from './xml.mjs';

export async function recruitee(company, request, collect) {
  const host = `${company.slug}.recruitee.com`;
  const xml = await request(`https://${host}/api/feeds/offers.xml`, 'text');
  for (const offer of xmlRows(xml, 'offers', 'offer')) {
    const name = value(offer, 'company_name');
    if (!name || (company.boardName && name !== company.boardName)) {
      throw new Error('Recruitee feed company identity could not be verified');
    }
    const postingUrl = requireHttps(value(offer, 'careers_url'));
    const applicationUrl = requireHttps(value(offer, 'apply_url'));
    const description = value(offer, 'description');
    if (!description) throw new Error('Missing Recruitee offer description');
    const remote = value(offer, 'remote');
    const type = value(offer, 'hybrid') === 'true' ? 'hybrid' :
      remote === 'true' ? 'remote' : value(offer, 'on_site') === 'true' ? 'onsite' : null;
    const requirements = value(offer, 'requirements');
    const mediaDescription = /<(?:iframe|img|video)\b[^>]*\bsrc\s*=\s*["'](?:https:)?\/\/[^\s"'>]+/i.test(description);
    const locations = children(offer, 'location').map(location =>
      [value(location, 'city'), value(location, 'country')].filter(Boolean).join(', ')).filter(Boolean);
    collect({
      originalId: value(offer, 'id'), title: value(offer, 'title'), department: value(offer, 'department'),
      employmentType: value(offer, 'employment_type_code'), location: locations[0],
      additionalLocations: locations.slice(1), workplaceType: workplace(type),
      remoteIndicator: remote === null ? null : remote === 'true',
      mediaDescription,
      descriptionHtml: requirements ? `${description}\n<h2>Requirements</h2>\n${requirements}` : description,
      postingUrl, applicationUrl, publishedAt: value(offer, 'published_at')
    });
  }
}
