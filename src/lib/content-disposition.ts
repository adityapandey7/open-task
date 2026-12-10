/**
 * "Save this under that name", never "show it". A plain ASCII name for old
 * clients, and the real one percent-encoded (RFC 6266 and 8187), so that no
 * character of a file name can end the header or add to it.
 */
export function attachment(fileName: string): string {
  return disposition("attachment", fileName);
}

/**
 * "Show this in the page, and save it under that name": for an image or PDF
 * the portal displays. Encoded the same way as `attachment`.
 */
export function inline(fileName: string): string {
  return disposition("inline", fileName);
}

function disposition(kind: "attachment" | "inline", fileName: string): string {
  const wellFormed = fileName.toWellFormed();
  const plain = wellFormed.replace(/[^\x20-\x7e]|["\\%]/g, "_");
  const encoded = encodeURIComponent(wellFormed).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${kind}; filename="${plain}"; filename*=UTF-8''${encoded}`;
}
