import { plain, requireHttps } from './shared.mjs';
import { contentOf, matchesAttributes, openingTags, sectionOf, structuredJob } from './html.mjs';

export async function htmlBoard(company, request, collect) {
  const config = company.htmlBoard;
  if (!config?.section?.attribute || !config?.item?.tag || !config?.linkPrefix?.startsWith('/')) {
    throw new Error('Missing public HTML board configuration');
  }
  const portal = new URL(requireHttps(company.providerPortal ?? company.careerPageUrl));
  const links = new Map();
  const pages = new Set();
  let total, page = portal;
  while (page) {
    if (pages.has(page.href) || pages.size >= 100) throw new Error('Repeated or excessive public HTML listing pagination');
    pages.add(page.href);
    const html = await request(page.href, 'text');
    const section = sectionOf(html, config.section);
    const items = openingTags(section, config.item.tag)
      .filter(node => matchesAttributes(node.attributes, config.item.attribute, config.item.value));
    if (!items.length) throw new Error('Public HTML listing is empty or changed format');
    for (const item of items) {
      const href = item.attributes[config.item.urlAttribute ?? 'href'];
      if (!href) throw new Error('Missing public job detail link');
      const url = new URL(requireHttps(new URL(href, portal)));
      if (url.origin !== portal.origin || !url.pathname.startsWith(config.linkPrefix)) {
        throw new Error('Unexpected public job detail link');
      }
      url.hash = '';
      if (links.has(url.href)) throw new Error('Repeated posting on public HTML listing');
      links.set(url.href, url);
    }
    const nextLinks = new Set(openingTags(html, 'a').filter(node =>
      node.attributes.rel?.split(/\s+/).includes('next') && node.attributes.href)
      .map(node => new URL(node.attributes.href, page))
      .filter(url => url.origin === portal.origin && url.pathname === portal.pathname)
      .map(url => url.href));
    if (nextLinks.size > 1 || (nextLinks.size && !config.countClass)) throw new Error('Unverified public HTML pagination');
    if (config.singleCount) {
      const count = plain(sectionOf(html, config.singleCount));
      if (!/^\d+$/.test(count) || Number(count) !== links.size) throw new Error('Public HTML listing count changed');
    }
    if (config.countClass) {
      const display = plain(sectionOf(html, { tag: 'div', attribute: 'class', value: config.countClass }));
      const range = display.match(/Displaying\s+([\d,]+)\s*[-–]\s*([\d,]+)\s+of\s+([\d,]+)\s+in total/i);
      const [first, last, expected] = (range?.slice(1) ?? []).map(number => Number(number.replaceAll(',', '')));
      total ??= expected;
      if (!Number.isSafeInteger(total) || total < 1 || expected !== total ||
          first !== links.size - items.length + 1 || last !== links.size ||
          (links.size < total) !== Boolean(nextLinks.size)) throw new Error('Public HTML listing count or range changed');
    }
    page = nextLinks.size ? new URL([...nextLinks][0]) : null;
  }

  for (const url of links.values()) {
    const html = await request(url.href, 'text');
    let job;
    let applicationUrl;
    if (config.detailSection) {
      if (config.application) {
        const { baseUrl, postingParam, applicationParam } = config.application;
        const expected = new URL(requireHttps(baseUrl));
        const expectedId = url.searchParams.get(postingParam);
        const valid = openingTags(html, 'a').filter(node => node.attributes.href?.startsWith('https://'))
          .map(node => new URL(node.attributes.href))
          .filter(link => link.origin === expected.origin && link.pathname === expected.pathname &&
            expectedId && link.searchParams.get(applicationParam) === expectedId)
          .map(link => link.href);
        if (new Set(valid).size !== 1) throw new Error('Public application link does not match the posting ID');
        applicationUrl = requireHttps(valid[0]);
      } else {
        const site = openingTags(html, 'meta').find(node => node.attributes.property === 'og:site_name');
        if (site?.attributes.content !== company.name) throw new Error('Public job page employer could not be verified');
      }
      const heading = openingTags(html, 'h1');
      if (heading.length !== 1) throw new Error('Expected one public posting title');
      job = { title: plain(contentOf(html, 'h1', heading[0])), description: sectionOf(html, config.detailSection) };
      if (config.subtitleClass) {
        const subtitle = openingTags(job.description, 'h2').find(node => matchesAttributes(node.attributes, 'class', config.subtitleClass));
        if (subtitle) job.title += ' ' + plain(contentOf(job.description, 'h2', subtitle));
      }
    } else {
      job = structuredJob(html);
      if (job.hiringOrganization?.name?.trim().toLowerCase() !== company.name.toLowerCase()) {
        throw new Error('Structured job employer does not match the public board');
      }
    }
    const addresses = [job.jobLocation].flat().map(item => item?.address).filter(Boolean);
    const locations = addresses.map(address => [address.addressLocality, address.addressRegion, address.addressCountry]
      .filter(part => typeof part === 'string').join(', '));
    collect({
      originalId: job.identifier?.value ?? (config.application && url.searchParams.get(config.application.postingParam)) ??
        url.pathname + url.search,
      title: job.title, descriptionHtml: job.description, postingUrl: url.href, applicationUrl,
      location: locations[0], additionalLocations: locations.slice(1),
      employmentType: [job.employmentType].flat().filter(part => typeof part === 'string').join(', '),
      workplaceType: job.jobLocationType === 'TELECOMMUTE' ? 'remote' : 'unknown',
      publishedAt: job.datePosted
    });
  }
}
