import type { HtmlTextLayout } from "../web-research/html-text-layout";
import type { GatheredContent } from "./reasoning-engine";
import { isWellFormedUtf16 } from "./well-formed-utf16";
import { sourceSentenceSegments, type SourceExtraction } from "./source-sentences";
import { sourceHtmlLayout } from "./source-text-blocks";
import { isSupplementaryStructuredSpan, type SupplementalSpanCapability } from "./supplemental-span-capability";

export interface EvidenceSpan { start: number; end: number }
const MAX_SOURCE_CHARACTERS = 200_000;

interface SentenceSnapshot {
  text: string;
  extraction: SourceExtraction | undefined;
  truncated: boolean;
  layout?: HtmlTextLayout;
  spans: EvidenceSpan[];
}
const sentenceSnapshots = new WeakMap<GatheredContent, SentenceSnapshot>();

function scanSentences(text: string, extraction: SourceExtraction | undefined, truncated: boolean, layout?: HtmlTextLayout): EvidenceSpan[] {
  let scanned = text.slice(0, MAX_SOURCE_CHARACTERS);
  const last = scanned.charCodeAt(scanned.length - 1);
  const next = text.charCodeAt(scanned.length);
  // A valid pair cut by our scan bound is not malformed source text. Keep earlier
  // exact offsets while withholding that incomplete tail; do not repair real orphans.
  if (scanned.length < text.length && last >= 0xd800 && last <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
    scanned = scanned.slice(0, -1);
  }
  if (!isWellFormedUtf16(scanned)) return [];
  const cutEnd = scanned.length < text.length || truncated;
  const spans: EvidenceSpan[] = [];
  for (const sentence of sourceSentenceSegments(scanned, extraction, layout)) {
    const body = scanned.slice(sentence.index, sentence.index + sentence.segment.length);
    const start = sentence.index + body.length - body.trimStart().length;
    const end = sentence.index + body.trimEnd().length;
    if (end - start < 8 || end - start > 240) continue;
    // Segmenter treats an unfinished final fragment as a sentence. Require an
    // observed terminator and never call a truncated extraction/scan edge complete.
    if (!/[.!?。！？]["'”’»\])}]*$/u.test(scanned.slice(start, end))) continue;
    if (cutEnd && sentence.index + body.length === scanned.length) continue;
    spans.push({ start, end });
  }
  return spans;
}

/** Only structural offsets are reusable. Layout provenance is checked on every lookup. */
function sentenceBoundaries(source: GatheredContent): EvidenceSpan[] {
  const { text } = source;
  const extraction = source.webProvenance?.extraction;
  const truncated = source.webProvenance?.truncated === true;
  const layout = sourceHtmlLayout(source);
  const cached = sentenceSnapshots.get(source);
  if (cached && cached.text === text && cached.extraction === extraction &&
      cached.truncated === truncated && cached.layout === layout) return cached.spans;
  const spans = scanSentences(text, extraction, truncated, layout);
  sentenceSnapshots.set(source, { text, extraction, truncated, layout, spans });
  return spans;
}

/** Callers own their span objects. These offsets establish structure, not semantic independence. */
export function completeEvidenceSpans(source: GatheredContent): EvidenceSpan[] {
  return sentenceBoundaries(source).map(({ start, end }) => ({ start, end }));
}

// Complete sentences are in source order and never overlap, so both offsets are sorted.
function hasBoundary(spans: EvidenceSpan[], edge: keyof EvidenceSpan, offset: number): boolean {
  let low = 0;
  let high = spans.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const candidate = spans[middle][edge];
    if (candidate === offset) return true;
    if (candidate < offset) low = middle + 1;
    else high = middle;
  }
  return false;
}

/** Exact source binding; missing metadata must not be repaired by text lookup. */
export function isCompleteEvidenceSpan(source: GatheredContent, quote: string, span: EvidenceSpan | undefined,
  supplementalCapability?: SupplementalSpanCapability): boolean {
  if (!span || !Number.isSafeInteger(span.start) || !Number.isSafeInteger(span.end) ||
      span.start < 0 || span.end <= span.start || span.end > Math.min(source.text.length, MAX_SOURCE_CHARACTERS) ||
      quote.length < 8 || quote.length > 240 || source.text.slice(span.start, span.end) !== quote) return false;
  if (isSupplementaryStructuredSpan(supplementalCapability, source, quote, span)) return true;
  const boundaries = sentenceBoundaries(source);
  return hasBoundary(boundaries, "start", span.start) && hasBoundary(boundaries, "end", span.end);
}
