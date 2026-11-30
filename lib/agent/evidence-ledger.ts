import { arxivDocumentId, targetArxivIds } from "../scholarly/arxiv-identity";
import { hasKnownSyntheticFingerprint } from "../research/evidence-provenance";
import { discussionDoesNotMeetDocumentRequest } from "../research/source-requirements";
import { requestedNamedPublisher, publisherSourceMismatch } from "../research/named-publisher-source";
import { isCompleteEvidenceSpan } from "../llm/evidence-span";
import type { SupplementalSpanCapability } from "../llm/supplemental-span-capability";
/**
 * Deterministic evidence gate between model prose and creator money.
 *
 * The reasoning engine may propose citations, evidence spans, coverage, and attribution. None of
 * those proposals authorize a citation reward by themselves. This module accepts only source
 * markers that are present in the answer, declared by synthesis, backed by a quote that occurs in
 * the gathered source, and strong enough to meet the product's grounding threshold.
 * Marker admission qualifies the quoted contribution, not every assertion in synthesized prose.
 * Literal matching establishes source provenance; model support remains an estimate of relevance,
 * never a deterministic entailment or truth check. Answer delivery enforces a separate boundary.
 */

import type {
  ClaimSufficiency,
  GatheredContent,
  ProposedEvidence,
} from "../llm/reasoning-engine";
import type {
  ClaimCoverageRecord,
  EvidenceRecord,
} from "../types";

export const MIN_REWARD_SUPPORT = 0.4;
const MIN_QUOTE_LENGTH = 8;
// Evidence is persisted in the public dispatch receipt after Keryx has paid the access toll.
// Keep it citation-sized so the ledger cannot become a substitute for the gated source.
const MAX_QUOTE_LENGTH = 240;

export interface EvidenceLedger {
  evidence: EvidenceRecord[];
  claimCoverage: ClaimCoverageRecord[];
  acceptedMarkers: Set<string>;
  droppedEvidence: number;
  droppedCitations: string[];
}

/**
 * Build the reward-authorizing ledger. Coverage is deliberately conservative: a model assessment
 * cannot lift a claim above its strongest verified evidence span, and a span cannot lift it above
 * the final assessment.
 */
