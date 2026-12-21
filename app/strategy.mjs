// Deterministic Growth Factory strategy artifacts.
// No model call, web search, fabricated research, conversations, wins or
// revenue. Founder inputs, retrieved source excerpts, hypotheses and
// recommendations stay separately labeled throughout.

import { createHash } from "node:crypto";
import { draftCampaign } from "./drafts.mjs";
import { describeNextTest } from "./learning.mjs";

export const OBJECTIVES = Object.freeze([
  {
    key: "paying-customers",
    label: "Paying customers",
    focus: "Turn interest into paying-customer conversations",
    positioning: "a practical path from first interest to a paying-customer conversation",
    buyerQuestion: "How do I turn a launch into paying-customer conversations without adding a long project?",
    painHypothesis: "lose time or confidence turning a launch into a clear offer",
    campaignGoal: "Convert interest into paying-customer conversations.",
    conversionFocus: "Prioritize conversations that can become a paid pilot or purchase; record willingness to pay manually outside Pilot. No price or revenue is invented here.",
    measurementFocus: "Consented beta signups followed by manual willingness-to-pay conversations. Pilot does not measure or invent revenue.",
  },
  {
    key: "validate-demand",
    label: "Validate demand",
    focus: "Test whether the audience wants the offer",
    positioning: "the lowest-friction way to test whether the audience wants this offer",
    buyerQuestion: "Would this solve a problem I actually have?",
    painHypothesis: "want the outcome but be unsure whether this offer is worth trying",
    campaignGoal: "Validate demand with the first founder cohort.",
    conversionFocus: "Ask for one clear, low-friction next step and treat each signup as demand evidence, not revenue.",
    measurementFocus: "Consented beta signups and manual follow-up conversations. Demand signals are not revenue.",
  },
  {
    key: "launch-product",
    label: "Launch product",
    focus: "Tell a clear launch story and invite the first cohort",
    positioning: "a clear launch story for the first cohort",
    buyerQuestion: "What does this product change for me on launch day?",
    painHypothesis: "not yet have a clear reason to pay attention to this launch",
    campaignGoal: "Launch the product with a clear founder story.",
    conversionFocus: "Make the launch story concrete, connect it to the offer, and invite one explicit next step.",
    measurementFocus: "Consented beta signups and link clicks from the launch drafts.",
  },
  {
    key: "founder-authority",
    label: "Founder authority",
    focus: "Earn attention with a distinct founder point of view",
    positioning: "a distinct founder point of view grounded in what the product actually does",
    buyerQuestion: "Is this founder saying something useful that I should pay attention to?",
    painHypothesis: "tune out generic launch posts without a specific founder point of view",
    campaignGoal: "Build founder authority around a clear point of view.",
    conversionFocus: "Earn attention with a specific founder point of view, then offer one clear next step.",
    measurementFocus: "Attributed link clicks and consented beta signups from the founder-voice drafts.",
  },
]);

export const STAGE_DEFINITIONS = Object.freeze([
  { key: "product-intelligence", title: "Product intelligence" },
  { key: "customer-pain", title: "Target customer & pain hypotheses" },
  { key: "source-support", title: "Retrieved sources & support" },
  { key: "competitive-positioning", title: "Competitive positioning" },
  { key: "offer-conversion", title: "Offer & conversion" },
  { key: "campaign-concepts", title: "3 campaign concepts" },
  { key: "founder-voice", title: "Founder-voice variations" },
  { key: "approval-queue", title: "Approval-ready queue" },
  { key: "measurement-plan", title: "Experiment measurement plan" },
]);

export const REVENUE_NOTE = "No revenue is measured, projected, or invented by Pilot.";

export function findObjective(value) {
  const key = typeof value === "string" ? value : value?.key;
  return OBJECTIVES.find((objective) => objective.key === key) ?? null;
}

export function initialStages() {
  return STAGE_DEFINITIONS.map(({ key, title }) => ({
    key,
    title,
    state: "pending",
    startedAt: null,
    completedAt: null,
    message: "",
  }));
}

function clean(value) {
  return String(value ?? "").replace(/\s+/gu, " ").trim();
}

