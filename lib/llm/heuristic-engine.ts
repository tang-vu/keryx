import { MAX_RESEARCH_TARGETS } from "./research-target-limits";
import { arxivDocumentId, questionArxivIds, targetArxivIds } from "../scholarly/arxiv-identity";
import { completeEvidenceSpans, type EvidenceSpan } from "./evidence-span";
/**
 * HeuristicEngine — deterministic, offline reasoning. No API key required.
 *
 * Uses keyword-overlap scoring to make genuine BUY/SKIP/CACHE choices and extractive synthesis.
 * It is intentionally simpler than the LLM engine but exercises the EXACT same decision flow,
 * so the whole pipeline (and real settlement) runs end-to-end during development.
 */

import type { Decision } from "../types";
import type {
  AttributeInput,
  DecideInput,
  ReevaluateInput,
  ReevaluateOutput,
  ReasoningEngine,
  SufficiencyInput,
  SufficiencyResult,
  SynthInput,
  SynthResult,
} from "./reasoning-engine";

const STOP = new Set(
  "the a an and or but of to in on for with at by from is are was were be been being this that these those what which who whom how why when where do does did can could should would will your you it its as into about more most than then over under not no yes".split(
    /\s+/,
  ),
);

function tokenize(text: string): Set<string> {
  // Normalize matching terms only; quotations and their offsets stay original.
  // A word with accents must not become unrelated ASCII fragments (résumé -> sum).
  return new Set(
    (text.normalize("NFC").toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu) ?? []).filter(
      (w) => w.length > 2 && !STOP.has(w),
    ),
  );
}

/** fraction of `query` terms present in `doc` (0..1) */
function overlap(query: Set<string>, doc: Set<string>): number {
  if (query.size === 0) return 0;
  let hits = 0;
  for (const t of query) if (doc.has(t)) hits++;
  return hits / query.size;
}

function sharedTerms(query: Set<string>, doc: Set<string>): string[] {
  return [...query].filter((t) => doc.has(t)).slice(0, 5);
}

// A short discovery title cannot cover every word of a long research request.
// Match at least two topic words within one target; generic document labels alone
// do not justify another read. This is metadata relevance, never evidence support.
const GENERIC_TITLE_TERMS = new Set("source sources document documents documentation research paper papers report reports public page pages reference references overview introduction guide study studies version current updated official primary text metadata".split(" "));
function titleRelevance(target: Set<string>, title: Set<string>): number {
  const terms = [...title].filter(term => !GENERIC_TITLE_TERMS.has(term));
  const matches = terms.filter(term => target.has(term)).length;
  return matches >= 2 ? matches / terms.length : 0;
}
function hasHttpOriginal(value: string | undefined): boolean {
  if (!value || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
  } catch { return false; }
}

export class HeuristicEngine implements ReasoningEngine {
  readonly name = "heuristic";

  async decompose(question: string): Promise<string[]> {
    // Explicit question/semicolon boundaries remain independently inspectable. Commas and
    // conjunctions are only optional refinements: prose formatting must not invent excess scope.
    // Keep delimiters and short constraints so neither path drops any requested wording.
    const explicit = question.split(/(?<=[?;])(?=[^?;])/u).map(part => part.trim()).filter(Boolean);
    if (explicit.length > MAX_RESEARCH_TARGETS) throw new Error(`Research request exceeds ${MAX_RESEARCH_TARGETS} bounded targets; narrow the requested scope.`);
    const refined = explicit.flatMap(part => part.split(/(?<=,)(?!\d)|\b(?=and\b|vs\.?\b)/i))
      .map(part => part.trim()).filter(Boolean);
    return refined.length > MAX_RESEARCH_TARGETS ? explicit : refined.length ? refined : [question.trim()];
  }

