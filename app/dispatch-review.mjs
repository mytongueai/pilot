// Dispatch milestone 2: owner evidence review and five-factor decision aid.
// Everything here is gated behind GROWTHLAB_DISPATCH_ENABLED=1 in the server
// and workspace. Raw retrieved text, receipts and provenance are never mutated;
// review decisions, founder corrections and owner ratings are stored separately.

import { randomUUID } from "node:crypto";
import { sourceIdFor } from "./dispatch.mjs";
import { FRAMEWORK_REFERENCES } from "./opportunity.mjs";
import { dateTime, InputError, text } from "./validation.mjs";

export const REVIEW_FACTORS = Object.freeze([
  {
    id: "urgency",
    label: "Urgency",
    weight: 0.25,
    weightPercent: 25,
    frameworkRefIds: Object.freeze(["gary-halbert", "eugene-schwartz"]),
    question: "Is there evidenced buyer urgency, or only a founder-inferred why-now or deadline?",
  },
  {
    id: "productFit",
    label: "Product fit",
    weight: 0.25,
    weightPercent: 25,
    frameworkRefIds: Object.freeze(["april-dunford"]),
    question: "How clearly does the confirmed product claim fit the buyer problem, without implying verified demand?",
  },
  {
    id: "buyingIntent",
    label: "Buying intent",
    weight: 0.2,
    weightPercent: 20,
    frameworkRefIds: Object.freeze(["chet-holmes", "eugene-schwartz"]),
    question: "What direct founder observation or active retrieved source shows intent to act?",
  },
  {
    id: "reachableDistribution",
    label: "Reachable distribution",
    weight: 0.15,
    weightPercent: 15,
    frameworkRefIds: Object.freeze(["jay-abraham"]),
    question: "Is there a reachable channel or partner, with evidence of access rather than an estimate?",
  },
  {
    id: "deliveryReadiness",
    label: "Delivery readiness",
    weight: 0.15,
    weightPercent: 15,
    frameworkRefIds: Object.freeze(["alex-hormozi"]),
    question: "Can the offer be delivered within real capacity, time and effort, with unknowns recorded?",
  },
]);

export const REVIEW_FACTOR_IDS = Object.freeze(REVIEW_FACTORS.map((factor) => factor.id));
export const REVIEW_WEIGHTS = Object.freeze(
  Object.fromEntries(REVIEW_FACTORS.map((factor) => [factor.id, factor.weight])),
);
const FACTOR_BY_ID = new Map(REVIEW_FACTORS.map((factor) => [factor.id, factor]));
const FRAMEWORK_BY_ID = new Map(FRAMEWORK_REFERENCES.map((ref) => [ref.id, ref]));

export const DECISION_AID_NOTE = "Owner ratings are a review aid only. They do not qualify the opportunity, claim measured engagement or payment, or imply validated demand. Retrieved sources remain untrusted excerpts and support the owner rationale only, not a verified product or market fact. Missing, unreviewed or stale factors stay unknown (score null), distinct from a score of zero.";

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function observedWhyNowLabel(observedDate) {
  return observedDate?.verified === true
    ? "Observed why-now — retrieval receipt time (not a confirmed market event or deadline)"
    : "Observed why-now — founder-recorded observation date (not independently verified)";
}

function frameworkRefsFor(ids) {
  return (ids ?? [])
    .map((id) => FRAMEWORK_BY_ID.get(id))
    .filter(Boolean)
    .map(({ id, name, application }) => ({ id, name, application }));
}

export function sourceIdForItem(strategy, item) {
  return item?.sourceId ?? sourceIdFor(strategy.id, item?.url ?? "");
}

function latestDecisionMap(strategy) {
  const map = new Map();
  for (const decision of strategy?.review?.decisions ?? []) {
    map.set(decision.sourceId, decision);
  }
  return map;
}

export function excludedSourceIds(strategy) {
  return [...latestDecisionMap(strategy).values()]
    .filter((decision) => decision.decision === "exclude")
    .map((decision) => decision.sourceId);
}

export function excludedSourceUrls(strategy) {
  const excluded = new Set(excludedSourceIds(strategy));
  return (strategy?.sources?.items ?? [])
    .filter((item) => excluded.has(sourceIdForItem(strategy, item)))
    .map((item) => item.url);
}