export function buildEvidenceLedger(input: {
  /** Original request, so decomposition cannot erase an explicit source requirement. */
  question?: string;
  subClaims: string[];
  gathered: GatheredContent[];
  answer: string;
  declaredMarkers: string[];
  proposedEvidence: ProposedEvidence[];
  finalAssessment?: ClaimSufficiency[];
  /** Fail closed when the final assessment transport failed after paid reads completed. */
  rewardAuthorizationAvailable?: boolean;
  /** Explicit offline illustration only; public factual projection still demotes these records. */
  allowIllustrativeDemo?: boolean;
  /** Protected private original only; never supplied by model/JSON/source metadata. */
  supplementalCapability?: SupplementalSpanCapability;
}): EvidenceLedger {
  const byMarker = new Map(input.gathered.map((g) => [g.marker, g]));
  const normalizedSources = new Map<string, string>();
  const answerMarkers = extractAnswerMarkers(input.answer);
  const declared = new Set(
    input.declaredMarkers.filter((marker) => byMarker.has(marker)),
  );
  const evidence: EvidenceRecord[] = [];
  let droppedEvidence = 0;
  const requestedPublisher = requestedNamedPublisher(input.question ?? "");

  for (const proposal of input.proposedEvidence) {
    const claimIndex = Number(proposal?.claimIndex);
    const source = byMarker.get(String(proposal?.marker ?? ""));
    const quote =
      typeof proposal?.quote === "string" ? proposal.quote.trim() : "";
    if (
      !Number.isInteger(claimIndex) ||
      claimIndex < 0 ||
      claimIndex >= input.subClaims.length ||
      !source ||
      !quoteOccursInSource(quote, source.text, normalizedSources) ||
      !isCompleteEvidenceSpan(source, quote, proposal.quoteSpan, input.supplementalCapability) ||
      discussionDoesNotMeetDocumentRequest(input.question ?? "", source.itemUrl, input.subClaims[claimIndex]) ||
      (requestedPublisher !== undefined && publisherSourceMismatch(requestedPublisher, source.itemUrl))
    ) {
      droppedEvidence++;
      continue;
    }

    const exactTargets = targetArxivIds(input.subClaims[claimIndex]!);
    // The retained item URL takes precedence over discovery metadata: public reads
    // bind the fetched final URL; paid/cache reads retain existing catalog trust.
    // Unknown/secondary URLs cannot become an exact original through a title,
    // query string or metadata fallback. This is not independent origin proof.
    const observedArxivId = arxivDocumentId(source.itemUrl ?? "");
    if (exactTargets.length && (!observedArxivId || !exactTargets.includes(observedArxivId))) {
      droppedEvidence++;
      continue;
    }
    const support = clamp01(Number(proposal.support));
    const qualifiesForAnswer = ((source.evidenceProvenance !== "synthetic-demo" && !hasKnownSyntheticFingerprint(source)) || input.allowIllustrativeDemo === true) && input.rewardAuthorizationAvailable !== false &&
      support >= MIN_REWARD_SUPPORT && answerMarkers.has(source.marker) && declared.has(source.marker);
    evidence.push({
      claimIndex,
      claim: input.subClaims[claimIndex]!,
      marker: source.marker,
      sourceId: source.sourceId,
      sourceName: source.sourceName,
      evidenceProvenance: source.evidenceProvenance,
      sourceKind: source.sourceKind,
      publicDeliveryKind: source.publicDeliveryKind,
      webProvenance: source.webProvenance,
      requestedSource: source.requestedSource,
      scholarly: source.scholarly,
      itemId: source.itemId,
      itemTitle: source.itemTitle,
      itemUrl: source.itemUrl,
      contentVersion: source.contentVersion,
      itemPublishedAt: source.itemPublishedAt,
      contentReceipt: source.contentReceipt,
      sourceClaim: source.sourceClaim,
      accessKind: source.accessKind,
      quote,
      support,
      qualifiesForAnswer,
      qualifiesForReward: qualifiesForAnswer && source.sourceKind !== "public-reference" && source.creatorRewardEligible !== false,
    });
  }

  const acceptedMarkers = new Set(
    evidence
      .filter((item) => item.qualifiesForAnswer)
      .map((item) => item.marker),
  );
  const proposedCitationMarkers = new Set([
    ...answerMarkers,
    ...declared,
  ]);
  const droppedCitations = [...proposedCitationMarkers].filter(
    (marker) => byMarker.has(marker) && !acceptedMarkers.has(marker),
  );

  const assessmentByClaim = assessmentCoverage(
    input.subClaims,
    input.finalAssessment,
  );
  const claimCoverage = input.subClaims.map((claim, claimIndex) => {
    const qualifying = evidence.filter(
      (item) =>
        item.claimIndex === claimIndex && item.qualifiesForAnswer,
    );
    const strongestEvidence = qualifying.reduce(
      (max, item) => Math.max(max, item.support),
      0,
    );
    return {
      claimIndex,
      claim,
      coverage: round(
        Math.min(assessmentByClaim[claimIndex] ?? 0, strongestEvidence),
      ),
      coveredBy: [...new Set(qualifying.map((item) => item.marker))],
    } satisfies ClaimCoverageRecord;
  });

  return {
    evidence,
    claimCoverage,
    acceptedMarkers,
    droppedEvidence,
    droppedCitations,
  };
}

export function extractAnswerMarkers(answer: string): Set<string> {
  const markers = new Set<string>();
  for (const match of answer.matchAll(/\[(S\d+)\]/g)) {
    if (match[1]) markers.add(match[1]);
  }
  return markers;
}

/** Remove source markers that did not earn a place in the ledger, so a rejected citation cannot
 *  remain visible in the answer as if it still had a footnote or payout behind it. */
export function removeUnsupportedCitationMarkers(
  answer: string,
  acceptedMarkers: Set<string>,
): string {
  return answer.replace(
    /[ \t]*\[(S\d+)\]/g,
    (whole, marker: string) =>
      acceptedMarkers.has(marker) ? whole : "",
  );
}

function quoteOccursInSource(quote: string, source: string, normalizedSources: Map<string, string>): boolean {
  // UI/receipt/export projections bound the stored excerpt, not only its normalized form.
  // Whitespace normalization must not admit a larger raw excerpt or an unexportable reward.
  if (quote.length > MAX_QUOTE_LENGTH) return false;
  const normalizedQuote = normalize(quote);
  if (
    normalizedQuote.length < MIN_QUOTE_LENGTH ||
    normalizedQuote.length > MAX_QUOTE_LENGTH
  ) {
    return false;
  }
  let normalized = normalizedSources.get(source);
  if (normalized === undefined) {
    normalized = normalize(source);
    normalizedSources.set(source, normalized);
  }
  return normalized.includes(normalizedQuote);
}

function normalize(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase("en-US");
}

function assessmentCoverage(
  subClaims: string[],
  assessment?: ClaimSufficiency[],
): number[] {
  const byClaim = new Map<string, number>();
  for (const item of assessment ?? []) {
    if (typeof item?.claim !== "string") continue;
    byClaim.set(normalize(item.claim), clamp01(Number(item.coverage)));
  }
  return subClaims.map((claim) => byClaim.get(normalize(claim)) ?? 0);
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function round(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}