function clip(value, max) {
  const text = clean(value);
  return [...text].slice(0, max).join("");
}

function sentence(value) {
  const text = clean(value);
  if (!text) return "";
  return /[.!?]$/u.test(text) ? text : `${text}.`;
}

function phrase(value) {
  return clean(value).replace(/[.!?]+$/u, "");
}

function firstSentence(value, max = 160) {
  const text = clean(value);
  if (!text) return "";
  const sentences = text.split(/(?<=[.!?])\s+/u).map((part) => part.trim()).filter(Boolean);
  return clip(sentences.find((part) => part.split(/\s+/u).length >= 3) ?? sentences[0] ?? text, max);
}

function joinSentences(...parts) {
  return clip(parts.map((part) => clean(part)).filter(Boolean).join(" "), 1200);
}

export function sourceStageState(total, fetched) {
  if (!total) return "complete";
  if (fetched >= total) return "complete";
  return fetched > 0 ? "partial" : "blocked";
}

function assumptionEntry(assumptions, id) {
  return assumptions?.find((entry) => entry.id === id) ?? null;
}

function assumptionText(assumptions, id, fallback) {
  const entry = assumptionEntry(assumptions, id);
  if (!entry) return fallback;
  if (entry.revised) return entry.statement || fallback;
  return entry.value || entry.statement || fallback;
}

export function buildAssumptions({ brand, founderInputs, objective }) {
  const audience = clean(brand.audience);
  const pain = firstSentence(founderInputs.note, 140) || objective.painHypothesis;
  const offerProvided = clean(founderInputs.offer);
  const offerValue = offerProvided || clean(brand.source.claim);
  const entries = [
    {
      id: "target-customer",
      label: "Target customer",
      value: audience,
      statement: `Hypothesis: ${audience} are the first buyer group to test.`,
      evidenceClass: "hypothesis",
      basis: "founder-provided audience",
    },
    {
      id: "core-pain",
      label: "Primary pain hypothesis",
      value: pain,
      statement: `Hypothesis: ${audience} may struggle with ${phrase(pain)}.`,
      evidenceClass: "hypothesis",
      basis: "founder-provided note",
    },
    {
      id: "offer",
      label: "Offer hypothesis",
      value: offerValue,
      statement: offerProvided
        ? `Founder-provided offer: ${offerProvided}`
        : `Hypothesis: the offer can be framed around the founder-confirmed claim: ${brand.source.claim}`,
      evidenceClass: offerProvided ? "founder-provided" : "hypothesis",
      basis: offerProvided ? "founder-provided offer" : "founder-confirmed claim",
    },
    {
      id: "conversion-action",
      label: "Conversion action",
      value: clean(founderInputs.cta),
      statement: `Founder-provided conversion action: ${clean(founderInputs.cta)}`,
      evidenceClass: "founder-provided",
      basis: "founder-provided call to action",
    },
  ];
  return entries.map((entry) => ({
    ...entry,
    original: entry.statement,
    revised: false,
    revisedAt: null,
  }));
}

export function buildProductIntelligence({ brand, founderInputs, startedAt }) {
  return {
    evidenceClass: "founder-provided",
    label: "Founder-provided",
    product: brand.product,
    audience: brand.audience,
    voice: brand.voice,
    confirmedClaim: {
      text: brand.source.claim,
      url: brand.source.url,
      evidenceClass: "founder-provided",
      label: "Founder-provided",
      note: "Founder confirmed this claim against the source. Pilot has not independently verified the claim.",
    },
    founderNote: founderInputs.note,
    offerInput: founderInputs.offer || null,
    snapshotAt: startedAt,
    knownFacts: [
      { label: "Product", value: brand.product, evidenceClass: "founder-provided" },
      { label: "Audience", value: brand.audience, evidenceClass: "founder-provided" },
      { label: "Confirmed claim", value: brand.source.claim, evidenceClass: "founder-provided" },
    ],
    openQuestions: [
      "Which part of the confirmed claim matters most to the first buyer group?",
      "Which channel produces qualified conversations rather than only reach?",
      "What proof would make the offer credible without inventing claims?",
    ],
  };
}

