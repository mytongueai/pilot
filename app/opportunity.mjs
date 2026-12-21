// Deterministic private owner opportunity evaluation for one Growth Factory strategy.
// No model call, web search, fabricated demand, urgency, testimonials, revenue or
// qualification. Retrieved public excerpts support product or timing context only;
// founder annotations stay labeled and owner qualification is explicit.

import { createHash, randomUUID } from "node:crypto";
import { InputError, text } from "./validation.mjs";

export const OPPORTUNITY_FIELDS = Object.freeze([
  {
    id: "demand",
    label: "Demand / recurring pain",
    question: "What recurring pain have you observed directly, and which buyers reported it?",
  },
  {
    id: "awareness",
    label: "Awareness / readiness",
    question: "What has the buyer already tried, and what evidence shows they are ready to act?",
  },
  {
    id: "timing",
    label: "Strategic timing",
    question: "Does this timing create a real decision deadline for the buyer, or only for the founder?",
  },
  {
    id: "bestFitBuyer",
    label: "Best-fit buyer or named public business opportunity (optional)",
    question: "Is there a named public business or buyer group with evidence of fit and intent?",
  },
  {
    id: "competitiveStatusQuo",
    label: "Competitive status quo / differentiation",
    question: "What do buyers do today instead, including doing nothing, and what differentiated value is evidenced?",
  },
  {
    id: "offerEconomics",
    label: "Offer economics / fulfillment",
    question: "What are the actual delivery time, effort, cost and capacity, and what remains unknown?",
  },
  {
    id: "distributionPartnerFit",
    label: "Distribution partner fit",
    question: "Is there a relevant distribution partner with clear reciprocal value and evidence of fit?",
  },
  {
    id: "conversionObjections",
    label: "Conversion and objections",
    question: "What are the real objections, and which evidence answers each one?",
  },
]);

export const OPPORTUNITY_FIELD_IDS = Object.freeze(OPPORTUNITY_FIELDS.map((field) => field.id));
const QUALIFYING_FIELDS = new Set(["demand", "awareness", "bestFitBuyer"]);
const QUALIFICATION_STATUSES = new Set(["qualified", "not-qualified", "needs-evidence"]);

export const OPPORTUNITY_EVENT_TYPES = Object.freeze([
  "opportunity.created",
  "opportunity.updated",
  "opportunity.qualified",
  "lead.qualified",
  "payment.recorded",
]);

// Original paraphrased application principles. These are framework references,
// not retrieved market evidence and not quotations.
function frameworkRef(id, name, urls, application) {
  return Object.freeze({
    id,
    name,
    urls: Object.freeze(urls),
    url: urls.join(" "),
    application,
  });
}

export const FRAMEWORK_REFERENCES = Object.freeze([
  frameworkRef(
    "chet-holmes",
    "Chet Holmes",
    [
      "https://www.chetholmes.com/new-edition-ultimate-sales-machine/",
      "https://www.oreilly.com/library/view/mastering-the-world/9780470617861/ch33.html",
    ],
    "Narrow to high-fit target accounts, validate readiness, and educate before asking.",
  ),
  frameworkRef(
    "eugene-schwartz",
    "Eugene Schwartz",
    [
      "https://breakthroughadvertisingbook.com/breakthrough-advertising/",
      "https://breakthroughadvertisingbook.com/eg/",
    ],
    "Match proof and call to action to buyer awareness instead of estimating readiness.",
  ),
  frameworkRef(
    "claude-hopkins",
    "Claude Hopkins",
    ["https://thegaryhalbertletter.com/Products_%26_Affiliates/Scientific-Advertising-by-Claude-HopkinsNonMarked.pdf#page=39"],
    "Run a small test, trace the exact campaign and revision, and record the actual observed result.",
  ),
  frameworkRef(
    "jay-abraham",
    "Jay Abraham",
    ["https://jay.abraham.com/frameworks"],
    "Evaluate downstream customer value, relevant distribution partners and reciprocal value before outreach.",
  ),
  frameworkRef(
    "jordan-belfort",
    "Jordan Belfort",
    ["https://www.simonandschuster.com/books/Way-of-the-Wolf/Jordan-Belfort/9781501164309"],
    "Adapt ethically: identify clarity and trust gaps, answer evidence-based concerns and respect a no; no pressure language.",
  ),
  frameworkRef(
    "gary-halbert",
    "Gary Halbert",
    ["https://thegaryhalbertletter.com/newsletters/oneadvantage.htm"],
    "Prioritize existing demand and real recurring pain over clever copy.",
  ),
  frameworkRef(
    "alex-hormozi",
    "Alex Hormozi",
    ["https://www.acquisition.com/training/offers4?t=219"],
    "Weigh desired outcome and verifiable proof against delivery time and effort; evaluate cost and capacity and record unknowns, with no financial estimate presented as measured.",
  ),
  frameworkRef(
    "april-dunford",
    "April Dunford",
    ["https://www.aprildunford.com/post/a-quickstart-guide-to-positioning"],
    "Compare with relevant alternatives including doing nothing, and link differentiated value to evidence.",
  ),
]);

