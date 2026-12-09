import { plain, requireHttps } from './shared.mjs';
import { contentOf, openingTags, sectionOf } from './html.mjs';

export async function htmlToggles(company, request, collect) {
  const portal = new URL(requireHttps(company.providerPortal ?? company.careerPageUrl));
  const html = await request(portal.href, 'text');
  const section = sectionOf(html, { tag: 'section', attribute: 'id', value: company.togglesSection });
  const panels = openingTags(section, 'div').filter(node => node.attributes.itemprop === 'acceptedAnswer');
  const controls = openingTags(section, 'button').filter(node => node.attributes['aria-controls']);
  if (!controls.length || controls.length !== panels.length) throw new Error('Public job toggles and descriptions disagree');
  const seen = new Set();
  for (const control of controls) {
    const id = control.attributes['aria-controls'];
    const panel = panels.find(node => node.attributes.id === id);
    if (!panel || seen.has(id) || panel.attributes['aria-labelledby'] !== control.attributes.id) {
      throw new Error('Missing or repeated public job description panel');
    }
    seen.add(id);
    const link = new URL(portal);
    link.hash = control.attributes.id;
    collect({
      originalId: id, title: plain(contentOf(section, 'button', control)),
      descriptionHtml: contentOf(section, 'div', panel), postingUrl: link.href
    });
  }
}