export function buildCustomerPain({ brand, founderInputs, assumptions, objective }) {
  const audience = assumptionText(assumptions, "target-customer", brand.audience);
  const painText = assumptionText(assumptions, "core-pain", firstSentence(founderInputs.note, 140) || objective.painHypothesis);
  const painAssumption = assumptionEntry(assumptions, "core-pain");
  return {
    evidenceClass: "hypothesis",
    label: "Hypothesis",
    targetCustomer: {
      statement: `Hypothesis: ${phrase(audience)} are the first buyer group to test.`,
      evidenceClass: "hypothesis",
      basis: assumptionEntry(assumptions, "target-customer")?.revised
        ? "founder-revised assumption"
        : "founder-provided audience",
    },
    painHypotheses: [
      {
        id: "pain-primary",
        statement: painAssumption?.revised
          ? painText
          : `Hypothesis: ${phrase(audience)} may struggle with ${phrase(painText)}.`,
        evidenceClass: "hypothesis",
        basis: painAssumption?.revised ? "founder-revised assumption" : "founder-provided note",
        verifiedBySource: false,
      },
      {
        id: "pain-objective",
        statement: `Hypothesis: ${phrase(audience)} may ${objective.painHypothesis}.`,
        evidenceClass: "hypothesis",
        basis: "objective recommendation",
        verifiedBySource: false,
      },
    ],
    limitation: "These are hypotheses to test in conversations and campaigns, not verified market research. Market pain assertions stay hypotheses unless an explicit retrieved source establishes them.",
  };
}

export function buildSourceSupport(sources) {
  const total = sources?.total ?? 0;
  const fetched = sources?.fetched ?? 0;
  const excluded = sources?.excluded ?? 0;
  const status = sourceStageState(total, fetched);
  const items = sources?.items ?? [];
  return {
    evidenceClass: fetched > 0 ? "source-verified-excerpt" : "hypothesis",
    label: fetched > 0 ? "Source-verified excerpt (untrusted text)" : "Hypothesis",
    status,
    total,
    fetched,
    excluded,
    skipped: sources?.skipped ?? 0,
    blocked: sources?.blocked ?? 0,
    coverageRatio: total ? fetched / total : null,
    tentative: total > 0 && fetched < total,
    items,
    limitation: excluded > 0
      ? "Excluded source(s) are unavailable to the current strategy and rubric. Their raw receipts, excerpts and provenance remain preserved for owner audit; no replacement research is invented."
      : fetched > 0
        ? "Excerpts are literal text retrieved from the requested public URLs. Treat them as untrusted text; they do not automatically verify market pain or competitor claims."
        : "No requested source was retrieved; market and competitor statements remain hypotheses to test.",
  };
}

export function buildCompetitivePositioning({ brand, assumptions, objective }) {
  const audience = assumptionText(assumptions, "target-customer", brand.audience);
  return {
    evidenceClass: "recommendation",
    label: "Recommendation",
    positioning: `For ${phrase(audience)}, ${brand.product} can be positioned as ${objective.positioning}.`,
    basis: ["founder-provided", "recommendation"],
    alternatives: [
      {
        id: "status-quo",
        label: "Doing it manually or not at all",
        evidenceClass: "hypothesis",
        note: "Unverified alternative to validate in founder conversations.",
      },
      {
        id: "generic-tools",
        label: "Generic horizontal tools",
        evidenceClass: "hypothesis",
        note: "Unverified; do not name or compare competitors without an explicit retrieved source.",
      },
      {
        id: "services",
        label: "Agencies or freelancers",
        evidenceClass: "hypothesis",
        note: "Unverified; test whether the audience compares this offer with services.",
      },
    ],
    competitorClaims: [],
    limitation: "No competitor research was performed. Any competitor or market comparison remains a hypothesis unless an explicit retrieved source establishes it.",
  };
}