export function activeSourcesView(strategy) {
  const excluded = new Set(excludedSourceIds(strategy));
  const rawItems = strategy?.sources?.items ?? [];
  const items = rawItems.map((item) => {
    const sourceId = sourceIdForItem(strategy, item);
    const active = item.status === "fetched" && !excluded.has(sourceId);
    return { ...item, sourceId, active };
  });
  const visible = items.filter((item) => item.status !== "fetched" || item.active);
  const fetched = visible.filter((item) => item.status === "fetched").length;
  const skipped = visible.filter((item) => item.status === "skipped").length;
  const blocked = visible.filter((item) => item.status === "blocked").length;
  const excludedCount = items.filter((item) => item.status === "fetched" && !item.active).length;
  const total = strategy?.sources?.total ?? rawItems.length;
  return {
    ...(strategy?.sources ?? {}),
    total,
    fetched,
    skipped,
    blocked,
    excluded: excludedCount,
    coverageRatio: total ? fetched / total : null,
    tentative: total > 0 && fetched < total,
    items: visible,
  };
}

function activeSourceIdSet(strategy) {
  return new Set(
    (strategy?.sources?.items ?? [])
      .filter((item) => item.status === "fetched")
      .map((item) => sourceIdForItem(strategy, item))
      .filter((id) => !excludedSourceIds(strategy).includes(id)),
  );
}

export function buildEvidenceReviewView(strategy) {
  const decisions = latestDecisionMap(strategy);
  const corrections = strategy?.review?.corrections ?? [];
  const sources = (strategy?.sources?.items ?? []).map((item) => {
    const sourceId = sourceIdForItem(strategy, item);
    const latest = decisions.get(sourceId) ?? null;
    const reviewStatus = latest?.decision === "exclude"
      ? "excluded"
      : latest?.decision === "accept"
        ? "accepted"
        : "unreviewed";
    const active = item.status === "fetched" && reviewStatus !== "excluded";
    return {
      sourceId,
      url: item.url,
      host: item.host,
      status: item.status,
      title: item.title ?? null,
      excerpt: item.excerpt ?? null,
      fetchedAt: item.fetchedAt ?? null,
      receipt: item.receipt ?? null,
      provenance: {
        url: item.url,
        host: item.host,
        fetchedAt: item.fetchedAt ?? item.receipt?.fetchedAt ?? null,
        untrusted: true,
      },
      evidenceClass: item.evidenceClass ?? null,
      untrusted: true,
      reviewStatus,
      active,
      reviewable: item.status === "fetched",
      review: latest
        ? { id: latest.id, decision: latest.decision, reason: latest.reason, at: latest.at }
        : null,
      corrections: corrections
        .filter((correction) => correction.sourceId === sourceId)
        .map((correction) => ({
          id: correction.id,
          statement: correction.statement,
          at: correction.at,
          evidenceClass: "founder-correction",
          provenance: "founder-provided",
        })),
    };
  });
  const lastUpdated = [...(strategy?.review?.decisions ?? []), ...corrections]
    .map((entry) => entry.at)
    .filter(Boolean)
    .sort()
    .at(-1) ?? null;
  return {
    schemaVersion: 1,
    label: "Owner evidence review",
    note: "Raw retrieved text, receipts and provenance are immutable and remain untrusted excerpts. Owner decisions and founder corrections are recorded separately. An excluded source is unavailable to the current strategy and decision aid; no alternative research is invented.",
    sources,
    counts: {
      total: sources.length,
      fetched: sources.filter((source) => source.status === "fetched").length,
      active: sources.filter((source) => source.active).length,
      accepted: sources.filter((source) => source.reviewStatus === "accepted").length,
      excluded: sources.filter((source) => source.reviewStatus === "excluded").length,
      unreviewed: sources.filter((source) => source.status === "fetched" && source.reviewStatus === "unreviewed").length,
      corrections: corrections.length,
    },
    editable: Boolean(
      !strategy?.approval &&
      strategy?.usable &&
      strategy?.status !== "running" &&
      strategy?.status !== "interrupted",
    ),
    updatedAt: lastUpdated,
  };
}

export function createDecisionAidState() {
  return {
    factors: {},
    whyNow: {
      kind: "unknown",
      statement: "",
      verifiedDate: null,
      observedDate: null,
      inferred: false,
      label: "Why-now unknown",
      deadline: null,
      support: null,
      recordedAt: null,
      recordedRevision: null,
    },
    updatedAt: null,
  };
}