  async decide(input: DecideInput): Promise<Decision[]> {
    const qTokens = tokenize(
      input.question + " " + input.subClaims.join(" "),
    );
    const claimTokens = input.subClaims.map((c) => tokenize(c));
    const requestedIds = new Set(questionArxivIds(input.question));

    return input.candidates.map((c) => {
      // Exact caller intent is selection context, never factual-support authority.
      // Titles/snippets cannot supply an arXiv identity or change a version.
      const requestedId = c.sourceKind === "public-reference" && c.item?.sourceKind === "public-reference" && c.fetchPrice === 0
        ? arxivDocumentId(c.item.itemUrl ?? "") : undefined;
      const requestedTargets = requestedId === undefined || !requestedIds.has(requestedId) ? []
        : input.subClaims.flatMap((claim, index) => targetArxivIds(claim).includes(requestedId) ? [index] : []);
      const requestedOriginal = requestedTargets.length > 0;
      const docTokens = tokenize(
        `${c.name} ${c.description} ${c.tags.join(" ")} ${c.preview} ${requestedOriginal ? requestedId : ""}`,
      );
      // Multi-part instructions must not dilute the matching document target.
      // Keep the existing attention/spend floor; use measured lexical overlap
      // with that exact target rather than inventing a minimum confidence/value.
      const ordinaryValue = Math.max(overlap(qTokens, docTokens), ...requestedTargets.map(index => overlap(claimTokens[index], docTokens)));
      // Recover skipped zero-cost public originals without rescoring existing
      // positive proposals, which could otherwise crowd out a comparison source.
      // Paid/creator/external and explicit arXiv-version proposals stay unchanged.
      const titleScores = c.sourceKind === "public-reference" && c.item?.sourceKind === "public-reference" &&
        c.fetchPrice === 0 && !c.external && hasHttpOriginal(c.item.itemUrl) &&
        requestedIds.size === 0 && ordinaryValue < (c.cached ? 0.08 : 0.12)
        ? claimTokens.map(target => titleRelevance(target, tokenize(c.name))) : [];
      const titleValue = Math.max(0, ...titleScores);
      const value = Math.max(ordinaryValue, titleValue);
      const targets = claimTokens
        .map((ct, i) => (overlap(ct, docTokens) > 0.15 || requestedTargets.includes(i) || titleScores[i] > 0.15 ? i : -1))
        .filter((i) => i >= 0);
      const terms = sharedTerms(qTokens, docTokens);

      let action: Decision["action"];
      let rationale: string;
      if (requestedOriginal) {
        action = c.cached ? "CACHE" : "BUY";
        rationale = `${c.cached ? "Reuse" : "Read"} the zero-cost public original explicitly requested as arXiv ${requestedId}. URL/version and evidence checks still apply; this selection does not establish factual support.`;
      } else if (c.cached && value >= 0.08) {
        action = "CACHE";
        rationale = titleValue > ordinaryValue
          ? `Reuse the cached free public original: multiple title terms match research target ${targets.map(t => t + 1).join(" & ")}. Metadata suggests relevance, not factual support; original and evidence checks still apply.`
          : `Already cached and still relevant (matches ${terms.join(", ") || "topic"}); reuse for free instead of paying again.`;
      } else if (value >= 0.12) {
        action = "BUY";
        rationale = titleValue > ordinaryValue
          ? `Read the free public original: multiple title terms match research target ${targets.map(t => t + 1).join(" & ")}. Metadata suggests relevance, not factual support; original and evidence checks still apply.`
          : `Strong topical match on ${terms.join(", ") || "the question"}${targets.length ? `, addresses sub-claim ${targets.map((t) => t + 1).join(" & ")}` : ""}; worth the ${c.fetchPrice} USDC toll.`;
      } else {
        action = "SKIP";
        rationale = `Weak match (${terms.length ? "only " + terms.join(", ") : "no key terms"}); not worth ${c.fetchPrice} USDC.`;
      }

      return {
        sourceId: c.id,
        sourceName: c.name,
        action,
        expectedValue: round(value),
        price: c.fetchPrice,
        confidence: round(Math.min(1, value * 3)),
        rationale,
        targets,
      };
    });
  }

  async sufficiency(input: SufficiencyInput): Promise<SufficiencyResult> {
    const allText = tokenize(input.gathered.map((g) => g.text).join(" "));
    const perClaim = input.subClaims.map((claim) => {
      const ct = tokenize(claim);
      const cov = overlap(ct, allText);
      const coveredBy = input.gathered
        .filter((g) => overlap(ct, tokenize(g.text)) > 0.15)
        .map((g) => g.marker);
      return { claim, coverage: round(cov), coveredBy };
    });
    const covered = perClaim.filter((c) => c.coverage > 0.3).length;
    const sufficient =
      input.gathered.length >= 2 && covered >= perClaim.length;
    return {
      sufficient,
      rationale: sufficient
        ? `Read ${input.gathered.length} sources covering all ${perClaim.length} sub-claim(s); stopping to save budget.`
        : `Covered ${covered}/${perClaim.length} sub-claim(s) from ${input.gathered.length} source(s); keep reading.`,
      perClaim,
    };
  }

