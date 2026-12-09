import { list, requireHttps, sectionsHtml, workplace } from './shared.mjs';

// The hosted career page embeds the same public descriptions that it displays
// on each posting. No authenticated API call or page credentials are needed.
function publicPayload(html, key) {
  const pattern = new RegExp(`^\\s*(?:var\\s+)?${key}\\s*=\\s*([^\\r\\n]+);[ \\t]*$`, 'm');
  const match = html.match(pattern);
  if (!match) throw new Error('Public Comeet listing data unavailable');
  try {
    return JSON.parse(match[1]);
  } catch {
    throw new Error('Invalid public Comeet listing data');
  }
}

export async function comeet(company, request, collect) {
  const portal = new URL(requireHttps(company.providerPortal ?? company.careerPageUrl));
  const parts = portal.pathname.split('/').filter(Boolean);
  if (!['www.comeet.com', 'comeet.com'].includes(portal.hostname) ||
      parts[0] !== 'jobs' || !/^[\w-]+$/.test(parts[1] ?? '') ||
      !/^[a-z0-9]{2}\.[a-z0-9]{3}$/i.test(parts[2] ?? '')) {
    throw new Error('Invalid public Comeet board URL');
  }
  const path = '/' + parts.slice(0, 3).join('/');
  const html = await request(portal.origin + path, 'text');
  const board = publicPayload(html, 'COMPANY_DATA');
  if (board?.company_uid !== parts[2] || board.name !== company.boardName ||
      /<link\b[^>]*\brel=["']next["']/i.test(html)) {
    throw new Error('Unverified or paginated Comeet board');
  }
  for (const job of list(publicPayload(html, 'COMPANY_POSITIONS_DATA'))) {
    if (job?.is_internal === true) continue;
    const postingUrl = new URL(requireHttps(job.url_comeet_hosted_page));
    if (job.company_name !== company.boardName || postingUrl.origin !== portal.origin ||
        !postingUrl.pathname.startsWith(path + '/') || postingUrl.pathname.split('/').at(-1) !== job.uid) {
      throw new Error('Comeet posting does not match the public board');
    }
    const detail = sectionsHtml(list(job.custom_fields?.details)
      .filter(field => typeof field?.value === 'string' && field.value.trim())
      .sort((a, b) => a.order - b.order)
      .map(field => ({ title: field.name, text: field.value })));
    if (!detail) throw new Error('Missing published Comeet description');
    const location = job.location ?? {};
    collect({
      originalId: job.uid, title: job.name, department: job.department,
      employmentType: job.employment_type,
      location: location.name ?? [location.city, location.state, location.country].filter(Boolean).join(', '),
      workplaceType: workplace(job.workplace_type), descriptionHtml: detail, postingUrl: postingUrl.href
    });
  }
}