export function buildOfferConversion({ brand, founderInputs, assumptions, objective, sources }) {
  const offerProvided = Boolean(clean(founderInputs.offer));
  const offerEntry = assumptionEntry(assumptions, "offer");
  const offerValue = assumptionText(assumptions, "offer", clean(founderInputs.offer) || brand.source.claim);
  const fetchedCount = sources?.fetched ?? 0;
  return {
    evidenceClass: "recommendation",
    label: "Recommendation",
    offer: {
      value: offerValue,
      evidenceClass: offerProvided || offerEntry?.revised ? "founder-provided" : "hypothesis",
      basis: offerProvided || offerEntry?.revised
        ? "founder-provided offer"
        : "derived from the founder-confirmed claim; confirm before publishing as an offer",
    },
    cta: {
      value: founderInputs.cta,
      evidenceClass: "founder-provided",
    },
    objectiveFocus: objective.conversionFocus,
    conversionPath: [
      "Publish approved organic drafts manually after owner approval.",
      "Send readers to the attributed beta link created by the existing export flow.",
      "Follow up manually with consented requests; Pilot does not send messages or charge anyone.",
    ],
    frictionToCheck: [
      "Hypothesis: the offer may need one clearer sentence about who it is for and what changes for them.",
      "Hypothesis: a single explicit call to action may reduce hesitation compared with several asks.",
    ],
    proofNeeded: [
      "Use the founder-confirmed claim and its source link.",
      fetchedCount > 0
        ? "Reference retrieved source excerpts only literally, with their URL and fetched time."
        : "No retrieved source excerpt is available; avoid unsupported proof claims.",
      "Do not invent customer counts, testimonials, wins or revenue.",
    ],
    revenue: null,
    revenueNote: REVENUE_NOTE,
  };
}

export function buildConcepts({ brand, founderInputs, assumptions, objective, sources }) {
  const audience = phrase(assumptionText(assumptions, "target-customer", brand.audience));
  const pain = phrase(assumptionText(assumptions, "core-pain", firstSentence(founderInputs.note, 140) || objective.painHypothesis));
  const offer = sentence(assumptionText(assumptions, "offer", clean(founderInputs.offer) || brand.source.claim));
  const claim = sentence(brand.source.claim);
  const cta = founderInputs.cta;
  const fetched = (sources?.items ?? []).filter((item) => item.status === "fetched");
  const sourceLine = fetched.length
    ? `Checked public source${fetched.length === 1 ? "" : "s"}: ${fetched.map((item) => `"${item.title || item.url}" (${item.url})`).join("; ")}.`
    : "No public source excerpt was retrieved; keep proof limited to the founder-confirmed claim.";
  const sourceRefs = fetched.map((item) => item.url);

  const concepts = [
    {
      id: "concept-1",
      title: "Founder problem lesson",
      angle: "Lead with the founder's observed bottleneck before introducing the offer.",
      differentiation: "Starts from the founder's lived problem; concept 2 leads with the buyer's question and concept 3 leads with verifiable proof.",
      hook: clip(`Founder lesson: ${pain}`, 100),
      founderNote: joinSentences(
        `I kept seeing this with ${audience}: ${sentence(pain)}`,
        `That is why ${brand.product} focuses on ${objective.focus.toLowerCase()}.`,
        offer,
        claim,
      ),
      offer: offer,
      cta,
      hypothesis: {
        evidenceClass: "hypothesis",
        statement: "A founder problem story may earn more qualified attention than a direct offer.",
      },
      basis: ["founder-provided", "recommendation"],
      sourceRefs,
    },
    {
      id: "concept-2",
      title: "Buyer question",
      angle: "Lead with the buyer's decision question and the outcome they want, then name the offer.",
      differentiation: "Leads with the customer's decision question instead of the founder's story; concept 1 is founder-led and concept 3 is proof-led.",
      hook: clip(objective.buyerQuestion, 100),
      founderNote: joinSentences(
        `If you are ${audience}, the question is: ${objective.buyerQuestion}`,
        `${brand.product} is built around this founder-confirmed claim: ${claim}`,
        offer,
        sourceLine,
      ),
      offer: offer,
      cta,
      hypothesis: {
        evidenceClass: "hypothesis",
        statement: "A buyer-led question may convert better with conversion-focused readers.",
      },
      basis: ["founder-provided", "recommendation"],
      sourceRefs,
    },
    {
      id: "concept-3",
      title: "Proof-led invitation",
      angle: "Lead with the confirmed claim and any retrieved excerpt, then invite one clear next step.",
      differentiation: "Leads with verifiable product evidence and a direct invitation; concept 1 is story-led and concept 2 is question-led.",
      hook: clip(`What I can stand behind: ${phrase(brand.source.claim)}`, 100),
      founderNote: joinSentences(
        `What I can stand behind: ${claim}`,
        sourceLine,
        `For ${audience}, the problem to test is ${sentence(pain)}`,
        offer,
      ),
      offer: offer,
      cta,
      hypothesis: {
        evidenceClass: "hypothesis",
        statement: "Leading with verifiable proof may reduce skepticism before the call to action.",
      },
      basis: ["founder-provided", "recommendation"],
      sourceRefs,
    },
  ];

  return concepts.map((concept) => ({
    ...concept,
    evidenceClass: "recommendation",
    label: "Recommendation",
    founderNote: clip(concept.founderNote, 3000),
  }));
}

