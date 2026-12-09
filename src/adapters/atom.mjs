import { requireHttps } from './shared.mjs';
import { children, value, xmlRoot } from './xml.mjs';

export async function atom(company, request, collect) {
  const feed = xmlRoot(await request(company.endpoint, 'text'), 'feed');
  if (feed.attributes.xmlns !== 'http://www.w3.org/2005/Atom' ||
      value(feed, 'title') !== company.boardName ||
      children(feed, 'link').some(node => node.attributes.rel === 'next')) {
    throw new Error('Unverified or paginated Atom vacancy feed');
  }
  for (const entry of children(feed, 'entry')) {
    const links = children(entry, 'link');
    const page = links.find(node => !node.attributes.rel || node.attributes.rel === 'alternate');
    const content = children(entry, 'content')[0];
    if (!content || content.children.length || content.attributes.src || !content.text.trim()) {
      throw new Error('Missing inline Atom vacancy description');
    }
    const html = content.attributes.type === 'html';
    collect({
      originalId: value(entry, 'id'), title: value(entry, 'title'),
      descriptionHtml: html ? content.text : null, descriptionText: html ? null : content.text,
      publishedAt: value(entry, 'published'), postingUrl: requireHttps(page?.attributes.href),
      source: { updatedAt: value(entry, 'updated') }
    });
  }
}