function resolveSupport(strategy, rawSupport, { requireObservedDate = false } = {}) {
  if (!rawSupport || typeof rawSupport !== "object" || Array.isArray(rawSupport)) {
    throw new InputError("Add support for this rating: active retrieved source IDs or an explicit founder-provided observation.", 422);
  }
  if (rawSupport.kind === "retrieved-source") {
    const sourceIds = rawSupport.sourceIds;
    if (!Array.isArray(sourceIds) || sourceIds.length === 0 || sourceIds.length > 5 ||
      sourceIds.some((id) => typeof id !== "string" || !id.trim())) {
      throw new InputError("Cite at least one currently active retrieved source ID for this rating.", 422);
    }
    const excluded = new Set(excludedSourceIds(strategy));
    const byId = new Map();
    for (const item of strategy?.sources?.items ?? []) {
      byId.set(sourceIdForItem(strategy, item), item);
    }
    const unique = [...new Set(sourceIds.map((id) => id.trim()))];
    const cited = [];
    for (const id of unique) {
      const item = byId.get(id);
      if (!item) {
        throw new InputError("Cite a retrieved source ID from this strategy.", 422);
      }
      if (item.status !== "fetched") {
        throw new InputError("Only a retrieved source can support a rating.", 422);
      }
      if (excluded.has(id)) {
        throw new InputError("This source is excluded and cannot support the current rating.", 422);
      }
      cited.push(item);
    }
    const latest = cited
      .map((item) => item.fetchedAt ?? item.receipt?.fetchedAt ?? null)
      .filter(Boolean)
      .sort()
      .at(-1) ?? null;
    const observedDate = latest
      ? {
        date: latest,
        basis: "retrieved-source-receipt",
        verified: true,
        label: "Source receipt fetchedAt (not a confirmed market event or deadline)",
      }
      : null;
    if (requireObservedDate && !observedDate) {
      throw new InputError("The cited source has no recorded retrieval date.", 422);
    }
    return {
      kind: "retrieved-source",
      sourceIds: unique,
      sourceUrls: cited.map((item) => item.url),
      observation: null,
      observedAt: null,
      observedDate,
    };
  }
  if (rawSupport.kind === "founder-provided") {
    const observation = text(rawSupport.observation, "the founder-provided observation", 500);
    let observedAt = null;
    if (rawSupport.observedAt !== undefined && rawSupport.observedAt !== null && String(rawSupport.observedAt).trim() !== "") {
      observedAt = dateTime(rawSupport.observedAt);
    }
    if (requireObservedDate && !observedAt) {
      throw new InputError("Provide the founder-recorded observation date for an observed why-now.", 422);
    }
    const observedDate = observedAt
      ? {
        date: observedAt,
        basis: "founder-recorded-observation",
        verified: false,
        label: "Founder-recorded observation date (not independently verified)",
      }
      : null;
    return {
      kind: "founder-provided",
      sourceIds: [],
      sourceUrls: [],
      observation,
      observedAt,
      observedDate,
    };
  }
  throw new InputError("Choose retrieved-source or founder-provided support.", 422);
}

export function applyFactorRating(opportunity, strategy, input, now = new Date().toISOString()) {
  const factor = text(input.factor, "the decision-aid factor", 40);
  const definition = FACTOR_BY_ID.get(factor);
  if (!definition) {
    throw new InputError("Choose one of the five decision-aid factors.", 422);
  }
  const state = opportunity.decisionAidState
    ? clone(opportunity.decisionAidState)
    : createDecisionAidState();
  if (!state.factors || typeof state.factors !== "object") state.factors = {};

  if (input.score === null) {
    state.factors[factor] = {
      factor,
      score: null,
      status: "unknown",
      provenance: null,
      support: null,
      rationale: "",
      limitations: "",
      observedDate: null,
      ratedAt: now,
      ratedRevision: strategy.revision ?? null,
      stale: false,
      staleReason: null,
    };
  } else {
    if (!Number.isInteger(input.score) || input.score < 0 || input.score > 10) {
      throw new InputError("Enter a whole-number rating from 0 to 10, or leave the factor unknown.", 422);
    }
    const support = resolveSupport(strategy, input.support);
    const rationale = text(input.rationale, "the rating rationale", 300);
    const limitations = text(input.limitations, "the rating limitations", 300);
    state.factors[factor] = {
      factor,
      score: input.score,
      status: "rated",
      provenance: support.kind,
      support,
      rationale,
      limitations,
      observedDate: support.observedDate,
      ratedAt: now,
      ratedRevision: strategy.revision ?? null,
      stale: false,
      staleReason: null,
    };
  }
  state.updatedAt = now;
  const updated = clone(opportunity);
  updated.decisionAidState = state;
  updated.updatedAt = now;
  return { opportunity: updated, factor: state.factors[factor] };
}

