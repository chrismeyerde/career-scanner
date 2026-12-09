export function list(value) {
  if (!Array.isArray(value)) throw new Error('Invalid ATS response: expected an array');
  return value;
}

export function requireHttps(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Invalid ATS posting URL');
  return url.href;
}

export function workplace(value, remote) {
  const type = typeof value === 'string' ? value.toLowerCase().replace(/[-_ ]/g, '') : '';
  if (['remote', 'hybrid', 'onsite'].includes(type)) return type;
  return remote === true ? 'remote' : 'unknown';
}

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', bull: '•', hellip: '…', euro: '€' };

export function decode(value) {
  return value.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
    if (entity[0] !== '#') return Object.hasOwn(entities, entity) ? entities[entity] : match;
    const point = entity[1].toLowerCase() === 'x' ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : match;
  });
}

export function plain(html) {
  return decode(html.replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<\/?(?:p|div|li|br|h[1-6]|tr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, ''))
    .replace(/[\t ]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function sectionsHtml(sections) {
  return list(sections).map(({ title, text }) => {
    if (typeof text !== 'string') throw new Error('Invalid ATS description section');
    const heading = title ? title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') : '';
    return (heading ? `<h2>${heading}</h2>` : '') + text;
  }).join('\n');
}
