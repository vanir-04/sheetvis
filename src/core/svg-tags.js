// Minimal tag scanner for the SVG and MEI that Verovio produces. It works the
// same in the browser and in Node, where there is no DOMParser.

const tagPattern = /<(\/?)([A-Za-z][\w:.-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'))?)*)\s*(\/?)>/g;
const attributePattern = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

export function* scanTags(source) {
  tagPattern.lastIndex = 0;
  let match;
  while ((match = tagPattern.exec(source)) !== null) {
    yield {
      closing: match[1] === "/",
      name: match[2],
      attributeText: match[3],
      selfClosing: match[4] === "/",
      start: match.index,
      end: tagPattern.lastIndex,
    };
  }
}

export function readAttributes(attributeText) {
  const attributes = {};
  attributePattern.lastIndex = 0;
  let match;
  while ((match = attributePattern.exec(attributeText)) !== null) {
    attributes[match[1]] = match[2] ?? match[3];
  }
  return attributes;
}

export function decodeEntities(text) {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/g, "&");
}