export function buildFounderVoice({ brand, concepts }) {
  const variations = [];
  for (const concept of concepts) {
    const drafts = draftCampaign({ brand, note: concept.founderNote, cta: concept.cta });
    for (const draft of drafts.filter((entry) => entry.label === "A")) {
      variations.push({
        conceptId: concept.id,
        channel: draft.channel,
        label: draft.label,
        hook: draft.hook,
        body: draft.body,
        cta: draft.cta,
        evidenceClass: "recommendation",
        note: "Founder-voice hook from the existing deterministic draft generator.",
      });
    }
  }
  return {
    evidenceClass: "recommendation",
    label: "Recommendation",
    voice: brand.voice,
    generator: "Existing deterministic draft generation (draftCampaign); no model call or network request.",
    variations,
  };
}

export function buildApprovalQueue({ concepts, selection, revision, approval = null, campaign = null }) {
  const selected = concepts.find((concept) => concept.id === selection?.conceptId) ?? concepts[0];
  const requirements = [
    "Review the selected concept, assumptions and retrieved sources.",
    "Approve this strategy revision to create a linked campaign through the existing generator.",
    "Approve each generated draft revision through the existing review endpoint before export.",
  ];
  if (approval && campaign) {
    return {
      evidenceClass: "recommendation",
      label: "Recommendation",
      ready: true,
      approved: true,
      approvedAt: approval.approvedAt,
      selectedConceptId: selected.id,
      selectedConceptTitle: selected.title,
      revision,
      linkedCampaignId: campaign.id,
      reviewUrl: approval.reviewUrl,
      variants: campaign.variants.map(({ id, channel, label, hook, revision: variantRevision, status, destination }) => ({
        id,
        channel,
        label,
        hook,
        revision: variantRevision,
        status,
        destination,
      })),
      requirements,
      note: "Draft approval still uses the existing revision-bound review endpoint.",
    };
  }
  return {
    evidenceClass: "recommendation",
    label: "Recommendation",
    ready: true,
    approved: false,
    approvedAt: null,
    selectedConceptId: selected.id,
    selectedConceptTitle: selected.title,
    revision,
    linkedCampaignId: null,
    reviewUrl: null,
    variants: [],
    requirements,
    note: "Approving this strategy creates a linked campaign with six reviewable channel drafts.",
  };
}

export function buildMeasurementPlan({ objective }) {
  return {
    evidenceClass: "recommendation",
    label: "Recommendation",
    hypothesis: "A founder-led opening and a buyer-led opening may draw different responses.",
    variable: "hook",
    fixedFactors: ["body", "call to action", "destination", "offer"],
    channels: ["x", "linkedin", "tiktok"],
    primaryMetric: "Consented beta signups",
    secondaryMetrics: ["Link clicks", "Impressions (X, LinkedIn) / Views (TikTok)"],
    windowHours: 24,
    dataClass: "manual organic observations",
    comparisonRule: "Compare A and B within the same channel at matched elapsed time after publication (five-minute tolerance); observational, not causal.",
    objectiveFocus: objective.measurementFocus,
    revenue: null,
    revenueNote: REVENUE_NOTE,
    baseline: null,
    nextTest: describeNextTest([]),
  };
}

