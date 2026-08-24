/**
 * Context-specific output encoders.
 *
 * Each function targets exactly one output context. Using one where another is
 * required leaves an injection open: HTML text encoding does not make a value
 * safe inside an attribute, for example.
 */

const HTML_TEXT_ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
};

const HTML_ATTR_ENTITIES: Record<string, string> = {
  ...HTML_TEXT_ENTITIES,
  '"': "&quot;",
  "'": "&#39;",
};

const XML_ENTITIES: Record<string, string> = {
  ...HTML_ATTR_ENTITIES,
  "'": "&apos;",
};

/** Encode a value interpolated into HTML character data. */
export function escapeHtmlText(value: string): string {
  return value.replace(/[&<>]/g, (c) => HTML_TEXT_ENTITIES[c] ?? c);
}

/** Encode a value interpolated into a quoted HTML attribute. */
export function escapeHtmlAttr(value: string): string {
  return value.replace(/[&<>"']/g, (c) => HTML_ATTR_ENTITIES[c] ?? c);
}

/**
 * Encode a value interpolated into XML character data, such as the `<text>`
 * node of the SVG overlay rendered by sharp.
 *
 * An unencoded `&` is enough to make the document not well-formed, so names
 * containing one fail to render without this.
 */
export function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => XML_ENTITIES[c] ?? c);
}
