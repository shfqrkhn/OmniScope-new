// H8: turn empty <svg data-icon="name"> placeholders into inline Lucide SVGs at
// build (and dev-serve) time, so icons ship with the page and never as a request.
import iconNodes from 'lucide-static/icon-nodes.json' with { type: 'json' };

const escapeAttr = (value) =>
  String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

/** @param {string} name @returns {string} inner SVG markup for a Lucide icon */
function iconMarkup(name) {
  const nodes = /** @type {Record<string, [string, Record<string, string | number>][]>} */ (
    /** @type {unknown} */ (iconNodes)
  )[name];
  if (!nodes) throw new Error(`Unknown Lucide icon: ${name}`);
  return nodes
    .map(
      ([tag, attrs]) =>
        `<${tag} ${Object.entries(attrs)
          .map(([k, v]) => `${k}="${escapeAttr(v)}"`)
          .join(' ')}/>`,
    )
    .join('');
}

/** @param {string} html @returns {string} html with icon placeholders filled inline */
export function inlineIcons(html) {
  return html.replace(/<svg\b([^>]*\bdata-icon="([a-z0-9-]+)"[^>]*)><\/svg>/g, (_match, attrs, name) => {
    const extra =
      ' viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"';
    return `<svg${attrs}${extra}>${iconMarkup(name)}</svg>`;
  });
}