export function applyWhyNow(opportunity, strategy, input, now = new Date().toISOString()) {
  const kind = text(input.kind, "the why-now kind", 20);
  if (!["observed", "inferred", "unknown"].includes(kind)) {
    throw new InputError("Choose observed, inferred or unknown for why-now.", 422);
  }
  const state = opportunity.decisionAidState
    ? clone(opportunity.decisionAidState)
    : createDecisionAidState();
  let statement = "";
  if (kind === "unknown") {
    statement = text(input.statement ?? "", "the why-now statement", 300, { required: false });
  } else {
    statement = text(input.statement, "the why-now statement", 300);
  }
  let support = null;
  let observedDate = null;
  let verifiedDate = null;
  if (kind === "observed") {
    support = resolveSupport(strategy, input.support, { requireObservedDate: true });
    observedDate = support.observedDate;
    if (!observedDate?.date) {
      throw new InputError("Observed why-now needs a date backed by supporting evidence.", 422);
    }
    // Only a retrieved-source receipt timestamp is verified. A founder-recorded
    // observation date stays separate and explicitly unverified.
    verifiedDate = observedDate.verified === true ? observedDate.date : null;
  }
  const deadlineText = text(input.deadline ?? "", "the inferred deadline or estimate", 200, { required: false });
  const deadline = deadlineText
    ? {
      kind: "inferred-estimate",
      statement: deadlineText,
      verifiedDate: null,
      label: "Inferred deadline or estimate — not a verified date",
    }
    : null;
  state.whyNow = {
    kind,
    statement,
    verifiedDate,
    observedDate,
    inferred: kind === "inferred",
    label: kind === "observed"
      ? observedWhyNowLabel(observedDate)
      : kind === "inferred"
        ? "Inferred why-now — not a verified observation"
        : "Why-now unknown",
    deadline,
    support,
    recordedAt: now,
    recordedRevision: strategy.revision ?? null,
  };
  state.updatedAt = now;
  const updated = clone(opportunity);
  updated.decisionAidState = state;
  updated.updatedAt = now;
  return updated;
}

export function invalidateRatingsForSources(opportunity, sourceIds, now, reason) {
  if (!opportunity.decisionAidState?.factors) return [];
  const excluded = new Set(sourceIds);
  const invalidated = [];
  for (const [factor, entry] of Object.entries(opportunity.decisionAidState.factors)) {
    if (!entry || entry.status !== "rated") continue;
    if (entry.provenance === "retrieved-source" &&
      (entry.support?.sourceIds ?? []).some((id) => excluded.has(id))) {
      opportunity.decisionAidState.factors[factor] = {
        ...entry,
        score: null,
        status: "stale",
        stale: true,
        staleReason: reason,
        invalidatedAt: now,
      };
      invalidated.push(factor);
    }
  }
  if (invalidated.length) opportunity.decisionAidState.updatedAt = now;
  return invalidated;
}

