import { decode } from './shared.mjs';

export function attributes(tag) {
  const pattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  return Object.fromEntries([...tag.replace(/^<\/?[\w-]+/, '').matchAll(pattern)]
    .map(([, name, double, single, bare]) => [name.toLowerCase(), decode(double ?? single ?? bare ?? '')]));
}

export function openingTags(html, tag) {
  if (!/^[a-z][a-z0-9-]*$/.test(tag)) throw new Error('Invalid public HTML tag configuration');
  return [...html.matchAll(new RegExp(`<${tag}(?=[\\s/>])(?:[^"'<>]|"[^"]*"|'[^']*')*>`, 'gi'))]
    .map(match => ({ start: match.index, end: match.index + match[0].length, attributes: attributes(match[0]) }));
}

export function matchesAttributes(attrs, name, value) {
  if (!name) return true;
  if (name === 'class') return attrs.class?.split(/\s+/).includes(value);
  return attrs[name] === value;
}

export function contentOf(html, tag, node) {
  if (!node) throw new Error('Expected public HTML section was not found');
  const tokens = new RegExp(`<(/?)${tag}(?=[\\s/>])(?:[^"'<>]|"[^"]*"|'[^']*')*>`, 'gi');
  tokens.lastIndex = node.end;
  let depth = 1;
  for (let match; (match = tokens.exec(html));) {
    depth += match[1] ? -1 : 1;
    if (!depth) return html.slice(node.end, match.index);
  }
  throw new Error('Public HTML section was not closed');
}

export function sectionOf(html, { tag, attribute, value }) {
  const sections = openingTags(html, tag).filter(node => matchesAttributes(node.attributes, attribute, value));
  if (sections.length !== 1) throw new Error('Public HTML section is missing or ambiguous');
  return contentOf(html, tag, sections[0]);
}

export function structuredJob(html, { optional = false } = {}) {
  const scripts = [...html.matchAll(/<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  for (const [, body] of scripts) {
    try {
      const parsed = JSON.parse(body);
      const jobs = [parsed].flat().flatMap(item => item?.['@graph'] ?? item);
      const job = jobs.find(item => [item?.['@type']].flat().includes('JobPosting'));
      if (job) return job;
    } catch { /* Continue to the next published structured block. */ }
  }
  if (!optional) throw new Error('Public job detail lacks JobPosting data');
  return null;
}