  async reevaluate(input: ReevaluateInput): Promise<ReevaluateOutput> {
    const allText = tokenize(input.gathered.map((g) => g.text).join(" "));
    const claims = input.subClaims.map((claim) => {
      const ct = tokenize(claim);
      const cov = overlap(ct, allText);
      const coveredBy = input.gathered
        .filter((g) => overlap(ct, tokenize(g.text)) > 0.15)
        .map((g) => g.marker);
      return {
        claim,
        coverage: round(cov),
        coveredBy,
        rationale:
          cov >= 0.5
            ? `Well-supported by ${coveredBy.join(", ") || "gathered content"} (${Math.round(cov * 100)}% keyword overlap).`
            : cov > 0
              ? `Partially supported (${Math.round(cov * 100)}% overlap) — gap on: ${[...ct].filter((t) => !allText.has(t)).slice(0, 4).join(", ") || "nuance"}.`
              : `Not covered by any gathered source.`,
      };
    });

    const gaps = claims.filter((c) => c.coverage < 0.4);
    if (gaps.length === 0 || input.skippedSources.length === 0) {
      return {
        claims,
        shouldBuyMore: false,
        recommendedIds: [],
        rationale:
          gaps.length === 0
            ? `All ${claims.length} sub-claim(s) have adequate coverage (≥40%).`
            : input.remainingBudget <= 0
              ? `${gaps.length} gap(s) detected but no budget remains ($${input.remainingBudget.toFixed(4)}).`
              : `${gaps.length} gap(s) detected but no skipped sources available to fill them.`,
      };
    }

    // Rank skipped sources by how well they cover the gaps, within budget
    const gapTokens = tokenize(gaps.map((g) => g.claim).join(" "));
    const ranked = input.skippedSources
      .map((s) => ({
        id: s.id,
        name: s.name,
        price: s.price,
        score: overlap(gapTokens, tokenize(`${s.name} ${s.preview}`)),
      }))
      .filter((s) => s.score > 0.05 && (s.price === 0 || s.price <= input.remainingBudget))
      .sort((a, b) => b.score / Math.max(b.price, 0.000001) - a.score / Math.max(a.price, 0.000001));

    // Pick affordable sources greedily
    let budget = Math.max(0, input.remainingBudget);
    const picked: string[] = [];
    for (const s of ranked) {
      if (s.price > budget) continue;
      picked.push(s.id);
      budget -= s.price;
      if (picked.length >= 2) break; // cap at 2 additional buys per re-evaluation round
    }

    return {
      claims,
      shouldBuyMore: picked.length > 0,
      recommendedIds: picked,
      rationale:
        picked.length > 0
          ? `${gaps.length} gap(s) detected — recommending ${picked.length} additional source(s) from ${ranked.length} candidate(s) within $${input.remainingBudget.toFixed(4)} budget.`
          : `${gaps.length} gap(s) detected but no affordable skipped source covers them.`,
    };
  }

  async synthesize(input: SynthInput): Promise<SynthResult> {
    if (input.gathered.length === 0) {
      return {
        answer: "No sources were worth purchasing for this question.",
        citedMarkers: [],
        conflicts: [],
        evidence: [],
      };
    }
    const cited = new Set<string>();
    const evidence: SynthResult["evidence"] = [];
    const lines: string[] = [];
    const claims = input.subClaims.length ? input.subClaims : [input.question];

    type Excerpt = { score: number; sentence: string; marker: string; span: EvidenceSpan };
    const targets = claims.map(claim => ({
      terms: tokenize(claim), exactIds: targetArxivIds(claim), excerpts: [] as Excerpt[],
    }));
    for (const source of input.gathered) {
      const documentId = arxivDocumentId(source.itemUrl ?? "");
      const eligible = targets.filter(target => !target.exactIds.length || (documentId && target.exactIds.includes(documentId)));
      if (!eligible.length) continue;
      for (const span of completeEvidenceSpans(source)) {
        const sentence = source.text.slice(span.start, span.end);
        const terms = tokenize(sentence);
        for (const target of eligible) {
          const score = overlap(target.terms, terms);
          const bestScore = target.excerpts[0]?.score ?? 0;
          if (score > bestScore) {
            target.excerpts = [{ score, sentence, marker: source.marker, span }];
          } else if (score > 0 && score === bestScore && target.excerpts.length < 2 &&
              !target.excerpts.some(excerpt => excerpt.marker === source.marker)) {
            // Keep a bounded counterpart on ties, in the original gather order.
            target.excerpts.push({ score, sentence, marker: source.marker, span });
          }
        }
      }
    }
    for (const [claimIndex, target] of targets.entries()) {
      for (const excerpt of target.excerpts) {
        cited.add(excerpt.marker);
        lines.push(`${excerpt.sentence} [${excerpt.marker}]`);
        evidence.push({
          claimIndex,
          marker: excerpt.marker,
          quote: excerpt.sentence,
          quoteSpan: { ...excerpt.span },
          support: round(excerpt.score),
        });
      }
    }
    const versionBound = targets.some(target => target.exactIds.length > 0);
    const answer = lines.length
      ? lines.join(" ")
      : versionBound ? "No excerpt was selected for these requested document versions."
      : `${input.gathered[0].text.slice(0, 240)}… [${input.gathered[0].marker}]`;
    if (lines.length === 0 && !versionBound) cited.add(input.gathered[0].marker);
    // The heuristic engine does not detect cross-source conflicts — that requires an LLM.
    return { answer, citedMarkers: [...cited], conflicts: [], evidence };
  }

  async attribute(
    input: AttributeInput,
  ): Promise<{ sourceId: string; weight: number; rationale: string }[]> {
    const ansTokens = tokenize(input.answer);
    const scored = input.used.map((u) => ({
      sourceId: u.sourceId,
      raw: Math.max(0.01, overlap(ansTokens, tokenize(u.text))),
      name: u.sourceName,
    }));
    const total = scored.reduce((s, x) => s + x.raw, 0) || 1;
    return scored.map((x) => ({
      sourceId: x.sourceId,
      weight: round(x.raw / total),
      rationale: `Contributed ${Math.round((x.raw / total) * 100)}% of the grounding terms in the final answer.`,
    }));
  }
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}
