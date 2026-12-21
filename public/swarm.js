// THE SWARM — owner-only, event-driven Growth Factory pipeline view.
// Pure reducer (deriveSwarmState) is exported for Node tests and browser use.
// All presentation derives from persisted strategy.events sequence/time plus
// stage/source/artifact snapshots. No model calls, no external browser fetches,
// no fabricated agents or activity.

const SVG_NS = "http://www.w3.org/2000/svg";

const STAGE_KEYS = Object.freeze([
  "product-intelligence",
  "customer-pain",
  "source-support",
  "competitive-positioning",
  "offer-conversion",
  "campaign-concepts",
  "founder-voice",
  "approval-queue",
  "measurement-plan",
]);

const STAGE_TITLES = Object.freeze({
  "product-intelligence": "Product intelligence",
  "customer-pain": "Target customer & pain hypotheses",
  "source-support": "Retrieved sources & support",
  "competitive-positioning": "Competitive positioning",
  "offer-conversion": "Offer & conversion",
  "campaign-concepts": "3 campaign concepts",
  "founder-voice": "Founder-voice variations",
  "approval-queue": "Approval-ready queue",
  "measurement-plan": "Experiment measurement plan",
});

const STAGE_ARTIFACT = Object.freeze({
  "product-intelligence": "productIntelligence",
  "customer-pain": "customerPain",
  "source-support": "sourceSupport",
  "competitive-positioning": "competitivePositioning",
  "offer-conversion": "offerConversion",
  "campaign-concepts": "concepts",
  "founder-voice": "founderVoice",
  "approval-queue": "approvalQueue",
  "measurement-plan": "measurementPlan",
});

const ARTIFACT_NAMES = Object.freeze([
  "productIntelligence",
  "customerPain",
  "sourceSupport",
  "competitivePositioning",
  "offerConversion",
  "concepts",
  "founderVoice",
  "approvalQueue",
  "measurementPlan",
]);

// Mutable artifacts that later persisted edits can change. During replay, if an
// affecting edit exists after the cursor, the current snapshot must not be
// presented as historical content.
const MUTATION_AFFECTS = Object.freeze({
  "assumption.revised": [
    "customerPain",
    "competitivePositioning",
    "offerConversion",
    "concepts",
    "founderVoice",
    "approvalQueue",
  ],
  "concept.selected": ["approvalQueue"],
  "strategy.approved": ["approvalQueue"],
  "evidence.reviewed": ["sourceSupport", "offerConversion", "concepts", "founderVoice", "approvalQueue"],
  "evidence.corrected": ["approvalQueue"],
});

const OPPORTUNITY_EVENT_TYPES = new Set([
  "opportunity.created",
  "opportunity.updated",
  "opportunity.qualified",
  "evidence.reviewed",
  "evidence.corrected",
  "assessment.updated",
  "assessment.why-now",
  "lead.qualified",
  "payment.recorded",
]);

const FOCUS_TYPES = new Set([
  "strategy.created",
  "stage.started",
  "stage.completed",
  "stage.partial",
  "stage.blocked",
  "source.requested",
  "source.fetched",
  "source.skipped",
  "source.blocked",
  "strategy.completed",
  "strategy.blocked",
  "strategy.interrupted",
  "strategy.cancelled",
  "concept.selected",
  "assumption.revised",
  "strategy.approved",
  "draft.approved",
  "opportunity.created",
  "opportunity.updated",
  "opportunity.qualified",
  "evidence.reviewed",
  "evidence.corrected",
  "assessment.updated",
  "assessment.why-now",
  "lead.qualified",
  "payment.recorded",
]);

const TERMINAL_STAGE_STATES = new Set(["complete", "partial", "blocked", "interrupted", "cancelled"]);

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return "Unknown size";
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatEventTime(value) {
  if (!value) return "Not recorded";
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return String(value);
  return parsed.toLocaleString();
}

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

function phaseLabelFor({ started, running, status, activeStage, lastCompletedStage }) {
  if (!started) return "No persisted events yet";
  if (running) {
    if (activeStage) return `Running · ${activeStage.title}`;
    if (lastCompletedStage) return `Running · after ${lastCompletedStage.title}`;
    return "Running · starting";
  }
  const statusLabel = status === "complete"
    ? "Complete"
    : status === "partial"
      ? "Complete (tentative)"
      : status === "blocked"
        ? "Blocked"
        : status === "interrupted"
          ? "Interrupted"
          : status === "cancelled"
            ? "Cancelled"
            : status;
  return lastCompletedStage ? `${statusLabel} · ${lastCompletedStage.title}` : statusLabel;
}

