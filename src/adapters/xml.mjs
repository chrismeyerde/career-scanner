import { decode } from './shared.mjs';

// The public feed uses elements, text and CDATA. Reject unfamiliar markup and
// malformed documents before treating an empty feed as a complete snapshot.
export function xmlRoot(xml, rootName) {
  const root = { children: [], text: '' };
  const stack = [root];
  const tokens = /<!--[^]*?-->|<\?xml\s+[^]*?\?>|<!\[CDATA\[([^]*?)\]\]>|<(\/)?([\w:-]+)((?:\s+[\w:-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>|([^<]+)/gy;
  let offset = 0;
  while (offset < xml.length) {
    const token = tokens.exec(xml);
    if (!token) throw new Error('Invalid ATS XML feed');
    offset = tokens.lastIndex;
    const [, cdata, closing, name, attributes, selfClosing, text] = token;
    const parent = stack.at(-1);
    if (name && closing) {
      if (parent.name !== name || attributes || selfClosing) throw new Error('Unbalanced ATS XML feed');
      stack.pop();
    } else if (name) {
      const entries = [...attributes.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)];
      const node = { name, children: [], text: '', attributes: Object.fromEntries(
        entries.map(([, key, double, single]) => [key, decode(double ?? single)])
      ) };
      parent.children.push(node);
      if (!selfClosing) stack.push(node);
    } else if (cdata !== undefined || text !== undefined) {
      parent.text += cdata ?? decode(text);
    }
  }
  const feed = root.children[0];
  if (stack.length !== 1 || root.text.trim() || root.children.length !== 1 ||
      feed.name !== rootName || feed.text.trim()) {
    throw new Error('Invalid ATS XML job list');
  }
  return feed;
}

export function xmlRows(xml, rootName, itemName) {
  const feed = xmlRoot(xml, rootName);
  if (feed.children.some(node => node.name !== itemName)) throw new Error('Invalid ATS XML job list');
  return feed.children;
}

export const children = (node, name) => node.children.filter(child => child.name === name);
export const value = (node, name) => children(node, name)[0]?.text.trim() || null;
