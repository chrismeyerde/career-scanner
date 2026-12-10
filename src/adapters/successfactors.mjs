import { plain, requireHttps } from './shared.mjs';
import { contentOf, openingTags } from './html.mjs';

export async function successfactors(company, request, collect) {
  const portal = new URL(requireHttps(company.providerPortal ?? company.careerPageUrl));
  const locale = portal.searchParams.get('locale');
  const jobs = new Map();
  let total, lastPage, page = portal;
  for (let index = 1; page; index++) {
    if (index > 100) throw new Error('Public SuccessFactors search exceeds the supported page limit');
    const html = await request(page.href, 'text');
    const table = openingTags(html, 'table').filter(node => node.attributes.id === 'searchresults');
    if (table.length !== 1) throw new Error('Public SuccessFactors search table was not found');
    const range = table[0].attributes['aria-label']?.match(/Seite (\d+) von (\d+), Ergebnisse (\d+) bis (\d+) von (\d+)/i);
    const [pageNo, pages, first, last, expected] = (range?.slice(1) ?? []).map(Number);
    total ??= expected;
    lastPage ??= pages;
    if (!Number.isSafeInteger(total) || total < 1 || expected !== total || pages !== lastPage ||
        pageNo !== index || first !== jobs.size + 1 || last < first || last > total) {
      throw new Error('Public SuccessFactors result count or range changed');
    }
    const section = contentOf(html, 'table', table[0]);
    const links = openingTags(section, 'a').filter(node =>
      node.attributes.class?.split(/\s+/).includes('jobTitle-link') && node.attributes.href);
    const posted = new Map();
    for (const link of links) {
      const url = new URL(requireHttps(new URL(link.attributes.href, portal)));
      const id = url.pathname.match(/\/job\/.+\/(\d+)\/?$/)?.[1];
      if (!id || url.origin !== portal.origin || (posted.has(id) && posted.get(id).url !== url.href)) {
        throw new Error('Invalid public SuccessFactors posting link');
      }
      const title = plain(contentOf(section, 'a', link));
      const posting = posted.get(id) ?? { url: url.href, titles: new Set() };
      if (title) posting.titles.add(title);
      posted.set(id, posting);
    }
    if (posted.size !== last - first + 1) throw new Error('Public SuccessFactors result table is incomplete');
    for (const [id, url] of posted) {
      if (jobs.has(id)) throw new Error('Repeated public SuccessFactors posting ID');
      jobs.set(id, url);
    }
    const nextLinks = new Set(openingTags(html, 'a').filter(node => node.attributes.title === `Seite ${index + 1}`)
      .map(node => new URL(node.attributes.href, page))
      .filter(url => url.origin === portal.origin && url.pathname === portal.pathname &&
        Number(url.searchParams.get('startrow')) === last).map(url => {
        if (locale) url.searchParams.set('locale', locale);
        return url.href;
      }));
    if (nextLinks.size !== (index < lastPage ? 1 : 0) || (index === lastPage && jobs.size !== total)) {
      throw new Error('Public SuccessFactors search pagination is incomplete');
    }
    page = nextLinks.size ? new URL([...nextLinks][0]) : null;
  }

  for (const [id, { url, titles }] of jobs) {
    const html = await request(url, 'text');
    const names = new Set(openingTags(html, 'h1').map(node => plain(contentOf(html, 'h1', node))).filter(Boolean));
    const matching = [...names].filter(name => titles.has(name));
    const title = matching.length === 1 ? matching[0] : names.size === 1 ? [...names][0] : null;
    const descriptions = openingTags(html, 'span').filter(node => node.attributes.itemprop === 'description')
      .map(node => contentOf(html, 'span', node));
    const texts = new Set(descriptions.map(plain).filter(Boolean));
    const metas = openingTags(html, 'meta');
    const employer = metas.find(node => node.attributes.itemprop === 'hiringOrganization')?.attributes.content;
    if (!title || texts.size !== 1 || !employer ||
        !employer.toLowerCase().startsWith(company.name.toLowerCase())) {
      throw new Error('Public SuccessFactors posting description or employer could not be verified');
    }
    const addresses = metas.filter(node => node.attributes.itemprop === 'streetAddress').map(node => node.attributes.content);
    collect({
      originalId: id, title, descriptionHtml: descriptions.find(value => plain(value)), postingUrl: url,
      location: addresses[0], additionalLocations: addresses.slice(1),
      publishedAt: metas.find(node => node.attributes.itemprop === 'datePosted')?.attributes.content,
      source: { employer }
    });
  }
}