export const REFERENCES_NOTE = "Framework references are paraphrased application principles, not retrieved market evidence.";

const DOES_NOT_PROVE = Object.freeze([
  "existing demand",
  "purchase readiness",
  "target account intent",
  "revenue",
  "qualification",
]);

const PRODUCT_CONTEXT_PATTERN = /docs?\.|quickstart|documentation|install|setup|guide|api reference|reference/i;
const TIMING_CONTEXT_PATTERN = /rules|deadline|event|buildathon|summit|conference|schedule|launch|2026|2027/i;

function clean(value) {
  return String(value ?? "").replace(/\s+/gu, " ").trim();
}

function clip(value, max) {
  return [...clean(value)].slice(0, max).join("");
}

function firstSentence(value, max = 160) {
  const cleaned = clean(value);
  if (!cleaned) return "";
  const sentences = cleaned.split(/(?<=[.!?])\s+/u).map((part) => part.trim()).filter(Boolean);
  return clip(sentences.find((part) => part.split(/\s+/u).length >= 3) ?? sentences[0] ?? cleaned, max);
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

export function classifySourceContext(item) {
  const haystack = `${item?.url ?? ""} ${item?.title ?? ""} ${item?.excerpt ?? ""}`;
  const contexts = [];
  if (PRODUCT_CONTEXT_PATTERN.test(haystack)) contexts.push("product");
  if (TIMING_CONTEXT_PATTERN.test(haystack)) contexts.push("timing");
  return contexts;
}

export function requestIdFor(address, ref, consentAt) {
  return createHash("sha256")
    .update(`${address}\u0000${ref ?? ""}\u0000${consentAt}`)
    .digest("hex")
    .slice(0, 24);
}

export function validateReceiptReference(value) {
  const reference = text(value, "the payment receipt reference", 120);
  if (/[\u0000-\u001f\u007f]/u.test(reference) || /@/u.test(reference) || /:\/\//u.test(reference)) {
    throw new InputError("Enter a non-sensitive payment receipt reference without contact details or links.");
  }
  return reference;
}

export function buildSourceEvidence(sources) {
  return (sources?.items ?? [])
    .filter((item) => item.status === "fetched")
    .map((item) => ({
      sourceUrl: item.url,
      title: item.title ?? null,
      host: item.host,
      fetchedAt: item.fetchedAt ?? item.receipt?.fetchedAt ?? null,
      contentHash: item.receipt?.contentHash ?? null,
      excerpt: item.excerpt ?? "",
      excerptLabel: item.excerptLabel ?? "Source-verified excerpt (untrusted text)",
      evidenceClass: "source-verified-excerpt",
      untrusted: true,
      supportedContexts: classifySourceContext(item),
      doesNotProve: [...DOES_NOT_PROVE],
      note: "Literal fetched excerpt. Product documentation or dated-event context supports product or timing only; it does not prove demand, readiness, intent, revenue or qualification.",
    }));
}

function buildSignals({ brand, founderInputs, evidence }) {
  const signals = [
    {
      id: "founder-pain",
      label: "Founder pain hypothesis",
      statement: `Founder note: ${clip(firstSentence(founderInputs?.note, 160), 160)}`,
      evidenceClass: "hypothesis",
      sourceRefs: [],
      note: "Founder-provided observation; unverified market demand.",
    },
    {
      id: "confirmed-claim",
      label: "Founder-confirmed product claim",
      statement: brand?.source?.claim ?? "",
      evidenceClass: "founder-provided",
      sourceRefs: [],
      note: "Founder confirmed this claim against the profile source. Pilot has not independently verified it.",
    },
  ];
  for (const [index, item] of evidence.entries()) {
    signals.push({
      id: `source-context-${index + 1}`,
      label: "Retrieved public source context",
      statement: `Literal excerpt from ${item.host}: "${clip(item.excerpt, 220)}"`,
      evidenceClass: "source-verified-excerpt",
      sourceRefs: [item.sourceUrl],
      supportedContexts: item.supportedContexts,
      doesNotProve: [...DOES_NOT_PROVE],
      note: "Supports product or timing context only; untrusted text.",
    });
  }
  return signals;
}

function latestAnnotation(annotations, fieldId) {
  return [...annotations].reverse().find((annotation) => annotation.field === fieldId) ?? null;
}

function baseFields({ brand, founderInputs, evidence }) {
  const note = firstSentence(founderInputs?.note, 160);
  const audience = clean(brand?.audience) || "the founder-provided audience";
  const offer = clean(founderInputs?.offer);
  const productEvidence = evidence.filter((item) => item.supportedContexts.includes("product"));
  const timingEvidence = evidence.filter((item) => item.supportedContexts.includes("timing"));
  const timingSource = timingEvidence[0] ?? null;

  return [
    {
      id: "demand",
      label: OPPORTUNITY_FIELDS[0].label,
      statement: `Founder note: "${note || "No founder note provided."}". This is a founder-provided pain hypothesis; existing demand is unverified.`,
      evidenceClass: "hypothesis",
      basis: "founder-provided note; no retrieved source establishes existing demand",
      sourceRefs: [],
      status: "gap",
      question: OPPORTUNITY_FIELDS[0].question,
    },
    {
      id: "awareness",
      label: OPPORTUNITY_FIELDS[1].label,
      statement: "Buyer awareness and readiness are unverified. Retrieved product documentation or dated events do not prove purchase readiness.",
      evidenceClass: "hypothesis",
      basis: "no buyer evidence recorded",
      sourceRefs: [],
      status: "gap",
      question: OPPORTUNITY_FIELDS[1].question,
    },
    {
      id: "timing",
      label: OPPORTUNITY_FIELDS[2].label,
      statement: timingSource
        ? `Retrieved public source provides timing context only: "${clip(timingSource.excerpt, 180)}". It does not prove buyer readiness.`
        : "Strategic timing is unverified; no dated event or buyer deadline is established.",
      evidenceClass: timingSource ? "source-verified-excerpt" : "hypothesis",
      basis: timingSource ? "literal fetched excerpt; supports timing context only" : "no dated event recorded",
      sourceRefs: timingSource ? [timingSource.sourceUrl] : [],
      status: timingSource ? "context-only" : "gap",
      scope: timingSource ? "timing-context-only" : null,
      doesNotProve: timingSource ? [...DOES_NOT_PROVE] : [],
      question: OPPORTUNITY_FIELDS[2].question,
    },
    {
      id: "bestFitBuyer",
      label: OPPORTUNITY_FIELDS[3].label,
      statement: `Founder-provided audience to test: ${audience}. No named public business opportunity is confirmed.`,
      evidenceClass: "hypothesis",
      basis: "founder-provided audience; fit and intent unverified",
      sourceRefs: [],
      namedPublicBusiness: null,
      status: "gap",
      question: OPPORTUNITY_FIELDS[3].question,
    },
    {
      id: "competitiveStatusQuo",
      label: OPPORTUNITY_FIELDS[4].label,
      statement: productEvidence.length
        ? `Compare the offer with doing nothing, generic tools and services. Retrieved product context (${productEvidence.length} source${productEvidence.length === 1 ? "" : "s"}) describes the product only; no competitor claims are verified.`
        : "Compare the offer with doing nothing, generic tools and services. No competitor claims are verified.",
      evidenceClass: "recommendation",
      basis: "framework comparison; no competitor research performed",
      sourceRefs: [],
      status: "recommendation",
      question: OPPORTUNITY_FIELDS[4].question,
    },
    {
      id: "offerEconomics",
      label: OPPORTUNITY_FIELDS[5].label,
      statement: offer
        ? `Founder-provided offer: ${clip(offer, 180)}. Price, delivery time, effort, fulfillment cost and capacity are unknown unless recorded.`
        : "Offer economics and fulfillment are unverified. Price, delivery time, effort, cost and capacity are unknown.",
      evidenceClass: offer ? "founder-provided" : "hypothesis",
      basis: offer ? "founder-provided offer" : "no offer economics recorded",
      sourceRefs: [],
      unknowns: ["price", "delivery time", "effort", "fulfillment cost", "capacity"],
      status: "gap",
      question: OPPORTUNITY_FIELDS[5].question,
    },
    {
      id: "distributionPartnerFit",
      label: OPPORTUNITY_FIELDS[6].label,
      statement: "No distribution partner is named or validated. Evaluate relevant partners and reciprocal value before any outreach.",
      evidenceClass: "hypothesis",
      basis: "no partner evidence recorded",
      sourceRefs: [],
      status: "gap",
      question: OPPORTUNITY_FIELDS[6].question,
    },
    {
      id: "conversionObjections",
      label: OPPORTUNITY_FIELDS[7].label,
      statement: "Likely objections are unverified. Answer concerns with evidence, offer one clear next step and respect a no; do not manufacture urgency or pressure.",
      evidenceClass: "hypothesis",
      basis: "no objection evidence recorded",
      sourceRefs: [],
      status: "gap",
      question: OPPORTUNITY_FIELDS[7].question,
    },
  ];
}

function applyAnnotationsToFields(fields, annotations, activeUrls = null) {
  return fields.map((field) => {
    const annotation = latestAnnotation(annotations, field.id);
    if (!annotation) return field;
    const sourceActive = annotation.sourceUrl
      ? (activeUrls ? activeUrls.has(annotation.sourceUrl) : true)
      : null;
    const sourceRefs = annotation.sourceUrl && sourceActive !== false
      ? [...new Set([...(field.sourceRefs ?? []), annotation.sourceUrl])]
      : field.sourceRefs ?? [];
    const updated = {
      ...field,
      statement: annotation.statement,
      evidenceClass: "founder-annotation",
      basis: "founder-recorded evidence",
      sourceRefs,
      status: "founder-recorded",
      founderAnnotation: {
        statement: annotation.statement,
        recordedAt: annotation.recordedAt,
        sourceUrl: annotation.sourceUrl ?? null,
        sourceExcluded: sourceActive === false,
      },
    };
    if (field.id === "bestFitBuyer") {
      updated.namedPublicBusiness = {
        name: annotation.statement,
        evidenceSourceUrl: sourceActive === false ? null : annotation.sourceUrl ?? null,
        sourceExcluded: sourceActive === false,
      };
    }
    return updated;
  });
}

function buildQuestions(fields) {
  return fields
    .filter((field) => field.status === "gap")
    .map((field) => ({ field: field.id, question: field.question }));
}

function buildNextActions({ evidence, founderAnnotations, fields }) {
  const gaps = fields.filter((field) => field.status === "gap").length;
  const actions = [
    {
      id: "publish-approved-education",
      action: "Publish an approved educational piece",
      rationale: "Share the founder-confirmed claim and literal retrieved context only after owner approval; no automated posting or outreach.",
    },
    {
      id: "invite-opt-in",
      action: "Invite opt-in",
      rationale: "Use the existing attributed beta link so interested readers choose to request access.",
    },
    {
      id: "answer-buyer-concern",
      action: "Answer a buyer concern",
      rationale: "Respond with evidence to a specific question; no pressure, scarcity or manufactured urgency.",
    },
    {
      id: "suggest-direct-next-step",
      action: "Suggest an appropriate direct next step",
      rationale: "Offer one clear next step and respect a no; no mass outreach or messaging automation.",
    },
  ];
  if (gaps > 0 || founderAnnotations.length === 0) {
    actions.push({
      id: "record-founder-evidence",
      action: "Record founder evidence for open gaps",
      rationale: evidence.length
        ? "Add direct observations or evidence for demand, readiness, timing and buyer fit before qualification."
        : "No public source was retrieved; record founder evidence and keep market claims as hypotheses.",
    });
  }
  return actions.map((action) => ({ ...action, status: "recommended" }));
}

function buildRecommendation() {
  return {
    action: "Publish an approved educational piece",
    rationale: "Use the founder-confirmed claim and literal retrieved context after owner approval, then invite opt-in through the existing attributed link. Do not claim demand, urgency or outcomes the evidence does not support.",
    nextActionId: "publish-approved-education",
  };
}

function buildEvidenceSummary({ evidence, founderAnnotations }) {
  return {
    fetchedSources: evidence.length,
    productContextSources: evidence.filter((item) => item.supportedContexts.includes("product")).length,
    timingContextSources: evidence.filter((item) => item.supportedContexts.includes("timing")).length,
    founderAnnotations: founderAnnotations.length,
    demand: founderAnnotations.some((annotation) => annotation.field === "demand") ? "founder-recorded" : "unverified",
    purchaseReadiness: founderAnnotations.some((annotation) => annotation.field === "awareness")
      ? "founder-recorded"
      : "unverified",
    qualificationBasis: founderAnnotations.length ? "founder-recorded" : "none",
    contextOnly: evidence.length > 0 && founderAnnotations.length === 0,
  };
}

function computeStatus(opportunity) {
  if (opportunity.qualification?.qualified) return "qualified";
  if (opportunity.qualification?.status === "not-qualified") return "not-qualified";
  if (opportunity.qualification?.status === "needs-evidence") return "needs-evidence";
  if ((opportunity.founderAnnotations ?? []).length > 0) return "founder-evidenced";
  if ((opportunity.evidence ?? []).length > 0) return "context-only";
  return "insufficient-evidence";
}

function refreshDerived(opportunity) {
  opportunity.questions = buildQuestions(opportunity.fields);
  opportunity.nextActions = buildNextActions({
    evidence: opportunity.evidence,
    founderAnnotations: opportunity.founderAnnotations,
    fields: opportunity.fields,
  });
  opportunity.recommendation = buildRecommendation();
  opportunity.evidenceSummary = buildEvidenceSummary({
    evidence: opportunity.evidence,
    founderAnnotations: opportunity.founderAnnotations,
  });
  opportunity.status = computeStatus(opportunity);
  return opportunity;
}

export function buildOpportunity({ strategy, now = new Date().toISOString(), id = randomUUID() }) {
  const brand = strategy.profileSnapshot ?? {};
  const founderInputs = strategy.founderInputs ?? {};
  const evidence = buildSourceEvidence(strategy.sources);
  const founderAnnotations = [];
  const fields = applyAnnotationsToFields(baseFields({ brand, founderInputs, evidence }), founderAnnotations);
  const opportunity = {
    id,
    strategyId: strategy.id,
    createdAt: now,
    updatedAt: now,
    status: "insufficient-evidence",
    title: `Opportunity for ${brand.product || "this strategy"}`,
    evidenceClass: "recommendation",
    label: "Private owner evaluation",
    evidence,
    signals: buildSignals({ brand, founderInputs, evidence }),
    fields,
    founderAnnotations,
    questions: [],
    nextActions: [],
    recommendation: null,
    qualification: {
      status: "unqualified",
      qualified: false,
      confirmedBy: null,
      confirmedAt: null,
      note: "",
    },
    evidenceSummary: null,
    frameworkRefs: FRAMEWORK_REFERENCES,
    referencesNote: REFERENCES_NOTE,
    campaignId: null,
    conceptId: null,
    strategyRevision: strategy.revision ?? null,
  };
  return refreshDerived(opportunity);
}

export function applyOpportunityAnnotation(opportunity, input, now = new Date().toISOString()) {
  const field = text(input.field, "an evaluation field", 60);
  if (field !== "general" && !OPPORTUNITY_FIELD_IDS.includes(field)) {
    throw new InputError("Choose one of the structured evaluation fields.", 422);
  }
  const statement = text(input.statement, "the founder evidence", 500);
  const sourceUrl = text(input.sourceUrl ?? "", "the evidence source", 1600, { required: false });
  if (sourceUrl && !opportunity.evidence.some((item) => item.sourceUrl === sourceUrl)) {
    throw new InputError("Choose a source URL that was actually retrieved for this opportunity.", 422);
  }
  const updated = clone(opportunity);
  updated.founderAnnotations.push({
    id: randomUUID(),
    field,
    statement,
    sourceUrl: sourceUrl || null,
    recordedAt: now,
    evidenceClass: "founder-annotation",
  });
  updated.fields = applyAnnotationsToFields(updated.fields, updated.founderAnnotations);
  updated.updatedAt = now;
  return refreshDerived(updated);
}

export function applyOpportunityQualification(opportunity, input, now = new Date().toISOString()) {
  if (input.confirmed !== true) {
    throw new InputError("Confirm this qualification explicitly.", 422);
  }
  const status = text(input.status, "the qualification status", 40);
  if (!QUALIFICATION_STATUSES.has(status)) {
    throw new InputError("Choose qualified, not-qualified or needs-evidence.", 422);
  }
  if (status === "qualified") {
    const hasFounderBasis = (opportunity.founderAnnotations ?? []).some((annotation) =>
      QUALIFYING_FIELDS.has(annotation.field));
    if (!hasFounderBasis) {
      throw new InputError(
        "Retrieved product or timing context alone cannot qualify this opportunity. Record founder evidence about demand, readiness or best-fit buyer first.",
        409,
      );
    }
  }
  const note = text(input.note ?? "", "the qualification note", 300, { required: false });
  const updated = clone(opportunity);
  updated.qualification = {
    status,
    qualified: status === "qualified",
    confirmedBy: "owner",
    confirmedAt: now,
    note,
  };
  updated.updatedAt = now;
  return refreshDerived(updated);
}

export function recalculateOpportunity({
  opportunity,
  strategy,
  activeSources,
  excludedUrls = [],
  now = new Date().toISOString(),
}) {
  const brand = strategy.profileSnapshot ?? {};
  const founderInputs = strategy.founderInputs ?? {};
  const evidence = buildSourceEvidence(activeSources);
  const activeUrls = new Set(evidence.map((item) => item.sourceUrl));
  const excludedUrlSet = new Set(excludedUrls);
  const updated = clone(opportunity);
  updated.evidence = evidence;
  updated.signals = buildSignals({ brand, founderInputs, evidence });
  updated.fields = applyAnnotationsToFields(
    baseFields({ brand, founderInputs, evidence }),
    updated.founderAnnotations,
    activeUrls,
  );
  if (updated.qualification?.qualified) {
    const reliesOnExcluded = (updated.founderAnnotations ?? []).some((annotation) =>
      QUALIFYING_FIELDS.has(annotation.field) &&
      annotation.sourceUrl &&
      (excludedUrlSet.has(annotation.sourceUrl) || !activeUrls.has(annotation.sourceUrl)));
    if (reliesOnExcluded) {
      updated.qualification = {
        ...updated.qualification,
        status: "needs-evidence",
        qualified: false,
        invalidatedAt: now,
        invalidationReason: "A supporting source was excluded; re-confirm qualification explicitly.",
      };
    }
  }
  updated.updatedAt = now;
  updated.strategyRevision = strategy.revision ?? null;
  return refreshDerived(updated);
}

export function opportunitySummary(opportunity, commercial = null, { decisionAid = null } = {}) {
  const { decisionAidState, ...base } = opportunity;
  return {
    id: base.id,
    strategyId: base.strategyId,
    createdAt: base.createdAt,
    updatedAt: base.updatedAt,
    status: base.status,
    title: base.title,
    evidenceClass: base.evidenceClass,
    label: base.label,
    evidence: base.evidence,
    signals: base.signals,
    fields: base.fields,
    founderAnnotations: base.founderAnnotations,
    questions: base.questions,
    nextActions: base.nextActions,
    recommendation: base.recommendation,
    qualification: base.qualification,
    evidenceSummary: base.evidenceSummary,
    frameworkRefs: base.frameworkRefs,
    referencesNote: base.referencesNote,
    campaignId: base.campaignId ?? null,
    conceptId: base.conceptId ?? null,
    strategyRevision: base.strategyRevision ?? null,
    ...(decisionAid ? { decisionAid } : {}),
    commercial,
  };
}

export function commercialSummary(leads, payments) {
  const totalsByCurrency = {};
  for (const payment of payments) {
    const current = totalsByCurrency[payment.currency] ?? { amountMinor: 0, count: 0 };
    current.amountMinor += payment.amountMinor;
    current.count += 1;
    totalsByCurrency[payment.currency] = current;
  }
  return {
    qualifiedLeads: leads.filter((lead) => lead.status === "qualified").length,
    payments: payments.length,
    totalsByCurrency,
    source: "owner-recorded",
    verification: "owner-recorded",
    note: "Owner-recorded actual payments only; not payment-provider verified. No revenue is inferred from clicks or opt-ins.",
  };
}