export function deriveSwarmState(strategy, options = {}) {
  const cursor = Number.isFinite(options.cursorSequence) ? options.cursorSequence : Infinity;
  const allEvents = Array.isArray(strategy?.events)
    ? [...strategy.events].sort((left, right) => left.sequence - right.sequence)
    : [];
  const revealed = allEvents.filter((event) => event.sequence <= cursor);
  const revealedSequence = revealed.length ? revealed[revealed.length - 1].sequence : null;
  const atLiveEdge = revealed.length === allEvents.length;
  const totalRequested = strategy?.sources?.total ?? strategy?.founderInputs?.sources?.length ?? 0;

  const stageDefs = Array.isArray(strategy?.stages) && strategy.stages.length
    ? strategy.stages.map((stage) => ({
      key: stage.key,
      title: stage.title || STAGE_TITLES[stage.key] || stage.key,
    }))
    : STAGE_KEYS.map((key) => ({ key, title: STAGE_TITLES[key] }));

  const stageMap = new Map(stageDefs.map((stage) => [stage.key, {
    key: stage.key,
    title: stage.title,
    state: "pending",
    startedAt: null,
    completedAt: null,
    message: "",
    revealed: false,
  }]));

  let started = false;
  let terminalSeen = false;
  let runStatus = "running";

  const sourceByUrl = new Map();
  const sourceOrder = [];
  const sourceReviews = new Map();

  for (const event of revealed) {
    if (event.type === "strategy.created") {
      started = true;
    } else if (event.type === "stage.started") {
      started = true;
      const stage = stageMap.get(event.stage);
      if (stage) {
        stage.state = "running";
        stage.startedAt = event.at ?? null;
        stage.message = event.message ?? "";
        stage.revealed = true;
      }
    } else if (event.type === "stage.completed" || event.type === "stage.partial" || event.type === "stage.blocked") {
      started = true;
      const stage = stageMap.get(event.stage);
      if (stage) {
        stage.state = event.type === "stage.completed"
          ? "complete"
          : event.type === "stage.partial"
            ? "partial"
            : "blocked";
        stage.completedAt = event.at ?? null;
        stage.message = event.message ?? "";
        stage.revealed = true;
      }
    } else if (event.type === "source.requested") {
      started = true;
      const item = (strategy?.sources?.items ?? []).find((entry) => entry.url === event.url) ?? null;
      const existing = sourceByUrl.get(event.url) ?? null;
      const record = {
        id: `source:${event.url}`,
        url: event.url,
        host: event.host || item?.host || hostOf(event.url),
        status: "requested",
        isArrival: false,
        title: null,
        excerpt: null,
        fetchedAt: null,
        bytes: null,
        httpStatus: null,
        contentType: null,
        contentHash: null,
        receipt: null,
        reason: "",
        message: event.message ?? "",
        eventSequence: event.sequence,
        eventAt: event.at ?? null,
        requestedAt: event.requestedAt ?? event.at ?? null,
        sourceId: event.sourceId ?? existing?.sourceId ?? null,
        label: "Requested source · awaiting server retrieval",
      };
      if (!sourceByUrl.has(event.url)) sourceOrder.push(event.url);
      sourceByUrl.set(event.url, record);
    } else if (event.type === "source.fetched" || event.type === "source.skipped" || event.type === "source.blocked") {
      started = true;
      const item = (strategy?.sources?.items ?? []).find((entry) => entry.url === event.url) ?? null;
      const previous = sourceByUrl.get(event.url) ?? null;
      const status = event.type === "source.fetched"
        ? "fetched"
        : event.type === "source.skipped"
          ? "skipped"
          : "blocked";
      const fetched = status === "fetched";
      const receipt = fetched ? (item?.receipt ?? null) : null;
      const record = {
        id: `source:${event.url}`,
        url: event.url,
        host: item?.host || hostOf(event.url),
        status,
        isArrival: fetched,
        title: fetched ? (item?.title ?? null) : null,
        excerpt: fetched ? (item?.excerpt ?? null) : null,
        fetchedAt: fetched ? (item?.fetchedAt ?? receipt?.fetchedAt ?? event.at ?? null) : null,
        bytes: fetched ? (receipt?.bytes ?? null) : null,
        httpStatus: fetched ? (receipt?.httpStatus ?? null) : null,
        contentType: fetched ? (receipt?.contentType ?? null) : null,
        contentHash: fetched ? (receipt?.contentHash ?? null) : null,
        receipt,
        reason: fetched ? "" : (item?.reason || event.message || ""),
        message: event.message ?? "",
        eventSequence: event.sequence,
        eventAt: event.at ?? null,
        requestedAt: previous?.requestedAt ?? null,
        sourceId: event.sourceId ?? previous?.sourceId ?? null,
        label: fetched
          ? "Server HTTPS retrieval"
          : status === "blocked"
            ? "Blocked retrieval record"
            : "Skipped source record",
      };
      if (!sourceByUrl.has(event.url)) sourceOrder.push(event.url);
      sourceByUrl.set(event.url, record);
    } else if (event.type === "evidence.reviewed") {
      if (event.url) {
        sourceReviews.set(event.url, {
          decision: event.decision ?? null,
          reason: event.reason ?? "",
          at: event.at ?? null,
          sequence: event.sequence,
        });
      }
    } else if (event.type === "strategy.completed") {
      terminalSeen = true;
      runStatus = event.status ?? "complete";
    } else if (event.type === "strategy.blocked") {
      terminalSeen = true;
      runStatus = "blocked";
    } else if (event.type === "strategy.interrupted") {
      terminalSeen = true;
      runStatus = "interrupted";
      for (const stage of stageMap.values()) {
        if (stage.state === "running") {
          stage.state = "interrupted";
          stage.completedAt = event.at ?? stage.completedAt;
          stage.message = event.message ?? stage.message;
        }
      }
    } else if (event.type === "strategy.cancelled") {
      terminalSeen = true;
      runStatus = "cancelled";
      for (const stage of stageMap.values()) {
        if (stage.state === "running") {
          stage.state = "cancelled";
          stage.completedAt = event.at ?? stage.completedAt;
          stage.message = event.message ?? stage.message;
        }
      }
    }
  }

  const stages = stageDefs.map((definition) => stageMap.get(definition.key));
  const running = started && !terminalSeen;
  const status = !started ? "empty" : terminalSeen ? runStatus : "running";
  const activeStage = stages.find((stage) => stage.state === "running") ?? null;
  const lastCompletedStage = [...stages].reverse()
    .find((stage) => TERMINAL_STAGE_STATES.has(stage.state)) ?? null;
  const phaseLabel = phaseLabelFor({ started, running, status, activeStage, lastCompletedStage });

  const sources = sourceOrder.map((url) => {
    const source = sourceByUrl.get(url);
    const review = sourceReviews.get(url) ?? null;
    const reviewStatus = review?.decision === "exclude"
      ? "excluded"
      : review?.decision === "accept"
        ? "accepted"
        : "unreviewed";
    return {
      ...source,
      reviewStatus,
      excluded: reviewStatus === "excluded",
      reviewReason: review?.reason ?? null,
    };
  });
  const pendingSourceCount = started ? Math.max(0, totalRequested - sources.length) : 0;
  const requestedSourceCount = sources.filter((source) => source.status === "requested").length;

  const snapshot = strategy?.artifacts ?? {};
  const artifacts = {};
  for (const stageKey of STAGE_KEYS) {
    const artifactName = STAGE_ARTIFACT[stageKey];
    const stage = stageMap.get(stageKey);
    const finished = Boolean(stage && ["complete", "partial", "blocked"].includes(stage.state));
    const rawData = snapshot[artifactName] ?? null;
    const hasData = artifactName === "concepts"
      ? Array.isArray(rawData) && rawData.length > 0
      : Boolean(rawData);
    const available = Boolean(finished && hasData);
    const stale = Boolean(available && allEvents.some((event) =>
      event.sequence > cursor && (MUTATION_AFFECTS[event.type]?.includes(artifactName) ?? false)));
    artifacts[artifactName] = {
      available,
      stale,
      data: available && !stale ? rawData : null,
    };
  }
  const revisionStale = Boolean(started && allEvents.some((event) =>
    event.sequence > cursor && (event.type === "concept.selected" || event.type === "assumption.revised")));
  const artifactsStale = ARTIFACT_NAMES.some((name) => artifacts[name]?.stale);
  const notices = [];
  if (artifactsStale) {
    notices.push("Later edits changed current mutable artifacts. They stay hidden during replay until the replay reaches those edit events.");
  }

  let selection = null;
  let concepts = [];
  const conceptsEntry = artifacts.concepts;
  if (conceptsEntry.available && !conceptsEntry.stale) {
    const data = conceptsEntry.data ?? [];
    const revealedSelection = [...revealed].reverse().find((event) => event.type === "concept.selected");
    let conceptId = revealedSelection?.conceptId ?? data[0]?.id ?? null;
    let selectionSource = revealedSelection ? "founder" : "recommendation-default";
    if (!data.some((concept) => concept.id === conceptId)) {
      conceptId = data[0]?.id ?? null;
      selectionSource = "recommendation-default";
    }
    selection = conceptId ? { conceptId, selectionSource } : null;
    concepts = data.map((concept) => ({
      ...concept,
      selected: concept.id === conceptId,
      selectionSource: concept.id === conceptId ? selectionSource : null,
    }));
  }

  const approvalEvent = [...revealed].reverse().find((event) => event.type === "strategy.approved") ?? null;
  const approved = Boolean(approvalEvent);
  const approval = approved
    ? {
      approvedAt: approvalEvent.at ?? strategy?.approval?.approvedAt ?? null,
      campaignId: approvalEvent.campaignId ?? strategy?.approval?.campaignId ?? null,
      reviewUrl: strategy?.approval?.reviewUrl ?? null,
    }
    : null;

  const opportunityCreatedEvent = revealed.find((event) => event.type === "opportunity.created") ?? null;
  const latestOpportunityEvent = [...revealed].reverse()
    .find((event) => OPPORTUNITY_EVENT_TYPES.has(event.type)) ?? null;
  let opportunity = null;
  if (opportunityCreatedEvent) {
    const laterOpportunityEvent = allEvents.some((event) =>
      event.sequence > cursor && OPPORTUNITY_EVENT_TYPES.has(event.type));
    const current = strategy?.opportunity ?? null;
    if (laterOpportunityEvent) {
      opportunity = {
        id: current?.id ?? opportunityCreatedEvent.opportunityId ?? null,
        status: latestOpportunityEvent?.status ?? opportunityCreatedEvent.status ?? current?.status ?? "context-only",
        stale: true,
        evidenceSourceRefs: opportunityCreatedEvent.evidenceSourceRefs ?? [],
        fields: [],
        nextActions: [],
        evidence: [],
        qualification: latestOpportunityEvent?.type === "opportunity.qualified"
          ? {
            status: latestOpportunityEvent.status ?? "unqualified",
            qualified: Boolean(latestOpportunityEvent.qualified),
          }
          : null,
        commercial: null,
        message: "Later opportunity updates stay hidden during replay until the cursor reaches them.",
      };
    } else if (current) {
      opportunity = { ...current, stale: false };
    } else {
      opportunity = {
        id: opportunityCreatedEvent.opportunityId ?? null,
        status: opportunityCreatedEvent.status ?? "context-only",
        stale: false,
        evidenceSourceRefs: opportunityCreatedEvent.evidenceSourceRefs ?? [],
        fields: [],
        nextActions: [],
        evidence: [],
        qualification: null,
        commercial: null,
      };
    }
  }

  let focus = null;
  const latestFocusEvent = [...revealed].reverse().find((event) => FOCUS_TYPES.has(event.type)) ?? null;
  if (latestFocusEvent) {
    let target = null;
    if (latestFocusEvent.type === "strategy.created") {
      target = "origin";
    } else if (latestFocusEvent.type.startsWith("stage.")) {
      target = `stage:${latestFocusEvent.stage}`;
    } else if (latestFocusEvent.type.startsWith("source.")) {
      target = `source:${latestFocusEvent.url}`;
    } else if (latestFocusEvent.type === "concept.selected") {
      target = concepts.length ? `concept:${latestFocusEvent.conceptId}` : "stage:campaign-concepts";
    } else if (latestFocusEvent.type === "assumption.revised") {
      target = "stage:customer-pain";
    } else if (OPPORTUNITY_EVENT_TYPES.has(latestFocusEvent.type)) {
      target = "opportunity";
    } else if (latestFocusEvent.type === "strategy.approved" || latestFocusEvent.type === "draft.approved") {
      target = "stage:approval-queue";
    } else if (latestFocusEvent.type === "strategy.completed") {
      target = lastCompletedStage ? `stage:${lastCompletedStage.key}` : "origin";
    } else if (
      latestFocusEvent.type === "strategy.blocked" ||
      latestFocusEvent.type === "strategy.interrupted" ||
      latestFocusEvent.type === "strategy.cancelled"
    ) {
      target = activeStage
        ? `stage:${activeStage.key}`
        : lastCompletedStage
          ? `stage:${lastCompletedStage.key}`
          : "origin";
    }
    if (target) {
      focus = {
        label: "Pipeline focus",
        target,
        sequence: latestFocusEvent.sequence,
        at: latestFocusEvent.at ?? null,
        type: latestFocusEvent.type,
        message: latestFocusEvent.message ?? "",
      };
    }
  }

  const edges = [];
  if (started) {
    edges.push({
      id: "origin->stage:product-intelligence",
      from: "origin",
      to: "stage:product-intelligence",
      kind: "input",
      label: "Founder input snapshot",
    });
    for (let index = 0; index < stageDefs.length - 1; index += 1) {
      const from = stageDefs[index].key;
      const to = stageDefs[index + 1].key;
      edges.push({
        id: `stage:${from}->stage:${to}`,
        from: `stage:${from}`,
        to: `stage:${to}`,
        kind: "process",
        label: "Documented process step",
      });
    }
    for (const source of sources) {
      if (!source.isArrival || source.excluded) continue;
      edges.push({
        id: `source:${source.url}->stage:source-support`,
        from: `source:${source.url}`,
        to: "stage:source-support",
        kind: "source-evidence",
        label: "Server HTTPS retrieval → evidence step",
      });
    }
    if (concepts.length) {
      for (const concept of concepts) {
        edges.push({
          id: `stage:campaign-concepts->concept:${concept.id}`,
          from: "stage:campaign-concepts",
          to: `concept:${concept.id}`,
          kind: "concept",
          label: "Documented concept step → strategy choice",
        });
        for (const ref of Array.isArray(concept.sourceRefs) ? concept.sourceRefs : []) {
          const source = sources.find((entry) => entry.url === ref && entry.isArrival && !entry.excluded);
          if (!source) continue;
          edges.push({
            id: `source:${ref}->concept:${concept.id}`,
            from: `source:${source.url}`,
            to: `concept:${concept.id}`,
            kind: "source-ref",
            label: "Explicit sourceRef (not claim verification)",
          });
        }
      }
    }
    if (opportunity) {
      const excludedUrls = new Set(
        sources.filter((entry) => entry.excluded).map((entry) => entry.url),
      );
      const sourceRefs = (opportunity.stale
        ? (opportunity.evidenceSourceRefs ?? [])
        : (opportunity.evidence ?? []).map((item) => item.sourceUrl))
        .filter((ref) => !excludedUrls.has(ref));
      for (const ref of new Set(sourceRefs)) {
        const source = sources.find((entry) => entry.url === ref && entry.isArrival && !entry.excluded);
        if (!source) continue;
        edges.push({
          id: `source:${ref}->opportunity`,
          from: `source:${source.url}`,
          to: "opportunity",
          kind: "opportunity-evidence",
          label: "Explicit sourceRef (not claim verification)",
        });
      }
      const selectionPersisted = revealed.some((event) => event.type === "concept.selected") || approved;
      if (selectionPersisted && selection?.conceptId && concepts.some((concept) => concept.id === selection.conceptId)) {
        edges.push({
          id: `opportunity->concept:${selection.conceptId}`,
          from: "opportunity",
          to: `concept:${selection.conceptId}`,
          kind: "opportunity-strategy",
          label: "Persisted strategy selection",
        });
      }
      if (approved) {
        edges.push({
          id: "opportunity->stage:approval-queue",
          from: "opportunity",
          to: "stage:approval-queue",
          kind: "opportunity-campaign",
          label: "Approved strategy → linked campaign",
        });
      }
    }
  }
  const dedupedEdges = [];
  const seenEdges = new Set();
  for (const edge of edges) {
    if (seenEdges.has(edge.id)) continue;
    seenEdges.add(edge.id);
    dedupedEdges.push(edge);
  }

  return {
    hasStrategy: Boolean(strategy),
    empty: !started,
    revealedEvents: revealed.length,
    totalEvents: allEvents.length,
    revealedSequence,
    atLiveEdge,
    running,
    status,
    activeStage: activeStage ? { key: activeStage.key, title: activeStage.title, state: activeStage.state } : null,
    lastCompletedStage: lastCompletedStage
      ? { key: lastCompletedStage.key, title: lastCompletedStage.title, state: lastCompletedStage.state }
      : null,
    phaseLabel,
    objectiveLabel: strategy?.objective?.label ?? "",
    product: strategy?.profileSnapshot?.product ?? "",
    stages,
    sources,
    pendingSourceCount,
    requestedSourceCount,
    sourceRequestsTotal: totalRequested,
    artifacts,
    artifactsStale,
    revisionStale,
    notices,
    concepts,
    selection,
    approved,
    approval,
    opportunity,
    focus,
    edges: dedupedEdges,
  };
}