export function buildDecisionAidView(opportunity, strategy) {
  const state = opportunity?.decisionAidState ?? createDecisionAidState();
  const activeIds = activeSourceIdSet(strategy);
  const factors = REVIEW_FACTORS.map((definition) => {
    const entry = state.factors?.[definition.id] ?? null;
    let status = "unknown";
    let score = null;
    let stale = false;
    let staleReason = null;
    if (entry?.status === "stale") {
      status = "stale";
      stale = true;
      staleReason = entry.staleReason ?? "Support changed; re-rate this factor.";
    } else if (entry?.status === "rated" && Number.isInteger(entry.score)) {
      let valid = true;
      if (entry.provenance === "retrieved-source") {
        const missing = (entry.support?.sourceIds ?? []).filter((id) => !activeIds.has(id));
        if (missing.length) valid = false;
      } else if (entry.provenance === "founder-provided") {
        if (!entry.support?.observation) valid = false;
      } else {
        valid = false;
      }
      if (valid) {
        status = "rated";
        score = entry.score;
      } else {
        status = "stale";
        stale = true;
        staleReason = "Support changed: cited evidence is no longer active.";
      }
    }
    return {
      id: definition.id,
      label: definition.label,
      weight: definition.weight,
      weightPercent: definition.weightPercent,
      question: definition.question,
      frameworkRefIds: [...definition.frameworkRefIds],
      frameworkRefs: frameworkRefsFor(definition.frameworkRefIds),
      status,
      score,
      provenance: entry?.provenance ?? null,
      provenanceLabel: entry?.provenance === "retrieved-source"
        ? "Retrieved source (untrusted excerpt; supports owner rationale only)"
        : entry?.provenance === "founder-provided"
          ? "Founder-provided observation"
          : null,
      support: entry?.support ?? null,
      rationale: entry?.rationale ?? "",
      limitations: entry?.limitations ?? "",
      observedDate: status === "rated" ? (entry?.observedDate ?? null) : null,
      stale,
      staleReason,
      ratedAt: entry?.ratedAt ?? null,
      ratedRevision: entry?.ratedRevision ?? null,
    };
  });
  const missingFactors = factors.filter((factor) => factor.status !== "rated").map((factor) => factor.id);
  let composite = null;
  if (missingFactors.length === 0) {
    const raw = factors.reduce((sum, factor) => sum + factor.score * factor.weight, 0);
    const score = Math.round(raw * 100) / 100;
    composite = {
      score,
      scaleMax: 10,
      weights: { ...REVIEW_WEIGHTS },
      factorsUsed: factors.length,
      label: "Weighted decision-aid score (0–10) — owner review aid, not validated demand",
      computedAt: state.updatedAt ?? null,
    };
  }
  const storedWhy = state.whyNow ?? null;
  let whyNow = {
    kind: "unknown",
    statement: "",
    verifiedDate: null,
    observedDate: null,
    inferred: false,
    label: "Why-now unknown",
    deadline: null,
    support: null,
    recordedAt: null,
    recordedRevision: null,
  };
  if (storedWhy) {
    const kind = ["observed", "inferred", "unknown"].includes(storedWhy.kind) ? storedWhy.kind : "unknown";
    let valid = true;
    if (kind === "observed") {
      if (storedWhy.support?.kind === "retrieved-source") {
        const missing = (storedWhy.support.sourceIds ?? []).filter((id) => !activeIds.has(id));
        if (missing.length) valid = false;
      } else if (storedWhy.support?.kind === "founder-provided") {
        if (!storedWhy.support.observation || !storedWhy.support.observedAt) valid = false;
      } else {
        valid = false;
      }
    }
    if (!valid) {
      whyNow = {
        ...whyNow,
        statement: storedWhy.statement ?? "",
        deadline: storedWhy.deadline ?? null,
        support: storedWhy.support ?? null,
        recordedAt: storedWhy.recordedAt ?? null,
        recordedRevision: storedWhy.recordedRevision ?? null,
        label: "Why-now unknown — supporting evidence is no longer active",
      };
    } else {
      whyNow = {
        kind,
        statement: storedWhy.statement ?? "",
        verifiedDate: kind === "observed" && storedWhy.observedDate?.verified === true
          ? (storedWhy.observedDate.date ?? null)
          : null,
        observedDate: kind === "observed" ? (storedWhy.observedDate ?? null) : null,
        inferred: kind === "inferred",
        label: kind === "observed"
          ? observedWhyNowLabel(storedWhy.observedDate)
          : kind === "inferred"
            ? "Inferred why-now — not a verified observation"
            : "Why-now unknown",
        deadline: storedWhy.deadline ?? null,
        support: storedWhy.support ?? null,
        recordedAt: storedWhy.recordedAt ?? null,
        recordedRevision: storedWhy.recordedRevision ?? null,
      };
    }
  }
  return {
    id: `da_${opportunity.id}`,
    strategyId: strategy.id,
    opportunityId: opportunity.id,
    label: "Owner decision aid",
    note: DECISION_AID_NOTE,
    scaleMax: 10,
    weights: { ...REVIEW_WEIGHTS },
    factors,
    missingFactors,
    composite,
    compositeScore: composite ? composite.score : null,
    whyNow,
    links: {
      strategyId: strategy.id,
      opportunityId: opportunity.id,
      strategyRevision: strategy.revision ?? null,
      campaignId: opportunity.campaignId ?? null,
      conceptId: opportunity.conceptId ?? null,
      approval: strategy.approval
        ? {
          approved: true,
          approvedAt: strategy.approval.approvedAt ?? null,
          revision: strategy.approval.revision ?? null,
          campaignId: strategy.approval.campaignId ?? null,
        }
        : { approved: false, approvedAt: null, revision: null, campaignId: null },
      qualificationStatus: opportunity.qualification?.status ?? "unqualified",
    },
    frameworkRefs: opportunity.frameworkRefs ?? FRAMEWORK_REFERENCES,
    referencesNote: opportunity.referencesNote ?? "Framework references are paraphrased application principles, not retrieved market evidence.",
    updatedAt: state.updatedAt ?? null,
    editable: Boolean(
      !strategy.approval &&
      strategy.usable &&
      strategy.status !== "running" &&
      strategy.status !== "interrupted",
    ),
  };
}

export function newReviewRecordId() {
  return randomUUID();
}
