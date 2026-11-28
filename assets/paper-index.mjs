import paperLocations from './paper-locations.mjs';

const pageIndexes = new WeakMap();
const questionPrefix = /^\s*([1-9][0-9]?)\s*[.．](?=\s|$|[가-힣([])/u;

function textAnchors(content, viewport, pageNumber) {
  const candidates = [];
  for (let index = 0; index < content.items.length; index++) {
    const item = content.items[index];
    if (typeof item.str !== 'string' || !item.transform) continue;
    const digit = item.str.match(/^\s*(?:[1-9][0-9]?)\s*$/u);
    const adjacent = content.items[index + 1];
    const sameLine = adjacent?.transform && Math.abs(item.transform[5] - adjacent.transform[5]) <= 2;
    const nextIsPeriod = sameLine && typeof adjacent.str === 'string' && /^\s*[.．]/u.test(adjacent.str);
    const match = (digit && nextIsPeriod ? item.str + adjacent.str : item.str).match(questionPrefix);
    if (!match || +match[1] > 50) continue;
    const [xp, yp] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
    const x = xp / viewport.width;
    const y = yp / viewport.height;
    const atColumnStart = (x >= .025 && x <= .14) || (x >= .49 && x <= .62);
    if (!atColumnStart || y < .013 || y > .97) continue;
    const fontHeight = Math.abs(item.height || Math.hypot(item.transform[2], item.transform[3]));
    candidates.push({ number: +match[1], pageNumber, x, y, fontHeight });
  }
  return candidates;
}

async function buildTextIndex(pdf) {
  const candidates = [];
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    const page = await pdf.getPage(pageNumber);
    const viewport = page.getViewport({ scale: 1 });
    candidates.push(...textAnchors(await page.getTextContent(), viewport, pageNumber));
  }
  // Genuine question labels share a font height. Small enumerated details and
  // dates occasionally look like labels, but rarely match this frequency.
  const sizes = new Map();
  for (const anchor of candidates) {
    const size = Math.round(anchor.fontHeight);
    const hits = sizes.get(size) || new Set();
    hits.add(anchor.number);
    sizes.set(size, hits);
  }
  const ranked = [...sizes].sort((a, b) => b[1].size - a[1].size || b[0] - a[0]);
  const [height, hits] = ranked[0] || [];
  if (!hits || hits.size < 6) return new Map();
  const groups = new Map();
  for (const item of candidates) {
    if (Math.abs(item.fontHeight - height) > 1) continue;
    const options = groups.get(item.number) || [];
    options.push(item);
    groups.set(item.number, options);
  }
  const index = new Map();
  for (const [number, options] of groups) {
    const previous = groups.get(number - 1);
    const next = groups.get(number + 1);
    const earliest = previous ? Math.min(...previous.map(item => item.pageNumber)) : 1;
    const latest = next ? Math.max(...next.map(item => item.pageNumber)) : pdf.numPages;
    const valid = options.filter(item => item.pageNumber >= earliest && item.pageNumber <= latest);
    const pages = new Set(valid.map(item => item.pageNumber));
    if (pages.size === 1) {
      const { pageNumber, x, y } = valid[0];
      index.set(number, { pageNumber, x, y });
    }
  }
  return index;
}

/**
 * Returns a one-based page and fractional viewport position for a question.
 * A null result means the document cannot reliably identify that number.
 */
export async function findQuestionLocation(pdf, number, examKey) {
  if (!Number.isInteger(number) || number < 1 || number > 50) return null;
  const saved = findIndexedQuestionLocation(examKey, number, pdf.numPages);
  if (saved) return saved;
  if (!pageIndexes.has(pdf)) {
    pageIndexes.set(pdf, buildTextIndex(pdf).catch(() => new Map()));
  }
  return (await pageIndexes.get(pdf)).get(number) || null;
}

/** Returns a one-based page or null when there is no reliable marker. */
export async function findQuestionPage(pdf, number, examKey) {
  return (await findQuestionLocation(pdf, number, examKey))?.pageNumber ?? null;
}

export function findIndexedQuestionLocation(examKey, number, totalPages) {
  const paper = paperLocations[examKey];
  if (!paper || paper.pages !== totalPages) return null;
  const marker = paper.items[number - 1];
  if (!marker) return null;
  const [pageNumber, x, y] = marker;
  return { pageNumber, x: x === null ? null : x / 1000, y: y === null ? null : y / 1000 };
}