// ---------------------------------------------------------------------------
// Browser presentation layer
// ---------------------------------------------------------------------------

const LAYOUT = Object.freeze({
  worldWidth: 2400,
  worldHeight: 1680,
  origin: { x: 30, y: 500, w: 260 },
  stageW: 280,
  stagePositions: Object.freeze({
    "product-intelligence": [340, 90],
    "customer-pain": [670, 90],
    "source-support": [1000, 90],
    "competitive-positioning": [340, 470],
    "offer-conversion": [670, 470],
    "campaign-concepts": [1000, 470],
    "founder-voice": [340, 850],
    "approval-queue": [670, 850],
    "measurement-plan": [1000, 850],
  }),
  sourceY: 1240,
  sourceStartX: 340,
  sourceGap: 280,
  sourceW: 250,
  conceptDeck: { x: 1360, y: 470, w: 960 },
  conceptY: 700,
  conceptStartX: 1360,
  conceptGap: 330,
  conceptW: 300,
  choicesCenter: { x: 1840, y: 800 },
  opportunity: { x: 1740, y: 1230, w: 600 },
});

function makePill(text, className) {
  const pill = document.createElement("span");
  pill.className = `pill ${className ?? ""}`.trim();
  pill.textContent = text ?? "";
  return pill;
}

function para(text, className) {
  const element = document.createElement("p");
  if (className) element.className = className;
  element.textContent = text ?? "";
  return element;
}

function metaLine(label, value, className) {
  const row = document.createElement("p");
  row.className = `swarm-meta ${className ?? ""}`.trim();
  const labelEl = document.createElement("span");
  labelEl.className = "swarm-meta-label";
  labelEl.textContent = `${label}: `;
  const valueEl = document.createElement("span");
  valueEl.className = "swarm-meta-value";
  valueEl.textContent = value ?? "";
  row.append(labelEl, valueEl);
  return row;
}

function artifactLabel(stageKey, derived) {
  if (stageKey === "product-intelligence") return { text: "Founder-provided", className: "label-founder-provided" };
  if (stageKey === "customer-pain") return { text: "Hypothesis", className: "label-hypothesis" };
  if (stageKey === "source-support") {
    const fetched = derived.sources.filter((source) => source.status === "fetched").length;
    return fetched > 0
      ? { text: "Source-verified excerpt", className: "label-source-verified-excerpt" }
      : { text: "Hypothesis", className: "label-hypothesis" };
  }
  return { text: "Recommendation", className: "label-recommendation" };
}

export function replayIsReadOnly(mode, { dispatchEnabled = false } = {}) {
  return mode === "replay" && Boolean(dispatchEnabled);
}

