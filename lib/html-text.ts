import * as cheerio from "cheerio";

/**
 * Visible text from HTML, for parking detection and similarity (Requirement 5).
 * Pure: no network, no secrets.
 */

const SNIFF_BYTES = 1024;
const META_CHARSET = /<meta[^>]+charset\s*=\s*["']?\s*([a-z0-9_:.()-]+)/i;
const HEADER_CHARSET = /charset\s*=\s*"?([a-z0-9_:.()-]+)"?/i;

function decoderFor(label: string | undefined): TextDecoder | null {
  if (!label) return null;
  try {
    return new TextDecoder(label.trim().toLowerCase());
  } catch {
    return null; // unknown label
  }
}

/** Charset from Content-Type, then from <meta> in the first 1024 bytes, then UTF-8. */
export function decodeBody(bytes: Uint8Array, contentType: string | null): string {
  const fromHeader = contentType ? HEADER_CHARSET.exec(contentType)?.[1] : undefined;
  let decoder = decoderFor(fromHeader);
  if (!decoder) {
    const head = new TextDecoder("latin1").decode(bytes.subarray(0, SNIFF_BYTES));
    decoder = decoderFor(META_CHARSET.exec(head)?.[1]);
  }
  return (decoder ?? new TextDecoder("utf-8")).decode(bytes);
}

const HIDDEN = "script, style, noscript, template, svg, iframe, object, embed, head > *:not(title)";

/** Lowercased, whitespace-collapsed text of <title> and <body>, without scripts, styles or embeds. */
export function visibleText(html: string): string {
  const $ = cheerio.load(html);
  $(HIDDEN).remove();
  const title = $("title").first().text();
  // Join text nodes with spaces so <p>a</p><p>b</p> doesn't become "ab".
  const parts: string[] = [];
  $("body")
    .find("*")
    .addBack()
    .contents()
    .each((_, node) => {
      if (node.type === "text") parts.push(node.data);
    });
  return `${title} ${parts.join(" ")}`.replace(/\s+/g, " ").trim().toLowerCase();
}

/** A small English stopword list; tokens shorter than 3 characters are dropped anyway. */
export const STOPWORDS: ReadonlySet<string> = new Set(
  "the and for are but not you all any can had her was one our out has his how its may new now see two who did get him let say she too use way with this that from they will have more been were when your what which their there about would these other into than then them some could time only also just like over such".split(
    " ",
  ),
);

/** Letters and digits in any script; ≥ 3 characters; no stopwords. */
export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length >= 3 && !STOPWORDS.has(t));
}