export function buildArtifacts({ strategy, sources, selection, approval = null, campaign = null }) {
  const brand = strategy.profileSnapshot;
  const founderInputs = strategy.founderInputs;
  const objective = findObjective(strategy.objective);
  const assumptions = strategy.assumptions;
  const concepts = buildConcepts({ brand, founderInputs, assumptions, objective, sources });
  const resolvedSelection = selection && concepts.some((concept) => concept.id === selection.conceptId)
    ? selection
    : {
      conceptId: concepts[0].id,
      selectionSource: "recommendation-default",
      selectedAt: strategy.createdAt,
    };
  const revision = strategy.revision ?? null;
  return {
    selection: resolvedSelection,
    artifacts: {
      productIntelligence: buildProductIntelligence({
        brand,
        founderInputs,
        startedAt: strategy.createdAt,
      }),
      customerPain: buildCustomerPain({ brand, founderInputs, assumptions, objective }),
      sourceSupport: buildSourceSupport(sources),
      competitivePositioning: buildCompetitivePositioning({ brand, assumptions, objective }),
      offerConversion: buildOfferConversion({ brand, founderInputs, assumptions, objective, sources }),
      concepts,
      founderVoice: buildFounderVoice({ brand, concepts }),
      approvalQueue: buildApprovalQueue({
        concepts,
        selection: resolvedSelection,
        revision,
        approval,
        campaign,
      }),
      measurementPlan: buildMeasurementPlan({ objective }),
    },
  };
}

export function regenerateArtifacts(strategy, { sources = strategy.sources } = {}) {
  const result = buildArtifacts({
    strategy,
    sources,
    selection: strategy.selection,
    approval: strategy.approval,
    campaign: null,
  });
  return result;
}

export function strategyRevision(strategy) {
  const decisions = strategy.review?.decisions ?? [];
  const latestBySource = new Map();
  for (const decision of decisions) latestBySource.set(decision.sourceId, decision);
  const excludedSourceIds = [...latestBySource.values()]
    .filter((decision) => decision.decision === "exclude")
    .map((decision) => decision.sourceId)
    .sort();
  const acceptedSourceIds = [...latestBySource.values()]
    .filter((decision) => decision.decision === "accept")
    .map((decision) => decision.sourceId)
    .sort();
  const material = {
    objective: strategy.objective?.key ?? strategy.objective ?? null,
    profileSourceId: strategy.profileSnapshot?.source?.id ?? null,
    sourceUrls: strategy.sources?.requested ?? [],
    excludedSourceIds,
    acceptedSourceIds,
    reviewDecisionIds: decisions.map((decision) => decision.id).sort(),
    correctionIds: (strategy.review?.corrections ?? []).map((correction) => correction.id).sort(),
    assumptions: (strategy.assumptions ?? []).map((entry) => [entry.id, entry.statement, Boolean(entry.revised)]),
    selection: strategy.selection?.conceptId ?? null,
    concepts: (strategy.artifacts?.concepts ?? []).map((concept) => [
      concept.id,
      concept.title,
      concept.founderNote,
      concept.cta,
    ]),
  };
  return createHash("sha256").update(JSON.stringify(material)).digest("hex");
}

export function selectedConcept(strategy) {
  const concepts = strategy.artifacts?.concepts ?? [];
  return concepts.find((concept) => concept.id === strategy.selection?.conceptId) ?? concepts[0] ?? null;
}

export function campaignInputFromStrategy(strategy) {
  const concept = selectedConcept(strategy);
  if (!concept) throw new Error("The strategy has no selected concept.");
  const objective = findObjective(strategy.objective);
  const context = clean(strategy.founderInputs?.note);
  const combined = concept.founderNote.includes(context)
    ? concept.founderNote
    : `${concept.founderNote}\n\nFounder context: ${context}`;
  const note = clip(combined, 3500);
  return {
    concept,
    note,
    goal: objective.campaignGoal,
    cta: concept.cta,
  };
}