export function createSwarm({
  root,
  statusEl,
  toolbarEl,
  emptyEl,
  noticeEl,
  focusEl,
  worldEl,
  dispatchEnabled = false,
  progressEl: passedProgressEl,
  onSelectConcept,
  onApprove,
  onInspectStage,
  onModeChange,
} = {}) {
  if (!root || !worldEl || !toolbarEl || !statusEl || !emptyEl || !noticeEl || !focusEl) {
    return { update() {}, destroy() {} };
  }

  const viewport = root;
  const world = worldEl;
  const progressEl = passedProgressEl ?? document.createElement("span");
  progressEl.className = "swarm-progress";
  const state = {
    strategy: null,
    strategyId: null,
    busy: false,
    derived: null,
    mode: "live",
    dispatchEnabled: Boolean(dispatchEnabled),
    paused: false,
    frozenSequence: null,
    replayCursor: 0,
    replayTimer: null,
    follow: true,
    zoom: 0.82,
    panX: 0,
    panY: 0,
    viewportW: 960,
    viewportH: 540,
    lastCenter: null,
    pointer: null,
    dragging: false,
    openSources: new Set(),
    nodeElements: new Map(),
    edgeLayer: null,
    previousFocusKey: null,
    previousConceptsAvailable: false,
    conceptTransitionUntil: 0,
    reduceMotion: false,
    resizeObserver: null,
    motionQuery: null,
    controls: {},
  };

  const controls = {};
  state.controls = controls;

  function defaultZoom() {
    return (state.viewportW || 960) < 640 ? 0.66 : 0.82;
  }

  function measureViewport() {
    const rect = viewport.getBoundingClientRect();
    const width = Math.round(rect.width);
    const height = Math.round(rect.height);
    state.viewportW = width > 1 ? width : 960;
    state.viewportH = height > 1 ? height : 540;
  }

  function updateMotionPreference() {
    state.reduceMotion = Boolean(state.motionQuery?.matches);
  }

  function effectiveCursor() {
    if (state.mode === "replay") return state.replayCursor;
    if (state.paused && state.frozenSequence !== null) return state.frozenSequence;
    return Infinity;
  }

  function canEditStrategy() {
    const strategy = state.strategy;
    if (!strategy || state.busy) return false;
    if (strategy.status === "running" || strategy.status === "interrupted") return false;
    if (!strategy.usable) return false;
    if (strategy.approval) return false;
    if (replayIsReadOnly(state.mode, { dispatchEnabled: state.dispatchEnabled })) return false;
    return true;
  }

  function clampPan() {
    const scaledW = LAYOUT.worldWidth * state.zoom;
    const scaledH = LAYOUT.worldHeight * state.zoom;
    const margin = 140;
    if (scaledW <= state.viewportW) {
      state.panX = (state.viewportW - scaledW) / 2;
    } else {
      state.panX = Math.min(margin, Math.max(state.viewportW - scaledW - margin, state.panX));
    }
    if (scaledH <= state.viewportH) {
      state.panY = (state.viewportH - scaledH) / 2;
    } else {
      state.panY = Math.min(margin, Math.max(state.viewportH - scaledH - margin, state.panY));
    }
  }

  function applyTransform() {
    world.style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoom})`;
    positionFocusPointer();
  }

  function positionFocusPointer() {
    const focus = state.derived?.focus;
    if (!focus || focusEl.hidden) return;
    const target = state.nodeElements.get(focus.target);
    if (!target) {
      focusEl.hidden = true;
      return;
    }
    const worldX = target.offsetLeft + target.offsetWidth / 2;
    const worldY = target.offsetTop;
    focusEl.style.left = `${state.panX + worldX * state.zoom}px`;
    focusEl.style.top = `${state.panY + worldY * state.zoom - 10}px`;
  }

  function centerOnPoint(worldX, worldY, { instant = false } = {}) {
    state.lastCenter = { worldX, worldY };
    state.panX = state.viewportW / 2 - worldX * state.zoom;
    state.panY = state.viewportH / 2 - worldY * state.zoom;
    clampPan();
    if (instant || state.reduceMotion) {
      world.style.transition = "none";
      applyTransform();
      world.style.transition = "";
    } else {
      world.style.transition = "transform 520ms cubic-bezier(.22,.8,.24,1)";
      applyTransform();
      window.setTimeout(() => {
        if (!state.dragging) world.style.transition = "";
      }, 540);
    }
  }

  function centerOnNode(nodeId, options = {}) {
    const element = state.nodeElements.get(nodeId);
    if (!element) return;
    const worldX = element.offsetLeft + element.offsetWidth / 2 + (options.offsetX ?? 0);
    const worldY = element.offsetTop + element.offsetHeight / 2 + (options.offsetY ?? 0);
    centerOnPoint(worldX, worldY, options);
  }

  function setZoom(nextZoom) {
    const clamped = Math.min(1.45, Math.max(0.32, nextZoom));
    if (Math.abs(clamped - state.zoom) < 0.001) return;
    if (state.follow && state.lastCenter) {
      const center = state.lastCenter;
      state.zoom = clamped;
      centerOnPoint(center.worldX, center.worldY, { instant: true });
      return;
    }
    const cx = state.viewportW / 2;
    const cy = state.viewportH / 2;
    const worldX = (cx - state.panX) / state.zoom;
    const worldY = (cy - state.panY) / state.zoom;
    state.zoom = clamped;
    state.panX = cx - worldX * state.zoom;
    state.panY = cy - worldY * state.zoom;
    clampPan();
    applyTransform();
  }

  function resetView() {
    state.zoom = defaultZoom();
    const derived = state.derived;
    if (derived?.concepts?.length === 3) {
      centerOnPoint(LAYOUT.choicesCenter.x, LAYOUT.choicesCenter.y, { instant: state.reduceMotion });
    } else if (derived?.focus?.target) {
      centerOnNode(derived.focus.target, { instant: state.reduceMotion });
    } else {
      centerOnPoint(LAYOUT.origin.x + 130, LAYOUT.origin.y + 120, { instant: state.reduceMotion });
    }
  }

  function updateFollowButton() {
    if (!controls.follow) return;
    controls.follow.textContent = `Follow: ${state.follow ? "on" : "off"}`;
    controls.follow.setAttribute("aria-pressed", String(state.follow));
  }

  function panBy(dx, dy) {
    if (state.follow) {
      state.follow = false;
      updateFollowButton();
    }
    state.panX += dx;
    state.panY += dy;
    clampPan();
    world.style.transition = "none";
    applyTransform();
  }

  function clearReplayTimer() {
    if (state.replayTimer) {
      window.clearTimeout(state.replayTimer);
      state.replayTimer = null;
    }
  }

  function nextSequenceAfter(cursor) {
    const events = Array.isArray(state.strategy?.events) ? state.strategy.events : [];
    const next = events.find((event) => event.sequence > cursor);
    return next ? next.sequence : null;
  }

  function scheduleReplay() {
    clearReplayTimer();
    if (state.mode !== "replay" || state.paused) return;
    const next = nextSequenceAfter(state.replayCursor);
    if (next === null) return;
    state.replayTimer = window.setTimeout(() => {
      state.replayTimer = null;
      if (state.mode !== "replay" || state.paused) return;
      state.replayCursor = next;
      render();
      scheduleReplay();
    }, state.reduceMotion ? 450 : 680);
  }

  function startReplay() {
    if (!state.strategy?.events?.length) return;
    clearReplayTimer();
    state.mode = "replay";
    state.paused = false;
    state.frozenSequence = null;
    state.replayCursor = 0;
    state.previousFocusKey = null;
    state.previousConceptsAvailable = false;
    state.conceptTransitionUntil = 0;
    onModeChange?.(state.mode);
    render({ initial: true });
    scheduleReplay();
  }

  function exitReplay() {
    clearReplayTimer();
    state.mode = "live";
    state.paused = false;
    state.frozenSequence = null;
    state.replayCursor = 0;
    onModeChange?.(state.mode);
    render();
    if (state.follow && state.derived?.focus?.target) {
      centerOnNode(state.derived.focus.target, { instant: state.reduceMotion });
    }
  }

  function stepReplay() {
    if (state.mode !== "replay") return;
    clearReplayTimer();
    state.paused = true;
    const next = nextSequenceAfter(state.replayCursor);
    if (next !== null) state.replayCursor = next;
    render();
  }

  function togglePause() {
    if (!state.derived?.revealedEvents && !state.strategy?.events?.length) return;
    if (state.mode === "replay") {
      state.paused = !state.paused;
      if (state.paused) clearReplayTimer();
      else scheduleReplay();
      render();
      return;
    }
    if (!state.paused) {
      state.paused = true;
      state.frozenSequence = state.derived?.revealedSequence ?? 0;
    } else {
      state.paused = false;
      state.frozenSequence = null;
    }
    render();
  }

  function makeControl(text, className, onClick, ariaLabel) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `swarm-control ${className ?? ""}`.trim();
    button.textContent = text;
    if (ariaLabel) button.setAttribute("aria-label", ariaLabel);
    button.addEventListener("click", onClick);
    toolbarEl.append(button);
    return button;
  }

  function buildToolbar() {
    toolbarEl.replaceChildren();
    controls.follow = makeControl("Follow: on", "swarm-toggle", () => {
      state.follow = !state.follow;
      updateFollowButton();
      if (state.follow && state.derived?.focus?.target) {
        centerOnNode(state.derived.focus.target, { instant: state.reduceMotion });
      }
    }, "Toggle following the Pipeline focus");
    controls.follow.setAttribute("aria-pressed", "true");

    controls.pause = makeControl("Pause presentation", "swarm-toggle", () => togglePause());
    controls.step = makeControl("Step event", "swarm-step", () => stepReplay(), "Step one persisted event in replay");
    controls.step.hidden = true;
    controls.replay = makeControl("Replay of persisted events", "swarm-replay", () => {
      if (state.mode === "replay") exitReplay();
      else startReplay();
    }, state.dispatchEnabled
      ? "Replay persisted events as read-only; Return to live to select or approve"
      : "Replay persisted events as a local presentation only");
    controls.zoomOut = makeControl("−", "swarm-zoom", () => setZoom(state.zoom - 0.12), "Zoom out");
    controls.zoomIn = makeControl("+", "swarm-zoom", () => setZoom(state.zoom + 0.12), "Zoom in");
    controls.reset = makeControl("Reset view", "swarm-reset", () => resetView(), "Reset zoom and pan");
    controls.choices = makeControl("Strategy choices (3)", "swarm-choices", () => {
      centerOnPoint(LAYOUT.choicesCenter.x, LAYOUT.choicesCenter.y, { instant: state.reduceMotion });
    }, "Show the three strategy choices");
    controls.choices.hidden = true;

    const panGroup = document.createElement("div");
    panGroup.className = "swarm-pan-group";
    panGroup.setAttribute("role", "group");
    panGroup.setAttribute("aria-label", "Pan the pipeline world");
    const panButtons = [
      ["←", "Pan left", 80, 0],
      ["↑", "Pan up", 0, 80],
      ["↓", "Pan down", 0, -80],
      ["→", "Pan right", -80, 0],
    ];
    for (const [glyph, label, dx, dy] of panButtons) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "swarm-control swarm-pan";
      button.textContent = glyph;
      button.setAttribute("aria-label", label);
      button.title = label;
      button.addEventListener("click", () => panBy(dx, dy));
      panGroup.append(button);
    }
    toolbarEl.append(panGroup);

    if (progressEl) {
      progressEl.className = "swarm-progress";
      toolbarEl.append(progressEl);
    }
  }

  function updateToolbar(derived) {
    const hasEvents = derived.totalEvents > 0;
    updateFollowButton();
    if (controls.pause) {
      controls.pause.disabled = !hasEvents;
      if (state.mode === "replay") {
        controls.pause.textContent = state.paused ? "Resume replay" : "Pause replay";
      } else {
        controls.pause.textContent = state.paused ? "Resume presentation" : "Pause presentation";
      }
    }
    if (controls.step) {
      controls.step.hidden = state.mode !== "replay";
      controls.step.disabled = state.mode !== "replay" || !hasEvents;
    }
    if (controls.replay) {
      controls.replay.textContent = state.mode === "replay" ? "Return to live" : "Replay of persisted events";
      controls.replay.disabled = !hasEvents;
    }
    if (controls.choices) {
      controls.choices.hidden = derived.concepts.length !== 3;
    }
    if (progressEl) {
      if (!derived.hasStrategy) {
        progressEl.textContent = "No persisted events";
      } else {
        const modeLabel = state.mode === "replay" ? "Replay" : state.paused ? "Paused" : "Live";
        const sequenceLabel = derived.revealedSequence ? ` · seq ${derived.revealedSequence}` : "";
        progressEl.textContent = `${modeLabel} · ${derived.revealedEvents}/${derived.totalEvents} persisted events${sequenceLabel}`;
      }
    }
  }

  function updateStatus(derived) {
    statusEl.className = `swarm-status state-${derived.status}`;
    if (!derived.hasStrategy) {
      statusEl.textContent = "No run selected";
      return;
    }
    const replayLabel = replayIsReadOnly(state.mode, { dispatchEnabled: state.dispatchEnabled })
      ? "Replay (read-only)"
      : "Replay";
    const prefix = state.mode === "replay"
      ? (state.paused ? `${replayLabel} paused · ` : `${replayLabel} · `)
      : state.paused
        ? "Presentation paused · "
        : "Live · ";
    statusEl.textContent = `${prefix}${derived.phaseLabel}`;
  }

  function updateNotice(derived) {
    const notices = [...(derived.notices ?? [])];
    if (state.mode === "replay") {
      if (derived.atLiveEdge) {
        notices.unshift(replayIsReadOnly(state.mode, { dispatchEnabled: state.dispatchEnabled })
          ? "Replay complete (read-only): showing the latest persisted event. Return to live to select, approve or follow new events."
          : "Replay complete: showing the latest persisted event. Return to live to follow new events.");
      } else {
        notices.unshift(replayIsReadOnly(state.mode, { dispatchEnabled: state.dispatchEnabled })
          ? "Replay of persisted events is read-only. Backend records are unchanged; Return to live to select or approve. Later events stay hidden until replay reaches them."
          : "Replay of persisted events. Backend records are unchanged; later events stay hidden until replay reaches them.");
      }
    }
    if (state.paused && state.mode === "live" && derived.hasStrategy) {
      notices.unshift("Presentation paused. The backend run continues and approval/export stay live below.");
    }
    if (!notices.length) {
      noticeEl.hidden = true;
      noticeEl.textContent = "";
      return;
    }
    noticeEl.hidden = false;
    noticeEl.textContent = notices.join(" ");
  }

  function appendNode({ id, className = "", x, y, w, eyebrow, title, badges = [], body = null }) {
    const article = document.createElement("article");
    article.className = `swarm-node ${className}`.trim();
    article.dataset.nodeId = id;
    article.style.left = `${x}px`;
    article.style.top = `${y}px`;
    article.style.width = `${w}px`;
    const header = document.createElement("header");
    header.className = "swarm-node-head";
    header.append(para(eyebrow, "swarm-node-eyebrow"));
    const titleEl = document.createElement("h3");
    titleEl.className = "swarm-node-title";
    titleEl.textContent = title ?? "";
    header.append(titleEl);
    if (badges.length) {
      const badgeRow = document.createElement("div");
      badgeRow.className = "swarm-node-badges";
      for (const badge of badges) badgeRow.append(makePill(badge.text, badge.className));
      header.append(badgeRow);
    }
    article.append(header);
    if (body) article.append(body);
    world.append(article);
    state.nodeElements.set(id, article);
    return article;
  }

  function buildOriginNode(derived) {
    const strategy = state.strategy;
    const profile = strategy?.profileSnapshot ?? {};
    const body = document.createElement("div");
    body.className = "swarm-node-body";
    body.append(
      metaLine("Product", profile.product || "Not set"),
      metaLine("Audience", profile.audience || "Not set"),
      metaLine("Voice", profile.voice || "Not set"),
      metaLine("Confirmed claim", profile.source?.claim || "Not set"),
      metaLine("Call to action", strategy?.founderInputs?.cta || "Not set"),
    );
    if (strategy?.founderInputs?.offer) body.append(metaLine("Offer", strategy.founderInputs.offer));
    body.append(para("Founder-provided snapshot captured at run start.", "swarm-note"));
    appendNode({
      id: "origin",
      className: "swarm-node-origin",
      x: LAYOUT.origin.x,
      y: LAYOUT.origin.y,
      w: LAYOUT.origin.w,
      eyebrow: "FOUNDER INPUT",
      title: derived.objectiveLabel || "Paying customers",
      badges: [{ text: "Founder-provided", className: "label-founder-provided" }],
      body,
    });
  }

  function stageBody(stage, derived) {
    const body = document.createElement("div");
    body.className = "swarm-node-body";
    const artifactName = STAGE_ARTIFACT[stage.key];
    const entry = derived.artifacts[artifactName];

    if (stage.key === "source-support") {
      const fetched = derived.sources.filter((source) => source.status === "fetched").length;
      const blocked = derived.sources.filter((source) => source.status === "blocked").length;
      const skipped = derived.sources.filter((source) => source.status === "skipped").length;
      const requested = derived.sources.filter((source) => source.status === "requested").length;
      body.append(
        metaLine("Retrieved", String(fetched)),
        metaLine("Blocked", String(blocked)),
        metaLine("Skipped", String(skipped)),
      );
      if (requested > 0) {
        body.append(para(
          `Server HTTPS retrieval requested for ${requested} URL${requested === 1 ? "" : "s"}; awaiting persisted results.`,
          "swarm-pending-note",
        ));
      }
      if (derived.pendingSourceCount > 0) {
        body.append(para(
          `Awaiting server HTTPS retrieval for ${derived.pendingSourceCount} requested URL${derived.pendingSourceCount === 1 ? "" : "s"}.`,
          "swarm-pending-note",
        ));
      } else if (derived.sourceRequestsTotal === 0) {
        body.append(para(
          "No external source URLs were requested; market and competitor statements remain hypotheses.",
          "swarm-note",
        ));
      }
      if (entry?.stale) {
        body.append(para(
          "Later edits changed this artifact. It stays hidden during replay until the replay reaches those edit events.",
          "swarm-stale-note",
        ));
      } else if (entry?.available && entry.data?.limitation) {
        body.append(para(entry.data.limitation, "swarm-note"));
      } else if (!entry?.available && stage.state === "running") {
        body.append(para("Stage running — source records appear as persisted events arrive.", "swarm-pending-note"));
      }
      body.append(para("Server HTTPS retrieval only. The browser never visits these pages.", "swarm-note swarm-strong-note"));
      return body;
    }

    if (entry?.stale) {
      body.append(para(
        "Later edits changed this artifact. It stays hidden during replay until the replay reaches those edit events.",
        "swarm-stale-note",
      ));
      return body;
    }
    if (!entry?.available) {
      if (stage.state === "running") {
        body.append(para("Stage running — waiting for the persisted result.", "swarm-pending-note"));
      } else if (stage.state === "pending") {
        body.append(para("Pending documented step.", "swarm-pending-note"));
      } else {
        body.append(para("No artifact snapshot is available for this stage.", "swarm-pending-note"));
      }
      return body;
    }

    const data = entry.data;
    switch (stage.key) {
      case "product-intelligence": {
        body.append(
          metaLine("Product", data.product ?? ""),
          metaLine("Audience", data.audience ?? ""),
          metaLine("Voice", data.voice ?? ""),
          metaLine("Confirmed claim", data.confirmedClaim?.text ?? ""),
          para(data.confirmedClaim?.note ?? "Founder-provided; not independently verified by Pilot.", "swarm-note"),
        );
        break;
      }
      case "customer-pain": {
        if (data.targetCustomer?.statement) body.append(para(data.targetCustomer.statement, "swarm-finding"));
        for (const hypothesis of (data.painHypotheses ?? []).slice(0, 2)) {
          const row = document.createElement("div");
          row.className = "swarm-hypothesis";
          row.append(makePill("Hypothesis", "label-hypothesis"), para(hypothesis.statement ?? "", "swarm-small"));
          body.append(row);
        }
        if (data.limitation) body.append(para(data.limitation, "swarm-note"));
        break;
      }
      case "competitive-positioning": {
        body.append(
          para(data.positioning ?? "", "swarm-finding"),
          para(
            data.limitation || "No competitor research was performed. Retrieved URLs do not verify competitor or market claims.",
            "swarm-note",
          ),
        );
        break;
      }
      case "offer-conversion": {
        body.append(
          metaLine("Offer", data.offer?.value ?? ""),
          metaLine("Call to action", data.cta?.value ?? ""),
          para(data.objectiveFocus ?? "", "swarm-small"),
          para(data.revenueNote ?? "No revenue is measured, projected, or invented by Pilot.", "swarm-note swarm-strong-note"),
        );
        break;
      }
      case "campaign-concepts": {
        body.append(para("Three differentiated concepts are ready for selection.", "swarm-finding"));
        const selected = derived.concepts.find((concept) => concept.selected);
        if (selected) body.append(metaLine("Selected", selected.title));
        body.append(para(
          "Use the strategy choice cards to the right. Selection and approval use the existing revision-bound workflow.",
          "swarm-note",
        ));
        break;
      }
      case "founder-voice": {
        const variations = data.variations ?? [];
        const channels = [...new Set(variations.map((variation) => variation.channel))]
          .filter(Boolean)
          .map((channel) => channel.toUpperCase())
          .join(", ");
        body.append(
          metaLine("Variations", String(variations.length)),
          metaLine("Channels", channels || "None"),
          para(data.generator ?? "Deterministic draft generation; no model call.", "swarm-note"),
        );
        break;
      }
      case "approval-queue": {
        const selected = derived.concepts.find((concept) => concept.selected);
        body.append(
          metaLine("Selected concept", selected?.title ?? data.selectedConceptTitle ?? "Pending"),
          metaLine(
            "Strategy revision",
            state.strategy?.revision ? `${state.strategy.revision.slice(0, 12)}…` : "Pending",
          ),
        );
        if (derived.approved) {
          body.append(
            metaLine("Approved", formatEventTime(derived.approval?.approvedAt)),
            metaLine("Linked campaign", derived.approval?.campaignId ?? "Unknown"),
          );
        } else {
          body.append(para(
            state.dispatchEnabled
              ? "Approval uses the existing revision-bound control below. With Dispatch on, replay is read-only; Return to live to approve."
              : "Approval uses the existing revision-bound control below; playback never blocks it.",
            "swarm-note",
          ));
        }
        break;
      }
      case "measurement-plan": {
        body.append(
          metaLine("Variable", data.variable ?? ""),
          metaLine("Primary metric", data.primaryMetric ?? ""),
          metaLine("Window", `${data.windowHours ?? "?"} hours`),
          metaLine("Data class", data.dataClass ?? ""),
          para(data.revenueNote ?? "No revenue is measured, projected, or invented by Pilot.", "swarm-note swarm-strong-note"),
        );
        if (derived.approved) {
          body.append(para(
            `Strategy approved · linked campaign ${derived.approval?.campaignId ?? ""}`,
            "swarm-note",
          ));
        }
        break;
      }
      default:
        break;
    }
    return body;
  }

  function buildStageNode(stage, index, derived) {
    const [x, y] = LAYOUT.stagePositions[stage.key] ?? [340, 90];
    const artifactName = STAGE_ARTIFACT[stage.key];
    const entry = derived.artifacts[artifactName];
    const body = stageBody(stage, derived);
    const action = document.createElement("button");
    action.type = "button";
    action.className = "swarm-node-action";
    action.textContent = "Evidence ↓";
    action.setAttribute("aria-label", `Inspect ${stage.title} in the companion evidence panel`);
    action.addEventListener("click", (event) => {
      event.stopPropagation();
      onInspectStage?.(stage.key);
    });
    body.append(action);
    const badges = [{ text: stage.state, className: `state-${stage.state}` }];
    if (entry?.available && !entry?.stale) badges.push(artifactLabel(stage.key, derived));
    appendNode({
      id: `stage:${stage.key}`,
      className: `swarm-node-stage state-${stage.state}`,
      x,
      y,
      w: LAYOUT.stageW,
      eyebrow: `STAGE ${String(index + 1).padStart(2, "0")}`,
      title: stage.title,
      badges,
      body,
    });
  }

  function buildSourceNode(source, index) {
    const x = LAYOUT.sourceStartX + index * LAYOUT.sourceGap;
    const y = LAYOUT.sourceY;
    const isFetched = source.status === "fetched";
    const isRequested = source.status === "requested";
    const isExcluded = Boolean(source.excluded);
    const isOpen = state.openSources.has(source.url);
    const body = document.createElement("div");
    body.className = "swarm-node-body";

    if (isFetched) {
      body.append(
        metaLine("Origin", source.host || "Unknown host"),
        metaLine("Time", formatEventTime(source.fetchedAt)),
        metaLine("Bytes", `${formatBytes(source.bytes)}${source.httpStatus ? ` · HTTP ${source.httpStatus}` : ""}`),
      );
      if (source.reviewStatus && source.reviewStatus !== "unreviewed") {
        body.append(metaLine(
          "Review",
          isExcluded
            ? `Excluded — ${source.reviewReason || "owner decision"}`
            : "Accepted by owner",
        ));
      }
      if (isExcluded) {
        body.append(para(
          "Receipt and excerpt are preserved for audit. This source no longer supports the current strategy or decision aid.",
          "swarm-note swarm-strong-note",
        ));
      }
      const quoteWrap = document.createElement("div");
      quoteWrap.className = "swarm-quote-wrap";
      quoteWrap.append(makePill("Untrusted excerpt", "label-source-verified-excerpt"));
      const quote = document.createElement("blockquote");
      quote.className = "swarm-source-quote";
      quote.textContent = source.excerpt || "(No excerpt returned.)";
      quoteWrap.append(quote);
      body.append(quoteWrap);
    } else if (isRequested) {
      body.append(
        metaLine("Origin", source.host || "Unknown host"),
        metaLine("Status", "Requested · awaiting server retrieval"),
        para("The server started this permitted retrieval. No result is shown until a persisted result event arrives.", "swarm-pending-note"),
      );
    } else {
      body.append(
        metaLine("Origin", source.host || "Unknown host"),
        metaLine("Status", source.status === "blocked" ? "Not retrieved · blocked" : "Not retrieved · skipped"),
        para(source.reason || "Source was not retrieved.", "swarm-blocked-reason"),
      );
    }

    const actions = document.createElement("div");
    actions.className = "swarm-source-actions";
    const inspectButton = document.createElement("button");
    inspectButton.type = "button";
    inspectButton.className = "swarm-inline-button";
    inspectButton.textContent = isOpen ? "Hide details" : "Inspect source";
    inspectButton.setAttribute("aria-expanded", String(isOpen));
    const detailId = `swarm-source-detail-${index}`;
    inspectButton.setAttribute("aria-controls", detailId);
    inspectButton.addEventListener("click", (event) => {
      event.stopPropagation();
      if (state.openSources.has(source.url)) state.openSources.delete(source.url);
      else state.openSources.add(source.url);
      render();
    });
    actions.append(inspectButton);
    if (/^https:\/\//i.test(source.url)) {
      const link = document.createElement("a");
      link.className = "swarm-source-link";
      link.href = source.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.referrerPolicy = "no-referrer";
      link.textContent = "Open original URL ↗";
      link.addEventListener("click", (event) => event.stopPropagation());
      actions.append(link);
    }
    body.append(actions);

    if (isOpen) {
      const detail = document.createElement("div");
      detail.className = "swarm-source-detail";
      detail.id = detailId;
      detail.append(para(source.url, "swarm-source-url"));
      if (isFetched) {
        detail.append(
          para(`Title: ${source.title || "(no title)"}`, "swarm-small"),
          para(`Fetched at: ${source.fetchedAt || "unknown"}`, "swarm-small"),
          para("Untrusted excerpt:", "swarm-small"),
          para(source.excerpt || "(No excerpt returned.)", "swarm-source-full-quote"),
        );
        if (source.receipt) {
          detail.append(para(
            `Receipt: HTTP ${source.httpStatus ?? "?"} · ${source.contentType ?? "unknown type"} · ${formatBytes(source.bytes)} · SHA-256 ${source.contentHash ?? "unknown"}`,
            "swarm-receipt",
          ));
        }
        detail.append(para("Server retrieved this page over HTTPS. The browser did not visit it.", "swarm-note"));
      } else if (isRequested) {
        detail.append(
          para("Retrieval requested; no result has been recorded yet.", "swarm-small"),
          para("No page content or excerpt is shown before a persisted result event.", "swarm-note"),
        );
      } else {
        detail.append(
          para(`Reason: ${source.reason || "Not retrieved."}`, "swarm-small"),
          para("No page content or excerpt was retrieved for this record.", "swarm-note"),
        );
      }
      body.append(detail);
    }

    const badgeLabel = isFetched
      ? { text: isExcluded ? "Excluded from support" : "Server HTTPS retrieval", className: isExcluded ? "state-excluded" : "label-source-verified-excerpt" }
      : isRequested
        ? { text: "Requested · pending", className: "label-pending-record" }
        : { text: source.status === "blocked" ? "Blocked record" : "Skipped record", className: "label-blocked-record" };
    const className = isFetched
      ? `swarm-node-source is-fetched is-arrival${isExcluded ? " is-excluded" : ""}`
      : isRequested
        ? "swarm-node-source is-requested"
        : source.status === "blocked"
          ? "swarm-node-source is-blocked"
          : "swarm-node-source is-skipped";
    appendNode({
      id: `source:${source.url}`,
      className,
      x,
      y,
      w: LAYOUT.sourceW,
      eyebrow: isFetched
        ? "WEB SOURCE · RETRIEVED"
        : isRequested
          ? "WEB SOURCE · RETRIEVAL REQUESTED"
          : source.status === "blocked"
            ? "WEB SOURCE · BLOCKED RECORD"
            : "WEB SOURCE · SKIPPED RECORD",
      title: isFetched
        ? (source.title || source.host || "Untitled source")
        : isRequested
          ? (source.host || "Requested source")
          : (source.host || "Source record"),
      badges: [
        { text: source.status, className: `state-${source.status}` },
        badgeLabel,
      ],
      body,
    });
  }

  function buildConceptDeck(derived, arriving) {
    const deck = LAYOUT.conceptDeck;
    const selected = derived.concepts.find((concept) => concept.selected) ?? derived.concepts[0] ?? null;
    const body = document.createElement("div");
    body.className = "swarm-node-body swarm-deck-body";
    body.append(para(
      "Exactly three differentiated concepts, generated from the documented process and retrieved artifacts.",
      "swarm-finding",
    ));
    body.append(metaLine(
      "Selected",
      selected
        ? `${selected.title} (${selected.selectionSource === "founder" ? "selected by founder" : "recommended default"})`
        : "Pending",
    ));
    body.append(metaLine(
      "Revision",
      derived.revisionStale
        ? "Changed later — hidden until replay catches up"
        : state.strategy?.revision ? `${state.strategy.revision.slice(0, 12)}…` : "Pending",
    ));

    const approvedLater = !derived.approved && Boolean(state.strategy?.approval);
    const actions = document.createElement("div");
    actions.className = "swarm-deck-actions";
    const approve = document.createElement("button");
    approve.type = "button";
    approve.className = "swarm-approve-button";
    approve.textContent = derived.approved
      ? "Strategy approved"
      : approvedLater
        ? "Approved after this replay point"
        : "Approve selected strategy";
    approve.disabled = derived.approved || approvedLater || !canEditStrategy();
    approve.addEventListener("click", (event) => {
      event.stopPropagation();
      approve.disabled = true;
      onApprove?.();
    });
    actions.append(approve);
    if (derived.approved && typeof derived.approval?.reviewUrl === "string" && derived.approval.reviewUrl.startsWith("/")) {
      const link = document.createElement("a");
      link.className = "swarm-source-link";
      link.href = derived.approval.reviewUrl;
      link.textContent = "Open existing review queue →";
      actions.append(link);
    }
    body.append(actions);

    if (derived.approved) {
      body.append(para(
        `Approved ${formatEventTime(derived.approval?.approvedAt)} · linked campaign ${derived.approval?.campaignId ?? ""}`,
        "swarm-note",
      ));
    } else if (approvedLater) {
      body.append(para(
        "This strategy was approved after the current replay point. Return to live to view the approval details.",
        "swarm-note swarm-strong-note",
      ));
    } else {
      body.append(para(
        state.dispatchEnabled
          ? "Approval creates a linked campaign through the existing workflow. With Dispatch on, replay is read-only; Return to live to select or approve."
          : "Approval creates a linked campaign through the existing workflow. Presentation and replay never block approval or export.",
        "swarm-note",
      ));
    }
    if (state.mode === "replay" || !derived.atLiveEdge) {
      body.append(para(
        replayIsReadOnly(state.mode, { dispatchEnabled: state.dispatchEnabled })
          ? "Replay of recorded live data is read-only. Return to live to select or approve."
          : "Replay is presentation only. Selection and approval use the current strategy revision.",
        "swarm-note swarm-strong-note",
      ));
    }

    const article = appendNode({
      id: "concept-deck",
      className: `swarm-node-deck${arriving ? " is-arriving" : ""}`,
      x: deck.x,
      y: deck.y,
      w: deck.w,
      eyebrow: "STRATEGY CHOICES",
      title: "Exactly three strategy choices",
      badges: [{ text: derived.approved ? "Approved" : "Actionable", className: derived.approved ? "state-complete" : "label-recommendation" }],
      body,
    });
    if (arriving) article.style.animationDelay = "0ms";
  }

  function buildConceptCard(concept, index, arriving) {
    const x = LAYOUT.conceptStartX + index * LAYOUT.conceptGap;
    const body = document.createElement("div");
    body.className = "swarm-node-body";
    body.append(
      para(concept.angle ?? "", "swarm-finding"),
      metaLine("Hook", concept.hook ?? ""),
    );
    if (concept.differentiation) body.append(para(concept.differentiation, "swarm-note"));

    const refs = Array.isArray(concept.sourceRefs) ? concept.sourceRefs : [];
    if (refs.length) {
      const hostList = refs.map((ref) => hostOf(ref) || ref).join(", ");
      body.append(metaLine("SourceRefs", `${hostList} · explicit sourceRef, not claim verification`));
    } else {
      body.append(metaLine("SourceRefs", "None referenced"));
    }
    if (concept.hypothesis?.statement) {
      const hypothesis = document.createElement("div");
      hypothesis.className = "swarm-hypothesis";
      hypothesis.append(makePill("Hypothesis", "label-hypothesis"), para(concept.hypothesis.statement, "swarm-small"));
      body.append(hypothesis);
    }
    const details = document.createElement("details");
    details.className = "swarm-concept-note";
    const summary = document.createElement("summary");
    summary.textContent = "Founder note";
    const pre = document.createElement("pre");
    pre.textContent = concept.founderNote ?? "";
    details.append(summary, pre);
    body.append(details);

    const selectButton = document.createElement("button");
    selectButton.type = "button";
    selectButton.className = "swarm-select-button";
    selectButton.textContent = concept.selected ? "Selected concept" : "Select this concept";
    selectButton.disabled = concept.selected || !canEditStrategy();
    selectButton.addEventListener("click", (event) => {
      event.stopPropagation();
      selectButton.disabled = true;
      onSelectConcept?.(concept.id, selectButton);
    });
    body.append(selectButton);

    const badges = [{ text: "Recommendation", className: "label-recommendation" }];
    if (concept.selected) {
      badges.push({
        text: concept.selectionSource === "founder" ? "Selected by founder" : "Recommended default",
        className: "selected-pill",
      });
    }
    const article = appendNode({
      id: `concept:${concept.id}`,
      className: `swarm-node-concept${concept.selected ? " is-selected" : ""}${arriving ? " is-arriving" : ""}`,
      x,
      y: LAYOUT.conceptY,
      w: LAYOUT.conceptW,
      eyebrow: `STRATEGY CHOICE ${index + 1} OF 3`,
      title: concept.title,
      badges,
      body,
    });
    if (arriving) article.style.animationDelay = `${(index + 1) * 90}ms`;
  }

  function drawEdges(derived) {
    if (!state.edgeLayer) return;
    const svg = state.edgeLayer;
    svg.replaceChildren();
    for (const edge of derived.edges) {
      const fromEl = state.nodeElements.get(edge.from);
      const toEl = state.nodeElements.get(edge.to);
      if (!fromEl || !toEl) continue;
      const x1 = fromEl.offsetLeft + fromEl.offsetWidth / 2;
      const y1 = fromEl.offsetTop + fromEl.offsetHeight / 2;
      const x2 = toEl.offsetLeft + toEl.offsetWidth / 2;
      const y2 = toEl.offsetTop + toEl.offsetHeight / 2;
      const line = document.createElementNS(SVG_NS, "line");
      line.setAttribute("x1", String(Math.round(x1)));
      line.setAttribute("y1", String(Math.round(y1)));
      line.setAttribute("x2", String(Math.round(x2)));
      line.setAttribute("y2", String(Math.round(y2)));
      line.setAttribute("class", `swarm-edge edge-${edge.kind}`);
      svg.append(line);
    }
  }

  function buildOpportunityNode(derived) {
    const op = derived.opportunity;
    const body = document.createElement("div");
    body.className = "swarm-node-body";
    const statusLabel = op.status === "qualified"
      ? "Owner-confirmed qualified"
      : op.status === "founder-evidenced"
        ? "Founder evidence recorded"
        : op.status === "context-only"
          ? "Public context only — demand unverified"
          : op.status === "not-qualified"
            ? "Owner marked not qualified"
            : op.status === "needs-evidence"
              ? "Owner marked needs evidence"
              : "Insufficient evidence";
    body.append(
      metaLine("Status", statusLabel),
      metaLine("Qualification", op.qualification?.qualified ? "Owner-confirmed qualified" : (op.qualification?.status ?? "Unqualified")),
    );
    if (op.stale) {
      body.append(para(
        op.message || "Later opportunity updates stay hidden during replay until the cursor reaches them.",
        "swarm-stale-note",
      ));
      for (const ref of op.evidenceSourceRefs ?? []) {
        body.append(para(`Evidence source: ${hostOf(ref) || ref}`, "swarm-small"));
      }
      return body;
    }
    if (op.evidenceSummary) {
      body.append(metaLine(
        "Evidence",
        `${op.evidenceSummary.fetchedSources} fetched source${op.evidenceSummary.fetchedSources === 1 ? "" : "s"} · demand ${op.evidenceSummary.demand} · readiness ${op.evidenceSummary.purchaseReadiness}`,
      ));
    }
    const evidence = op.evidence ?? [];
    if (evidence.length) {
      for (const item of evidence.slice(0, 3)) {
        const quoteWrap = document.createElement("div");
        quoteWrap.className = "swarm-quote-wrap";
        quoteWrap.append(makePill(
          `${item.host || "source"} · ${(item.supportedContexts ?? []).join(" / ") || "context"}`,
          "label-source-verified-excerpt",
        ));
        const quote = document.createElement("blockquote");
        quote.className = "swarm-source-quote";
        quote.textContent = item.excerpt || "(No excerpt returned.)";
        quoteWrap.append(quote);
        body.append(quoteWrap);
      }
      body.append(para(
        "Supports product or timing context only. It does not prove demand, readiness, target account intent, revenue or qualification.",
        "swarm-note swarm-strong-note",
      ));
    }
    const actions = op.nextActions ?? [];
    if (actions.length) {
      const list = document.createElement("ul");
      list.className = "swarm-opportunity-actions";
      for (const item of actions) {
        const entry = document.createElement("li");
        entry.textContent = item.action;
        list.append(entry);
      }
      body.append(para("Recommended ethical next actions", "swarm-meta-label"), list);
    }
    const fields = op.fields ?? [];
    if (fields.length) {
      const details = document.createElement("details");
      details.className = "swarm-concept-note";
      const summary = document.createElement("summary");
      summary.textContent = `Structured evaluation (${fields.length} fields)`;
      details.append(summary);
      for (const field of fields) {
        const row = document.createElement("div");
        row.className = "swarm-hypothesis";
        row.append(
          makePill(field.evidenceClass ?? "hypothesis", `label-${field.evidenceClass ?? "hypothesis"}`),
          para(field.label ?? field.id, "swarm-small"),
          para(field.statement ?? "", "swarm-small"),
        );
        details.append(row);
      }
      body.append(details);
    }
    if (op.commercial) {
      const totals = Object.entries(op.commercial.totalsByCurrency ?? {})
        .map(([currency, value]) => `${currency} ${value.amountMinor} minor units (${value.count})`)
        .join(" · ");
      body.append(
        metaLine("Qualified leads", String(op.commercial.qualifiedLeads ?? 0)),
        metaLine("Payments", `${op.commercial.payments ?? 0} · owner recorded`),
      );
      if (totals) body.append(para(`Totals by currency: ${totals}`, "swarm-small"));
    }
    const refs = op.frameworkRefs ?? [];
    if (refs.length) {
      const details = document.createElement("details");
      details.className = "swarm-concept-note";
      const summary = document.createElement("summary");
      summary.textContent = `Framework references (${refs.length}) — not market evidence`;
      details.append(summary);
      for (const ref of refs) {
        details.append(para(`${ref.name}: ${ref.application}`, "swarm-small"));
      }
      body.append(details);
    }
    return body;
  }

  function buildWorld(derived, arriving) {
    world.replaceChildren();
    state.nodeElements.clear();
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "swarm-edges");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("width", String(LAYOUT.worldWidth));
    svg.setAttribute("height", String(LAYOUT.worldHeight));
    svg.setAttribute("viewBox", `0 0 ${LAYOUT.worldWidth} ${LAYOUT.worldHeight}`);
    world.append(svg);
    state.edgeLayer = svg;
    world.style.width = `${LAYOUT.worldWidth}px`;
    world.style.height = `${LAYOUT.worldHeight}px`;

    if (derived.revealedEvents > 0) buildOriginNode(derived);
    derived.stages.forEach((stage, index) => buildStageNode(stage, index, derived));
    derived.sources.forEach((source, index) => buildSourceNode(source, index));
    if (derived.opportunity) {
      const [x, y] = [LAYOUT.opportunity.x, LAYOUT.opportunity.y];
      const article = document.createElement("article");
      article.className = "swarm-node swarm-node-opportunity";
      article.dataset.nodeId = "opportunity";
      article.style.left = `${x}px`;
      article.style.top = `${y}px`;
      article.style.width = `${LAYOUT.opportunity.w}px`;
      const header = document.createElement("header");
      header.className = "swarm-node-head";
      header.append(para("OPPORTUNITY · PRIVATE OWNER", "swarm-node-eyebrow"));
      const titleEl = document.createElement("h3");
      titleEl.className = "swarm-node-title";
      titleEl.textContent = derived.opportunity.title || "Primary opportunity";
      header.append(titleEl);
      const badgeRow = document.createElement("div");
      badgeRow.className = "swarm-node-badges";
      badgeRow.append(
        makePill(derived.opportunity.status, `state-${derived.opportunity.status}`),
        makePill(derived.opportunity.stale ? "Replay snapshot" : "Evidence grouped", "label-recommendation"),
      );
      header.append(badgeRow);
      article.append(header, buildOpportunityNode(derived));
      world.append(article);
      state.nodeElements.set("opportunity", article);
    }
    if (derived.concepts.length === 3) {
      buildConceptDeck(derived, arriving);
      derived.concepts.forEach((concept, index) => buildConceptCard(concept, index, arriving));
    }
    drawEdges(derived);
  }

  function updateFocus(derived) {
    const focus = derived.focus;
    if (!focus) {
      focusEl.hidden = true;
      return;
    }
    const target = state.nodeElements.get(focus.target);
    if (!target) {
      focusEl.hidden = true;
      return;
    }
    focusEl.hidden = false;
    focusEl.textContent = "Pipeline focus";
    focusEl.title = `${focus.type} · sequence ${focus.sequence}`;
    for (const [id, element] of state.nodeElements) {
      element.classList.toggle("is-focus-target", id === focus.target);
    }
    positionFocusPointer();
  }

  function render({ initial = false } = {}) {
    if (!state.strategy) {
      state.derived = deriveSwarmState(null);
      updateToolbar(state.derived);
      updateStatus(state.derived);
      updateNotice(state.derived);
      world.replaceChildren();
      state.nodeElements.clear();
      state.edgeLayer = null;
      emptyEl.hidden = false;
      emptyEl.textContent = "No strategy run selected. Start a Growth Factory run above to watch real stages and server-side source retrieval assemble here.";
      focusEl.hidden = true;
      return;
    }

    const cursor = effectiveCursor();
    const derived = deriveSwarmState(state.strategy, { cursorSequence: cursor });
    state.derived = derived;
    const focusKey = derived.focus ? `${derived.focus.target}@${derived.focus.sequence}` : null;
    const conceptsAvailable = derived.concepts.length === 3;
    const conceptsJustArrived = conceptsAvailable && !state.previousConceptsAvailable;
    const arriving = conceptsJustArrived;
    state.previousConceptsAvailable = conceptsAvailable;

    updateToolbar(derived);
    updateStatus(derived);
    updateNotice(derived);

    if (derived.empty) {
      world.replaceChildren();
      state.nodeElements.clear();
      state.edgeLayer = null;
      emptyEl.hidden = false;
      emptyEl.textContent = state.mode === "replay"
        ? "Replay is at the beginning. Resume or step forward to reveal persisted events."
        : "Waiting for the first persisted event for this run.";
      focusEl.hidden = true;
      state.previousFocusKey = null;
      return;
    }

    emptyEl.hidden = true;
    buildWorld(derived, arriving);
    updateFocus(derived);

    const focusChanged = Boolean(focusKey) && focusKey !== state.previousFocusKey;
    state.previousFocusKey = focusKey;
    measureViewport();
    if (initial) {
      if (conceptsAvailable) {
        centerOnPoint(LAYOUT.choicesCenter.x, LAYOUT.choicesCenter.y, { instant: true });
      } else if (derived.focus?.target) {
        centerOnNode(derived.focus.target, { instant: true });
      } else {
        centerOnPoint(LAYOUT.origin.x + 130, LAYOUT.origin.y + 120, { instant: true });
      }
    } else if (state.follow) {
      if (conceptsJustArrived) {
        centerOnPoint(LAYOUT.choicesCenter.x, LAYOUT.choicesCenter.y, { instant: state.reduceMotion });
      } else if (focusChanged && derived.focus?.target) {
        centerOnNode(derived.focus.target, { instant: state.reduceMotion });
      }
    } else {
      clampPan();
      applyTransform();
    }
  }

  function isInteractiveTarget(target) {
    return target instanceof Element && Boolean(target.closest("button, a, input, textarea, select, summary, label, [data-swarm-interactive]"));
  }

  function onPointerDown(event) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (isInteractiveTarget(event.target)) return;
    state.pointer = {
      id: event.pointerId,
      type: event.pointerType,
      startX: event.clientX,
      startY: event.clientY,
      panX: state.panX,
      panY: state.panY,
      moved: false,
    };
    if (event.pointerType === "mouse") {
      viewport.setPointerCapture?.(event.pointerId);
    }
  }

  function onPointerMove(event) {
    const pointer = state.pointer;
    if (!pointer || pointer.id !== event.pointerId) return;
    const dx = event.clientX - pointer.startX;
    const dy = event.clientY - pointer.startY;
    if (!pointer.moved && Math.hypot(dx, dy) < 5) return;
    pointer.moved = true;
    state.dragging = true;
    viewport.classList.add("is-dragging");
    if (state.follow) {
      state.follow = false;
      updateFollowButton();
    }
    world.style.transition = "none";
    state.panX = pointer.panX + dx;
    state.panY = pointer.type === "touch" ? pointer.panY : pointer.panY + dy;
    clampPan();
    applyTransform();
    if (event.cancelable) event.preventDefault();
  }

  function onPointerUp(event) {
    const pointer = state.pointer;
    if (!pointer || pointer.id !== event.pointerId) return;
    state.pointer = null;
    state.dragging = false;
    viewport.classList.remove("is-dragging");
    if (viewport.hasPointerCapture?.(event.pointerId)) {
      viewport.releasePointerCapture(event.pointerId);
    }
  }

  function onKeyDown(event) {
    if (event.target !== viewport) return;
    const step = 70;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      panBy(step, 0);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      panBy(-step, 0);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      panBy(0, step);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      panBy(0, -step);
    } else if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      setZoom(state.zoom + 0.12);
    } else if (event.key === "-" || event.key === "_") {
      event.preventDefault();
      setZoom(state.zoom - 0.12);
    } else if (event.key === "0") {
      event.preventDefault();
      resetView();
    }
  }

  function onResize() {
    measureViewport();
    if (state.follow && state.lastCenter) {
      centerOnPoint(state.lastCenter.worldX, state.lastCenter.worldY, { instant: true });
    } else {
      clampPan();
      applyTransform();
    }
  }

  function onDragStart(event) {
    event.preventDefault();
  }

  buildToolbar();
  measureViewport();
  state.zoom = defaultZoom();
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    state.motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    updateMotionPreference();
    state.motionQuery.addEventListener?.("change", updateMotionPreference);
  }
  viewport.addEventListener("pointerdown", onPointerDown);
  viewport.addEventListener("pointermove", onPointerMove);
  viewport.addEventListener("pointerup", onPointerUp);
  viewport.addEventListener("pointercancel", onPointerUp);
  viewport.addEventListener("keydown", onKeyDown);
  viewport.addEventListener("dragstart", onDragStart);
  if (typeof ResizeObserver !== "undefined") {
    state.resizeObserver = new ResizeObserver(onResize);
    state.resizeObserver.observe(viewport);
  } else if (typeof window !== "undefined") {
    window.addEventListener("resize", onResize);
  }
  render();

  return {
    update(strategy, { busy = false } = {}) {
      const incoming = strategy ?? null;
      const incomingId = incoming?.id ?? null;
      const changed = incomingId !== state.strategyId;
      if (changed) {
        const wasReplay = state.mode === "replay";
        state.strategyId = incomingId;
        state.mode = "live";
        state.paused = false;
        state.frozenSequence = null;
        state.replayCursor = 0;
        clearReplayTimer();
        state.openSources.clear();
        state.previousFocusKey = null;
        state.previousConceptsAvailable = false;
        state.conceptTransitionUntil = 0;
        state.follow = true;
        measureViewport();
        state.zoom = defaultZoom();
        state.panX = 0;
        state.panY = 0;
        state.lastCenter = null;
        if (wasReplay) onModeChange?.(state.mode);
      }
      state.strategy = incoming;
      state.busy = Boolean(busy);
      render({ initial: changed && Boolean(incoming) });
    },
    getDerived() {
      return state.derived;
    },
    getMode() {
      return state.mode;
    },
    destroy() {
      clearReplayTimer();
      state.resizeObserver?.disconnect();
      state.motionQuery?.removeEventListener?.("change", updateMotionPreference);
      viewport.removeEventListener("pointerdown", onPointerDown);
      viewport.removeEventListener("pointermove", onPointerMove);
      viewport.removeEventListener("pointerup", onPointerUp);
      viewport.removeEventListener("pointercancel", onPointerUp);
      viewport.removeEventListener("keydown", onKeyDown);
      viewport.removeEventListener("dragstart", onDragStart);
    },
  };
}
