import { decode, list, requireHttps, sectionsHtml } from './shared.mjs';

// The public detail page renders percent-encoded strings from literal arrays.
// Parse only the string literals and never execute the page script.
function stringArray(html, start) {
  const match = start.exec(html);
  if (!match) throw new Error('Public Taleo detail fields were not found');
  const tokens = /\s*(?:'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)"|(\]))\s*(,?)/sy;
  const values = [];
  tokens.lastIndex = match.index + match[0].length;
  for (let token; (token = tokens.exec(html));) {
    if (token[3]) return values;
    let value = (token[1] ?? token[2]).replace(/\\(?:u([\da-f]{4})|x([\da-f]{2})|(.))/gi, (_, unicode, hex, char) =>
      unicode || hex ? String.fromCharCode(parseInt(unicode ?? hex, 16)) : ({ n: '\n', r: '\r', t: '\t' }[char] ?? char));
    try { value = decodeURIComponent(value); } catch { /* Literal percent sign. */ }
    values.push(decode(value));
    if (!token[4] && !/^\s*\]/.test(html.slice(tokens.lastIndex))) break;
  }
  throw new Error('Invalid public Taleo detail fields');
}

export async function taleo(company, request, collect) {
  const portal = new URL(requireHttps(company.providerPortal ?? company.careerPageUrl));
  if (!portal.hostname.endsWith('.taleo.net') || !/^\/careersection\/[\w-]+\//i.test(portal.pathname) ||
      !/^\d+$/.test(company.slug ?? '')) throw new Error('Invalid public Taleo portal');
  const search = new URL('jobsearch.ftl?lang=en', portal);
  const html = await request(search.href, 'text');
  const visibleTotal = Number(decode(html).match(/Search Results\s*\(([\d,]+) jobs? found\)/i)?.[1]?.replaceAll(',', ''));
  if (!Number.isSafeInteger(visibleTotal) || visibleTotal < 1) throw new Error('Taleo visible listing total not verified');

  const endpoint = new URL('/careersection/rest/jobboard/searchjobs', portal.origin);
  endpoint.search = new URLSearchParams({ lang: 'en', portal: company.slug });
  const rows = new Map();
  let total, size;
  for (let pageNo = 1; pageNo <= (total === undefined ? 1 : Math.ceil(total / size)); pageNo++) {
    const page = await request(endpoint.href, 'json', {
      method: 'POST', headers: { 'Content-Type': 'application/json', tz: 'GMT+00:00' },
      body: JSON.stringify({
        multilineEnabled: false, sortingSelection: { sortBySelectionParam: '3', ascendingSortingOrder: 'false' },
        fieldData: { fields: { KEYWORD: '', LOCATION: '' }, valid: true },
        filterSelectionParam: { searchFilterSelections: [] },
        advancedSearchFiltersSelectionParam: { searchFilterSelections: [] }, pageNo
      })
    });
    const data = page?.pagingData;
    const postings = list(page?.requisitionList);
    total ??= data?.totalCount;
    size ??= data?.pageSize;
    if (page.careerSectionUnAvailable !== false || data?.currentPageNo !== pageNo ||
        !Number.isSafeInteger(total) || total < visibleTotal || total > 10000 ||
        !Number.isSafeInteger(size) || size < 1 || data.totalCount !== total || data.pageSize !== size ||
        postings.length > size) throw new Error('Incomplete or unverified Taleo listing');
    for (const row of postings) {
      const id = String(row?.jobId ?? '');
      if (!/^\d+$/.test(id) || !/^[\w-]+$/.test(row.contestNo ?? '') || rows.has(id)) {
        throw new Error('Invalid or repeated Taleo posting ID');
      }
      rows.set(id, row);
    }
  }
  if (rows.size !== visibleTotal) throw new Error('Taleo listing count differs from the public career page');

  for (const [id, row] of rows) {
    const url = new URL('jobdetail.ftl', portal);
    url.search = new URLSearchParams({ job: row.contestNo, lang: 'en' });
    const detail = await request(url.href, 'text');
    const labels = stringArray(detail, /descRequisition\s*:\s*\{[^}]*?_hlid\s*:\s*\[/i);
    const values = stringArray(detail, /fillList\(\s*['"]requisitionDescriptionInterface['"]\s*,\s*['"]descRequisition['"]\s*,\s*\[/i);
    if (labels.length !== values.length) throw new Error('Invalid public Taleo detail fields');
    const get = label => values[labels.indexOf('reqlistitem.' + label)];
    if (get('no') !== id || get('contestnumber') !== row.contestNo || !get('description')?.trim()) {
      throw new Error('Taleo detail does not match the public listing or lacks description');
    }
    const sections = [{ text: get('description') }, { title: 'Qualifications', text: get('qualification') }]
      .filter(field => typeof field.text === 'string' && field.text.trim());
    collect({
      originalId: id, title: get('title'), location: get('primarylocation'), employmentType: get('jobschedule'),
      descriptionHtml: sectionsHtml(sections), postingUrl: url.href
    });
  }
}
