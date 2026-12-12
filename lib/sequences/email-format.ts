/**
 * Sequence email bodies use a deliberately small markup instead of stored HTML:
 *   **bold**, *italic*, [label](https://example.com), lines starting "- " as bullets,
 *   and blank lines between paragraphs.
 * Rendering escapes every character first and only then adds the few tags the
 * markup allows, so neither the author nor a personalised value (a lead's name)
 * can inject HTML. The same source yields the plain-text alternative.
 */

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

const LINK = /\[([^\]\n]{1,200})\]\(((?:https?:\/\/|mailto:)[^\s()<>"']{1,1000})\)/g;

function inlineHtml(escapedLine: string) {
  return escapedLine
    // Links first, so asterisks inside URLs are never read as emphasis.
    .replace(LINK, (_m, label: string, url: string) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`)
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
}

function inlineText(line: string) {
  return line
    .replace(LINK, (_m, label: string, url: string) => (label === url ? url : `${label} (${url})`))
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1$2');
}

const isBullet = (line: string) => /^\s*[-•]\s+/.test(line);

export function renderEmailHtml(source: string): string {
  const blocks = source.replace(/\r\n?/g, '\n').trim().split(/\n{2,}/);
  const html = blocks.map((block) => {
    const lines = block.split('\n');
    if (lines.every(isBullet)) {
      return `<ul>${lines.map((l) => `<li>${inlineHtml(escapeHtml(l.replace(/^\s*[-•]\s+/, '')))}</li>`).join('')}</ul>`;
    }
    return `<p>${lines.map((l) => inlineHtml(escapeHtml(l))).join('<br>')}</p>`;
  });
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1f2937">${html.join('')}</div>`;
}

export function renderEmailText(source: string): string {
  return source.replace(/\r\n?/g, '\n').trim().split('\n')
    .map((line) => (isBullet(line) ? `• ${inlineText(line.replace(/^\s*[-•]\s+/, ''))}` : inlineText(line)))
    .join('\n');
}

/** Both parts plus the footer (opt-out text, or an unsubscribe link when configured). */
export function composeEmail(source: string, unsubscribeUrl: string | null) {
  const footerText = unsubscribeUrl
    ? `If you would rather not hear from me again, unsubscribe here: ${unsubscribeUrl}`
    : 'To stop these follow-ups, reply and let me know.';
  const footerHtml = unsubscribeUrl
    ? `<p style="font-size:12px;color:#6b7280">If you would rather not hear from me again, <a href="${escapeHtml(unsubscribeUrl)}">unsubscribe here</a>.</p>`
    : `<p style="font-size:12px;color:#6b7280">${escapeHtml(footerText)}</p>`;
  const html = renderEmailHtml(source).replace(/<\/div>$/, `${footerHtml}</div>`);
  return { text: `${renderEmailText(source)}\n\n${footerText}`, html };
}
