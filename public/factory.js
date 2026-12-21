import { createSwarm } from "./swarm.js";

const byId = (id) => document.getElementById(id);
const dispatchEnabled = document.documentElement.dataset.dispatch === "on";
const strategyForm = byId("strategy-form");
const strategyMessage = byId("strategy-message");
const actionMessage = byId("action-message");
const stageList = byId("stage-list");
const evidenceTitle = byId("evidence-title");
const evidenceIntro = byId("evidence-intro");
const evidenceBody = byId("evidence-body");
const approveButton = byId("approve-strategy");
const cancelButton = byId("cancel-strategy");
const reviewLink = byId("review-link");
const opportunityMessage = byId("opportunity-message");
const state = {
  profile: null,
  strategies: [],
  current: null,
  opportunity: null,
  selectedStage: null,
  polling: null,
  busy: false,
  executionSurface: { enabled: false },
  execution: null,
  executionBusy: false,
  executionMessageEl: null,
  executionPanel: null,
  executionLanesEl: null,
  executionOpenLanes: new Set(),
  executionClosedLanes: new Set(),
  executionStrategyId: null,
  executionCampaign: null,
  executionCampaignRequest: 0,
};

const swarm = createSwarm({
  root: byId("swarm"),
  statusEl: byId("swarm-status"),
  toolbarEl: byId("swarm-toolbar"),
  emptyEl: byId("swarm-empty"),
  noticeEl: byId("swarm-notice"),
  focusEl: byId("swarm-focus"),
  worldEl: byId("swarm-world"),
  progressEl: byId("swarm-progress"),
  dispatchEnabled,
  onSelectConcept: (conceptId, button) => { void selectConcept(conceptId, button); },
  onApprove: () => { void approveStrategy(); },
  onInspectStage: (stageKey) => {
    if (!state.current) return;
    state.selectedStage = stageKey;
    renderStrategy();
    const panel = byId("evidence-panel");
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    panel?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "nearest" });
  },
  onModeChange: () => {
    queueMicrotask(() => {
      if (state.current) renderStrategy();
    });
  },
});

const evidenceLabels = {
  "founder-provided": "Founder-provided",
  "source-verified-excerpt": "Source-verified excerpt · untrusted text",
  "founder-annotation": "Founder-recorded evidence",
  hypothesis: "Hypothesis",
  recommendation: "Recommendation",
};

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function pill(text, className) {
  return node("span", text, `pill ${className ?? ""}`.trim());
}

function labelPill(evidenceClass) {
  const name = evidenceLabels[evidenceClass] ?? evidenceClass ?? "Unlabeled";
  return pill(name, `label-${evidenceClass ?? "none"}`);
}

function statePill(value) {
  return pill(value, `state-${value}`);
}

function status(element, message, failed = false) {
  element.textContent = message;
  element.classList.toggle("error", failed);
}

function isReplaying() {
  return dispatchEnabled && swarm.getMode?.() === "replay";
}

const REPLAY_READ_ONLY_MESSAGE = "Replay of recorded live data is read-only. Return to live to select, revise, review or approve.";

function replayLockNote() {
  return REPLAY_READ_ONLY_MESSAGE;
}

function blockReplayWrite(messageElement) {
  if (!isReplaying()) return false;
  status(messageElement, replayLockNote(), true);
  return true;
}

function syncSwarmHint() {
  const hint = byId("swarm-hint");
  if (!hint || !dispatchEnabled) return;
  hint.textContent = "Drag or swipe horizontally to pan, or use the pan controls. Arrow keys pan, + / − zoom, 0 resets. With Dispatch on, replay is read-only; use Return to live to select or approve. Presentation controls never change backend records.";
}

syncSwarmHint();

function canEditReview() {
  const current = state.current;
  if (!dispatchEnabled || !current || state.busy) return false;
  if (current.status === "running" || current.status === "interrupted") return false;
  if (!current.usable || current.approval) return false;
  if (isReplaying()) return false;
  return true;
}

function reviewLockNote() {
  const current = state.current;
  if (!dispatchEnabled || !current) return "";
  if (isReplaying()) return replayLockNote();
  if (current.approval) return "Approved — evidence review and the decision aid are locked. Start a new run for different support.";
  if (current.status === "running") return "Wait for the run to finish before reviewing evidence.";
  if (current.status === "interrupted") return "This run was interrupted. Start a new strategy to review evidence.";
  if (!current.usable) return "This strategy is not usable yet.";
  return "";
}

function evidenceReviewSourceFor(url) {
  return (state.current?.evidenceReview?.sources ?? []).find((source) => source.url === url) ?? null;
}

function toIsoOrNull(value) {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
}

function selectedValues(select) {
  return [...(select?.selectedOptions ?? [])].map((option) => option.value).filter(Boolean);
}

async function api(path, method = "GET", payload) {
  const options = { method };
  if (payload !== undefined) {
    options.headers = { "content-type": "application/json" };
    options.body = JSON.stringify(payload);
  }
  const response = await fetch(path, options);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "The workspace could not finish the request.");
  return body;
}

function formatTime(value) {
  if (!value) return "Not yet";
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? `${parsed.toLocaleString()} (${value})` : value;
}

function formatElapsed(ms) {
  if (ms === null || ms === undefined) return "Not yet";
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return "Unknown size";
  if (bytes < 1024) return `${bytes} bytes`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function meta(label, value, evidenceClass) {
  const item = node("div", undefined, "meta-item");
  const head = node("div", undefined, "meta-head");
  head.append(node("span", label, "meta-label"));
  if (evidenceClass) head.append(labelPill(evidenceClass));
  item.append(head, node("span", value, "meta-value"));
  return item;
}

function section(title, evidenceClass) {
  const wrapper = node("section", undefined, "artifact-section");
  const head = node("div", undefined, "artifact-head");
  head.append(node("h4", title));
  if (evidenceClass) head.append(labelPill(evidenceClass));
  wrapper.append(head);
  return wrapper;
}

function hypothesisCard(item) {
  const card = node("article", undefined, "hypothesis-card");
  const head = node("div", undefined, "artifact-head");
  head.append(node("strong", item.id ?? "Hypothesis"), labelPill(item.evidenceClass ?? "hypothesis"));
  card.append(head, node("p", item.statement ?? item.note ?? ""));
  if (item.basis) card.append(node("p", `Basis: ${item.basis}`, "muted small"));
  if (item.verifiedBySource === false) card.append(node("p", "Not verified by a retrieved source.", "muted small"));
  return card;
}

function defaultStage(strategy) {
  const stages = strategy.stages ?? [];
  const running = stages.find((stage) => stage.state === "running");
  if (running) return running.key;
  const latest = [...stages].reverse().find((stage) => stage.state !== "pending");
  return latest?.key ?? stages[0]?.key ?? null;
}

function renderProfile() {
  const pillElement = byId("profile-pill");
  const detail = byId("profile-detail");
  const startButton = byId("start-button");
  detail.replaceChildren();
  if (!state.profile) {
    pillElement.textContent = "Needs source";
    startButton.disabled = true;
    const paragraph = node("p", "Save a confirmed profile in the Campaign workspace before starting a strategy. ");
    const link = node("a", "Open profile →", "text-link");
    link.href = "/#profile";
    paragraph.append(link);
    detail.append(paragraph);
    status(strategyMessage, "Save a confirmed profile in the Campaign workspace first.");
    return;
  }
  pillElement.textContent = "Confirmed";
  startButton.disabled = false;
  const brand = state.profile;
  const grid = node("div", undefined, "meta-grid");
  grid.append(
    meta("Product", brand.product, "founder-provided"),
    meta("Audience", brand.audience, "founder-provided"),
    meta("Voice", brand.voice, "founder-provided"),
    meta("Confirmed claim", `${brand.source.claim} — ${brand.source.url}`, "founder-provided"),
  );
  detail.append(grid);
}

function renderRunList() {
  const container = byId("run-list");
  container.replaceChildren();
  if (!state.strategies.length) {
    container.append(node("p", "Start a strategy to see persisted run events here.", "muted"));
    return;
  }
  for (const strategy of state.strategies) {
    const row = node("article", undefined, "library-row");
    const info = node("div");
    const coverage = strategy.sourceCoverage?.total
      ? `${strategy.sourceCoverage.fetched}/${strategy.sourceCoverage.total} sources fetched`
      : "No external sources requested";
    info.append(
      node("h3", `${strategy.objective?.label ?? strategy.objective} · ${strategy.product || "Strategy"}`),
      node("p", `${coverage} · started ${formatTime(strategy.createdAt)}`, "excerpt"),
    );
    const actions = node("div", undefined, "actions");
    actions.append(statePill(strategy.status));
    const open = node("button", "Open", "secondary");
    open.type = "button";
    open.addEventListener("click", () => void openStrategy(strategy.id));
    actions.append(open);
    row.append(info, actions);
    container.append(row);
  }
}

async function refreshRuns() {
  try {
    state.strategies = await api("/api/strategies");
    renderRunList();
  } catch {
    // Keep the current view if the list refresh fails.
  }
}

function stageSummary(stage) {
  const current = state.current;
  switch (stage.key) {
    case "product-intelligence":
      return "Founder-provided profile snapshot and confirmed claim.";
    case "customer-pain":
      return `${current.artifacts.customerPain?.painHypotheses?.length ?? 0} hypotheses; ${current.assumptions?.length ?? 0} editable assumptions.`;
    case "source-support":
      return `${current.sources?.fetched ?? 0}/${current.sources?.total ?? 0} fetched, ${current.sources?.skipped ?? 0} skipped, ${current.sources?.blocked ?? 0} blocked.`;
    case "competitive-positioning":
      return "Positioning recommendation; no competitor claims verified.";
    case "offer-conversion":
      return "Offer, CTA and conversion recommendations; no revenue invented.";
    case "campaign-concepts":
      return `${current.artifacts.concepts?.length ?? 0} differentiated concepts.`;
    case "founder-voice":
      return `${current.artifacts.founderVoice?.variations?.length ?? 0} variations from the existing deterministic generator.`;
    case "approval-queue":
      return current.approval
        ? `Linked campaign with ${current.approvalQueue?.variants?.length ?? 0} drafts; review queue ready.`
        : "Selected concept ready for revision-bound strategy approval.";
    case "measurement-plan":
      return "Manual organic measurement plan; no results invented.";
    default:
      return stage.message || "";
  }
}

function renderStrategy() {
  const current = state.current;
  const panel = byId("strategy");
  swarm.update(current, { busy: state.busy });
  if (!current) {
    panel.hidden = true;
    renderExecution();
    return;
  }
  panel.hidden = false;
  byId("strategy-eyebrow").textContent = `${current.objective?.label ?? current.objective} · ${current.profileSnapshot?.product ?? ""}`;
  byId("strategy-title").textContent = "Run detail";
  const statusPill = byId("strategy-status");
  statusPill.textContent = current.status;
  statusPill.className = `pill state-${current.status}`;

  const metaGrid = byId("strategy-meta");
  metaGrid.replaceChildren();
  const coverage = current.sources?.total
    ? `${current.sources.fetched}/${current.sources.total} fetched (${current.sources.skipped} skipped, ${current.sources.blocked} blocked)`
    : "No external sources requested";
  metaGrid.append(
    meta("Started", formatTime(current.timestamps?.startedAt)),
    meta("Usable", formatTime(current.timestamps?.usableAt)),
    meta("Strategy approved", formatTime(current.timestamps?.strategyApprovedAt)),
    meta("First draft approved", formatTime(current.timestamps?.firstDraftApprovedAt)),
    meta("Elapsed to usable", formatElapsed(current.elapsed?.toUsableMs)),
    meta("Elapsed to strategy approval", formatElapsed(current.elapsed?.toStrategyApprovalMs)),
    meta("Elapsed to first draft approval", formatElapsed(current.elapsed?.toFirstDraftApprovalMs)),
    meta("Source coverage", coverage),
    meta("Revenue", "Not measured — no invented revenue"),
  );

  const tentative = byId("tentative-note");
  tentative.replaceChildren();
  tentative.hidden = false;
  if (current.status === "running") {
    tentative.textContent = "Running: polling persisted run events. Source retrieval is real server work; no fake timeline is used.";
  } else if (current.status === "cancelled") {
    tentative.textContent = "Cancelled by owner: partial results and stored events are retained; no automatic retry.";
  } else if (current.status === "interrupted") {
    tentative.textContent = "Interrupted: the workspace restarted mid-run. Start a new strategy to continue.";
  } else if (current.tentative) {
    tentative.textContent = `Tentative: ${current.sources?.fetched ?? 0} of ${current.sources?.total ?? 0} requested sources were fetched (${current.sources?.skipped ?? 0} skipped, ${current.sources?.blocked ?? 0} blocked). Downstream market and competitor statements remain hypotheses; approval is explicit.`;
  } else {
    tentative.hidden = true;
  }

  const replayLocked = isReplaying();
  const locked = state.busy || current.status === "running" || current.status === "interrupted" ||
    !current.usable || Boolean(current.approval) || replayLocked;
  approveButton.disabled = locked;
  approveButton.textContent = current.approval ? "Strategy approved" : "Approve selected strategy";
  approveButton.title = replayLocked ? replayLockNote() : "";
  const replayNote = byId("replay-lock-note");
  if (replayNote) {
    replayNote.hidden = !replayLocked;
    replayNote.textContent = replayLocked ? replayLockNote() : "";
  }
  if (cancelButton) {
    cancelButton.hidden = !(dispatchEnabled && current.status === "running");
    cancelButton.disabled = state.busy || replayLocked;
    cancelButton.title = replayLocked ? replayLockNote() : "";
  }
  if (current.approval?.reviewUrl) {
    reviewLink.href = current.approval.reviewUrl;
    reviewLink.hidden = false;
  } else {
    reviewLink.hidden = true;
  }

  stageList.replaceChildren();
  for (const [index, stage] of (current.stages ?? []).entries()) {
    const item = node("li");
    const button = node("button", undefined, `stage-button${state.selectedStage === stage.key ? " current" : ""}`);
    button.type = "button";
    const head = node("span", undefined, "stage-head");
    head.append(node("span", `${index + 1}. ${stage.title}`, "stage-title"), statePill(stage.state));
    button.append(head, node("span", stageSummary(stage), "stage-message"));
    button.addEventListener("click", () => {
      state.selectedStage = stage.key;
      renderStrategy();
    });
    item.append(button);
    stageList.append(item);
  }

  renderEvidence();
  renderEvents();
  renderOpportunity();
  renderExecution();
}

function sourceItemCard(item) {
  const card = node("article", undefined, "source-card");
  const reviewSource = dispatchEnabled ? evidenceReviewSourceFor(item.url) : null;
  if (reviewSource) {
    card.dataset.sourceId = reviewSource.sourceId;
    card.dataset.reviewStatus = reviewSource.reviewStatus;
  }
  const head = node("div", undefined, "artifact-head");
  head.append(node("strong", item.host ?? item.url), statePill(item.status));
  if (item.status === "fetched") head.append(labelPill("source-verified-excerpt"));
  if (reviewSource && reviewSource.status === "fetched") {
    head.append(pill(
      reviewSource.reviewStatus === "excluded"
        ? "Excluded from support"
        : reviewSource.reviewStatus === "accepted"
          ? "Accepted by owner"
          : "Unreviewed",
      `state-${reviewSource.reviewStatus}`,
    ));
  }
  card.append(head, node("p", item.url, "source-url"));
  if (item.status === "fetched") {
    card.append(
      node("p", `Title: ${item.title ?? "(no title)"}`),
      node("p", `Fetched at: ${formatTime(item.fetchedAt)}`, "muted small"),
      node("p", "Untrusted text excerpt:", "muted small"),
      node("pre", item.excerpt, "source-excerpt"),
    );
    if (item.receipt) {
      card.append(node(
        "p",
        `Receipt: HTTP ${item.receipt.httpStatus} · ${item.receipt.contentType} · ${formatBytes(item.receipt.bytes)} · SHA-256 ${item.receipt.contentHash.slice(0, 16)}…`,
        "muted small",
      ));
    }
    if (reviewSource) {
      card.append(node("p", "Raw text, receipt and provenance are immutable; review state is recorded separately.", "muted small"));
      if (reviewSource.review) {
        card.append(node(
          "p",
          `Owner review: ${reviewSource.review.decision} — ${reviewSource.review.reason} (${formatTime(reviewSource.review.at)})`,
          "muted small",
        ));
      }
      for (const correction of reviewSource.corrections ?? []) {
        card.append(node(
          "p",
          `Founder-provided correction: ${correction.statement} (${formatTime(correction.at)})`,
          "muted small",
        ));
      }
      if (dispatchEnabled) {
        if (canEditReview()) {
          const controls = node("div", undefined, "review-controls");
          const reasonLabel = node("label", "Review reason (bounded)");
          const reasonInput = node("input");
          reasonInput.maxLength = 280;
          reasonInput.required = true;
          reasonInput.dataset.role = "review-reason";
          reasonInput.placeholder = "Why accept or exclude this retrieved source?";
          reasonLabel.append(reasonInput);
          const actions = node("div", undefined, "actions");
          const acceptButton = node("button", "Accept source", "secondary");
          acceptButton.type = "button";
          acceptButton.dataset.action = "accept-source";
          acceptButton.addEventListener("click", () => {
            void reviewEvidence(reviewSource.sourceId, "accept", reasonInput.value, acceptButton);
          });
          const excludeButton = node("button", "Exclude from support", "secondary");
          excludeButton.type = "button";
          excludeButton.dataset.action = "exclude-source";
          excludeButton.addEventListener("click", () => {
            void reviewEvidence(reviewSource.sourceId, "exclude", reasonInput.value, excludeButton);
          });
          actions.append(acceptButton, excludeButton);
          const correctionLabel = node("label", "Founder correction (distinct founder-provided note)");
          const correctionInput = node("textarea");
          correctionInput.rows = 2;
          correctionInput.maxLength = 400;
          correctionInput.dataset.role = "correction-statement";
          correctionLabel.append(correctionInput);
          const correctionButton = node("button", "Record correction", "secondary");
          correctionButton.type = "button";
          correctionButton.dataset.action = "record-correction";
          correctionButton.addEventListener("click", () => {
            void recordCorrection(reviewSource.sourceId, correctionInput.value, correctionButton);
          });
          controls.append(reasonLabel, actions, correctionLabel, correctionButton);
          card.append(controls);
        } else {
          card.append(node("p", reviewLockNote(), "notice small"));
        }
      }
    }
  } else {
    card.append(
      node("p", item.reason || "Source not retrieved.", "muted"),
      node("p", "Not fetched; no excerpt is shown.", "muted small"),
    );
  }
  return card;
}

function renderEvidence() {
  const current = state.current;
  const stage = current?.stages?.find((entry) => entry.key === state.selectedStage);
  evidenceBody.replaceChildren();
  if (!stage) return;
  evidenceTitle.textContent = stage.title;
  evidenceIntro.textContent = stage.message || `Stage state: ${stage.state}`;
  const stageMeta = node("div", undefined, "meta-grid");
  stageMeta.append(
    meta("Stage state", stage.state),
    meta("Started", formatTime(stage.startedAt)),
    meta("Completed", formatTime(stage.completedAt)),
  );
  evidenceBody.append(stageMeta);

  if (stage.key === "product-intelligence") {
    const artifact = current.artifacts?.productIntelligence;
    if (!artifact) {
      evidenceBody.append(node("p", "This artifact has not been produced yet.", "muted"));
      return;
    }
    const block = section("Product intelligence", artifact.evidenceClass);
    const grid = node("div", undefined, "meta-grid");
    grid.append(
      meta("Product", artifact.product, "founder-provided"),
      meta("Audience", artifact.audience, "founder-provided"),
      meta("Voice", artifact.voice, "founder-provided"),
      meta("Confirmed claim", artifact.confirmedClaim.text, "founder-provided"),
      meta("Claim source", artifact.confirmedClaim.url, "founder-provided"),
      meta("Founder note", artifact.founderNote, "founder-provided"),
    );
    block.append(grid, node("p", artifact.confirmedClaim.note, "muted small"));
    const questions = node("ul");
    for (const question of artifact.openQuestions ?? []) questions.append(node("li", question));
    block.append(node("h5", "Open questions"), questions);
    evidenceBody.append(block);
    return;
  }

  if (stage.key === "customer-pain") {
    const artifact = current.artifacts?.customerPain;
    if (!artifact) {
      evidenceBody.append(node("p", "This artifact has not been produced yet.", "muted"));
      return;
    }
    const block = section("Target customer & pain hypotheses", artifact.evidenceClass);
    block.append(hypothesisCard({ id: "Target customer", ...artifact.targetCustomer }));
    for (const hypothesis of artifact.painHypotheses ?? []) block.append(hypothesisCard(hypothesis));
    block.append(node("p", artifact.limitation, "muted small"));
    evidenceBody.append(block);
    evidenceBody.append(renderAssumptionsEditor());
    return;
  }

  if (stage.key === "source-support") {
    const artifact = current.artifacts?.sourceSupport;
    if (!artifact) {
      const block = section("Retrieved sources & support (in progress)", "source-verified-excerpt");
      const grid = node("div", undefined, "meta-grid");
      grid.append(
        meta("Requested", String(current.sources?.total ?? 0)),
        meta("Fetched so far", String(current.sources?.fetched ?? 0), "source-verified-excerpt"),
        meta("Skipped so far", String(current.sources?.skipped ?? 0)),
        meta("Blocked so far", String(current.sources?.blocked ?? 0)),
      );
      block.append(grid, node("p", "The source stage is still running. Persisted results appear as each retrieval finishes.", "muted small"));
      for (const item of current.sources?.items ?? []) block.append(sourceItemCard(item));
      evidenceBody.append(block);
      return;
    }
    const block = section("Retrieved sources & support", artifact.evidenceClass);
    const grid = node("div", undefined, "meta-grid");
    grid.append(
      meta("Requested", String(artifact.total)),
      meta("Fetched", String(artifact.fetched), "source-verified-excerpt"),
      meta("Skipped", String(artifact.skipped)),
      meta("Blocked", String(artifact.blocked)),
      meta("Coverage", artifact.coverageRatio === null ? "No external sources requested" : `${Math.round(artifact.coverageRatio * 100)}%`),
      meta("Tentative", artifact.tentative ? "Yes — work continues explicitly tentative" : "No"),
    );
    block.append(grid, node("p", artifact.limitation, "muted small"));
    // Active-only artifact counts and inputs stay unchanged. With Dispatch on,
    // the inspection list uses the raw recorded sources so an excluded source
    // keeps its receipt and review controls visible for re-acceptance.
    const inspectionItems = dispatchEnabled ? (current.sources?.items ?? []) : (artifact.items ?? []);
    if (!inspectionItems.length) {
      block.append(node("p", "No source URLs were requested. Market and competitor statements remain hypotheses.", "muted"));
    }
    for (const item of inspectionItems) block.append(sourceItemCard(item));
    evidenceBody.append(block);
    return;
  }



  if (stage.key === "competitive-positioning") {
    const artifact = current.artifacts?.competitivePositioning;
    if (!artifact) {
      evidenceBody.append(node("p", "This artifact has not been produced yet.", "muted"));
      return;
    }
    const block = section("Competitive positioning", artifact.evidenceClass);
    block.append(node("p", artifact.positioning));
    for (const alternative of artifact.alternatives ?? []) block.append(hypothesisCard(alternative));
    block.append(
      node("p", `Verified competitor claims: ${artifact.competitorClaims?.length ?? 0}`, "muted small"),
      node("p", artifact.limitation, "muted small"),
    );
    evidenceBody.append(block);
    return;
  }

  if (stage.key === "offer-conversion") {
    const artifact = current.artifacts?.offerConversion;
    if (!artifact) {
      evidenceBody.append(node("p", "This artifact has not been produced yet.", "muted"));
      return;
    }
    const block = section("Offer & conversion", artifact.evidenceClass);
    const grid = node("div", undefined, "meta-grid");
    grid.append(
      meta("Offer", artifact.offer.value, artifact.offer.evidenceClass),
      meta("Call to action", artifact.cta.value, artifact.cta.evidenceClass),
      meta("Objective focus", artifact.objectiveFocus, "recommendation"),
      meta("Revenue", "Not measured — no invented revenue"),
    );
    block.append(grid, node("p", artifact.offer.basis, "muted small"));
    const path = node("ul");
    for (const step of artifact.conversionPath ?? []) path.append(node("li", step));
    block.append(node("h5", "Conversion path"), path);
    for (const friction of artifact.frictionToCheck ?? []) {
      block.append(hypothesisCard({ id: "Friction to check", statement: friction, evidenceClass: "hypothesis" }));
    }
    const proof = node("ul");
    for (const item of artifact.proofNeeded ?? []) proof.append(node("li", item));
    block.append(node("h5", "Proof needed"), proof, node("p", artifact.revenueNote, "notice small"));
    evidenceBody.append(block);
    return;
  }

  if (stage.key === "campaign-concepts") {
    const concepts = current.artifacts?.concepts;
    if (!concepts?.length) {
      evidenceBody.append(node("p", "Concepts have not been produced yet.", "muted"));
      return;
    }
    const block = section("3 campaign concepts", "recommendation");
    const replayLocked = isReplaying();
    const locked = state.busy || current.status === "running" || current.status === "interrupted" ||
      !current.usable || Boolean(current.approval) || replayLocked;
    for (const concept of concepts) {
      const card = node("article", undefined, "concept-card");
      const head = node("div", undefined, "artifact-head");
      const selected = current.selection?.conceptId === concept.id;
      head.append(node("strong", concept.title), labelPill(concept.evidenceClass));
      if (selected) {
        head.append(pill(
          current.selection.selectionSource === "founder" ? "Selected by founder" : "Recommended default",
          "selected-pill",
        ));
      }
      card.append(head);
      card.append(
        node("p", concept.angle),
        node("p", `Differentiation: ${concept.differentiation}`, "muted small"),
        node("p", "Founder note", "meta-label"),
        node("pre", concept.founderNote, "export-copy"),
        node("p", `Hook: ${concept.hook}`, "muted small"),
        node("p", `Offer: ${concept.offer} · CTA: ${concept.cta}`, "muted small"),
        hypothesisCard({ id: "Concept hypothesis", statement: concept.hypothesis?.statement ?? "", evidenceClass: "hypothesis" }),
      );
      const selectButton = node("button", selected ? "Selected concept" : "Select this concept", selected ? "secondary" : "compact");
      selectButton.type = "button";
      selectButton.disabled = locked || selected;
      selectButton.title = replayLocked ? replayLockNote() : "";
      selectButton.addEventListener("click", () => void selectConcept(concept.id, selectButton));
      card.append(selectButton);
      block.append(card);
    }
    evidenceBody.append(block);
    return;
  }

  if (stage.key === "founder-voice") {
    const artifact = current.artifacts?.founderVoice;
    if (!artifact) {
      evidenceBody.append(node("p", "Founder-voice variations have not been produced yet.", "muted"));
      return;
    }
    const block = section("Founder-voice variations", artifact.evidenceClass);
    block.append(
      node("p", `Voice guidance: ${artifact.voice}`, "muted"),
      node("p", artifact.generator, "muted small"),
    );
    const titles = new Map((current.artifacts.concepts ?? []).map((concept) => [concept.id, concept.title]));
    for (const variation of artifact.variations ?? []) {
      const card = node("article", undefined, "variation-card");
      const head = node("div", undefined, "artifact-head");
      head.append(
        node("strong", `${titles.get(variation.conceptId) ?? variation.conceptId} · ${variation.channel.toUpperCase()} ${variation.label}`),
        labelPill("recommendation"),
      );
      card.append(
        head,
        node("p", `Hook: ${variation.hook}`),
        node("pre", variation.body, "export-copy"),
        node("p", `CTA: ${variation.cta}`, "muted small"),
        node("p", variation.note, "muted small"),
      );
      block.append(card);
    }
    evidenceBody.append(block);
    return;
  }

  if (stage.key === "approval-queue") {
    const artifact = current.approvalQueue ?? current.artifacts?.approvalQueue;
    if (!artifact) {
      evidenceBody.append(node("p", "The approval queue has not been produced yet.", "muted"));
      return;
    }
    const block = section("Approval-ready queue", artifact.evidenceClass);
    const grid = node("div", undefined, "meta-grid");
    grid.append(
      meta("Selected concept", artifact.selectedConceptTitle),
      meta("Strategy revision", artifact.revision ? `${artifact.revision.slice(0, 16)}…` : "Pending"),
      meta("Strategy approved", artifact.approved ? formatTime(artifact.approvedAt) : "Not yet"),
      meta("Linked campaign", artifact.linkedCampaignId ?? "Not created yet"),
    );
    block.append(grid);
    for (const requirement of artifact.requirements ?? []) {
      block.append(node("p", `• ${requirement}`, "muted small"));
    }
    block.append(node("p", artifact.note, "notice small"));
    if (artifact.approved && current.linkedCampaign) {
      block.append(node("h5", `Linked campaign drafts (${artifact.variants?.length ?? 0})`));
      for (const variant of artifact.variants ?? []) {
        const card = node("article", undefined, "variation-card");
        const head = node("div", undefined, "artifact-head");
        head.append(node("strong", `${variant.channel.toUpperCase()} ${variant.label}`), statePill(variant.status));
        card.append(head, node("p", variant.hook), node("p", `Revision ${variant.revision.slice(0, 12)}…`, "muted small"));
        block.append(card);
      }
      const link = node("a", "Open existing review queue →", "text-link");
      link.href = current.linkedCampaign.reviewUrl ?? artifact.reviewUrl;
      block.append(link);
    }
    evidenceBody.append(block);
    return;
  }

  if (stage.key === "measurement-plan") {
    const artifact = current.artifacts?.measurementPlan;
    if (!artifact) {
      evidenceBody.append(node("p", "The measurement plan has not been produced yet.", "muted"));
      return;
    }
    const block = section("Experiment measurement plan", artifact.evidenceClass);
    const grid = node("div", undefined, "meta-grid");
    grid.append(
      meta("Variable", artifact.variable),
      meta("Fixed factors", (artifact.fixedFactors ?? []).join(", ")),
      meta("Channels", (artifact.channels ?? []).join(", ")),
      meta("Primary metric", artifact.primaryMetric),
      meta("Window", `${artifact.windowHours} hours`),
      meta("Data class", artifact.dataClass),
      meta("Revenue", "Not measured — no invented revenue"),
    );
    block.append(
      grid,
      node("p", artifact.hypothesis, "muted"),
      node("p", artifact.comparisonRule, "muted small"),
      node("p", artifact.objectiveFocus, "muted small"),
      node("p", artifact.revenueNote, "notice small"),
      node("p", `Next test: ${artifact.nextTest}`, "muted small"),
    );
    if (current.linkedCampaign) {
      block.append(
        node("h5", "Actual linked campaign evidence"),
        node(
          "p",
          `Publication receipts: ${current.linkedCampaign.publicationReceipts.length}. Measured observations are only those recorded manually; no revenue is invented.`,
          "muted small",
        ),
        node("p", `Next test from existing guidance: ${current.linkedCampaign.summary.nextTest}`, "muted small"),
      );
      const table = node("table");
      const head = node("thead");
      const headings = node("tr");
      for (const name of ["Draft", "Publication receipt", "Exposure", "Clicks", "Beta signups"]) {
        headings.append(node("th", name));
      }
      head.append(headings);
      const body = node("tbody");
      for (const row of current.linkedCampaign.summary.rows ?? []) {
        const tr = node("tr");
        const publication = row.receipt ? `${row.receipt.url} (${row.receipt.verification})` : "Pending";
        const exposure = row.observation
          ? `${row.observation.impressions ?? "Unknown"} ${row.observation.metric ?? ""}`.trim()
          : "Pending";
        const clicks = row.observation ? (row.observation.clicks ?? "Unknown") : "Pending";
        const signups = row.optIns === null || row.optIns === undefined ? "Unknown" : row.optIns;
        tr.append(
          node("th", `${row.channel.toUpperCase()} ${row.label}`),
          node("td", publication),
          node("td", exposure),
          node("td", String(clicks)),
          node("td", String(signups)),
        );
        body.append(tr);
      }
      table.append(head, body);
      const wrapper = node("div", undefined, "table-wrap");
      wrapper.append(table);
      block.append(wrapper);
    }
    evidenceBody.append(block);
  }
}

function renderAssumptionsEditor() {
  const current = state.current;
  const block = section("Assumptions (editable)", "hypothesis");
  block.append(node(
    "p",
    "Revise an assumption to regenerate downstream concepts and voice variations deterministically. The change persists with a new revision.",
    "muted small",
  ));
  const replayLocked = isReplaying();
  if (replayLocked) block.append(node("p", replayLockNote(), "notice small"));
  const locked = state.busy || current.status === "running" || current.status === "interrupted" ||
    !current.usable || Boolean(current.approval) || replayLocked;
  for (const assumption of current.assumptions ?? []) {
    const card = node("article", undefined, "assumption-card");
    const head = node("div", undefined, "artifact-head");
    head.append(node("strong", assumption.label), labelPill(assumption.evidenceClass));
    card.append(head);
    if (assumption.revised) card.append(node("p", `Original: ${assumption.original}`, "muted small"));
    const form = node("form");
    const label = node("label", "Assumption statement");
    const input = node("textarea");
    input.rows = 2;
    input.maxLength = 300;
    input.required = true;
    input.value = assumption.statement;
    input.disabled = replayLocked;
    label.append(input);
    const save = node("button", assumption.revised ? "Revise again" : "Revise assumption", "secondary");
    save.type = "submit";
    save.disabled = locked;
    if (replayLocked) {
      input.title = replayLockNote();
      save.title = replayLockNote();
    }
    form.append(label, save);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void reviseAssumption(assumption.id, input.value, save);
    });
    card.append(form);
    if (assumption.revisedAt) card.append(node("p", `Revised at ${formatTime(assumption.revisedAt)}`, "muted small"));
    block.append(card);
  }
  return block;
}

function renderEvents() {
  const list = byId("event-list");
  list.replaceChildren();
  const events = state.current?.events ?? [];
  for (const event of events) {
    const item = node("li");
    item.append(
      node("strong", event.type),
      node("span", ` · ${formatTime(event.at)} · `),
      node("span", event.message ?? ""),
    );
    list.append(item);
  }
  byId("event-details").hidden = events.length === 0;
}

function renderEvidenceReviewSummary() {
  const review = state.current?.evidenceReview;
  const block = section("Evidence review (owner-only)", "founder-provided");
  block.id = "evidence-review-section";
  if (!review) {
    block.append(node("p", "Evidence review is not available for this run.", "muted small"));
    return block;
  }
  block.append(node("p", review.note, "muted small"));
  const counts = node("div", undefined, "meta-grid");
  counts.append(
    meta("Fetched receipts", String(review.counts.fetched)),
    meta("Active support", String(review.counts.active)),
    meta("Accepted", String(review.counts.accepted)),
    meta("Excluded", String(review.counts.excluded)),
    meta("Unreviewed", String(review.counts.unreviewed)),
    meta("Founder corrections", String(review.counts.corrections)),
  );
  block.append(counts);
  for (const source of review.sources ?? []) {
    const card = node("article", undefined, "variation-card evidence-review-source");
    card.dataset.sourceId = source.sourceId;
    card.dataset.reviewStatus = source.reviewStatus;
    const head = node("div", undefined, "artifact-head");
    head.append(
      node("strong", source.title || source.host || source.url),
      pill(source.reviewStatus, `state-${source.reviewStatus}`),
    );
    card.append(
      head,
      node("p", `${source.url} · ${source.status}${source.active ? " · active support" : " · not active support"}`, "muted small"),
      node("p", `Receipt: ${source.receipt?.contentHash ? `SHA-256 ${source.receipt.contentHash.slice(0, 16)}…` : "none"} · fetched ${formatTime(source.fetchedAt)}`, "muted small"),
    );
    if (source.review) {
      card.append(node("p", `Decision: ${source.review.decision} — ${source.review.reason}`, "muted small"));
    }
    for (const correction of source.corrections ?? []) {
      card.append(node("p", `Founder-provided correction: ${correction.statement}`, "muted small"));
    }
    block.append(card);
  }
  if (reviewLockNote()) block.append(node("p", reviewLockNote(), "notice small"));
  return block;
}

function renderFactorForm(factor, activeSources) {
  const form = node("form", undefined, "decision-aid-form");
  form.dataset.factor = factor.id;
  const scoreLabel = node("label", "Rating (0–10, or blank for unknown)");
  const scoreInput = node("input");
  scoreInput.type = "number";
  scoreInput.min = "0";
  scoreInput.max = "10";
  scoreInput.step = "1";
  scoreInput.dataset.role = "factor-score";
  scoreInput.value = factor.score === null ? "" : String(factor.score);
  scoreLabel.append(scoreInput);
  const kindLabel = node("label", "Support provenance");
  const kindSelect = node("select");
  kindSelect.dataset.role = "support-kind";
  for (const [value, label] of [["retrieved-source", "Retrieved source IDs"], ["founder-provided", "Founder-provided observation"]]) {
    const option = node("option", label);
    option.value = value;
    kindSelect.append(option);
  }
  kindSelect.value = factor.provenance ?? "retrieved-source";
  kindLabel.append(kindSelect);
  const sourceLabel = node("label", "Active retrieved source IDs (multi-select)");
  const sourceSelect = node("select");
  sourceSelect.multiple = true;
  sourceSelect.size = Math.min(3, Math.max(1, activeSources.length));
  sourceSelect.dataset.role = "support-source";
  const cited = new Set(factor.support?.sourceIds ?? []);
  for (const source of activeSources) {
    const option = node("option", `${source.host} · ${source.title || source.url}`);
    option.value = source.sourceId;
    option.selected = cited.has(source.sourceId);
    sourceSelect.append(option);
  }
  sourceLabel.append(sourceSelect);
  const observationLabel = node("label", "Founder-provided observation (explicit)");
  const observationInput = node("textarea");
  observationInput.rows = 2;
  observationInput.maxLength = 500;
  observationInput.dataset.role = "support-observation";
  observationInput.value = factor.support?.observation ?? "";
  observationLabel.append(observationInput);
  const observedAtLabel = node("label", "Founder-recorded observation date (optional)");
  const observedAtInput = node("input");
  observedAtInput.type = "datetime-local";
  observedAtInput.dataset.role = "support-observed-at";
  observedAtLabel.append(observedAtInput);
  const rationaleLabel = node("label", "Rationale (bounded)");
  const rationaleInput = node("input");
  rationaleInput.maxLength = 300;
  rationaleInput.dataset.role = "factor-rationale";
  rationaleInput.value = factor.rationale ?? "";
  rationaleLabel.append(rationaleInput);
  const limitationsLabel = node("label", "Limitations (bounded)");
  const limitationsInput = node("input");
  limitationsInput.maxLength = 300;
  limitationsInput.dataset.role = "factor-limitations";
  limitationsInput.value = factor.limitations ?? "";
  limitationsLabel.append(limitationsInput);
  const saveButton = node("button", "Save rating", "secondary");
  saveButton.type = "submit";
  saveButton.dataset.action = "save-rating";
  form.append(scoreLabel, kindLabel, sourceLabel, observationLabel, observedAtLabel, rationaleLabel, limitationsLabel, saveButton);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const rawScore = scoreInput.value.trim();
    const score = rawScore === "" ? null : Number(rawScore);
    const support = kindSelect.value === "retrieved-source"
      ? { kind: "retrieved-source", sourceIds: selectedValues(sourceSelect) }
      : { kind: "founder-provided", observation: observationInput.value, observedAt: toIsoOrNull(observedAtInput.value) };
    void saveRating(factor.id, {
      score,
      support,
      rationale: rationaleInput.value,
      limitations: limitationsInput.value,
    }, saveButton);
  });
  return form;
}

function renderWhyNow(aid, editable, activeSources) {
  const wrapper = section("Why-now: observed date vs inferred deadline or estimate", "recommendation");
  wrapper.id = "why-now-section";
  const why = aid.whyNow ?? { kind: "unknown" };
  wrapper.append(node("p", `Current: ${why.label ?? why.kind}${why.statement ? ` — ${why.statement}` : ""}`, "muted small"));
  const observedVerified = why.observedDate?.verified === true && Boolean(why.verifiedDate);
  if (why.observedDate) {
    const observed = node(
      "p",
      observedVerified
        ? `Retrieval receipt time: ${formatTime(why.observedDate.date)} — ${why.observedDate.label}`
        : `Founder-recorded observation date (not independently verified): ${formatTime(why.observedDate.date)} — founder-provided attribution; not a confirmed market event or deadline`,
      "muted small",
    );
    observed.id = "why-now-observed-date";
    observed.dataset.verified = String(observedVerified);
    observed.dataset.basis = why.observedDate.basis ?? "";
    wrapper.append(observed);
    wrapper.append(node(
      "p",
      observedVerified
        ? "This is the server retrieval receipt time only, not a confirmed market event or deadline."
        : "This is a founder-provided observation date only, not an independently verified date or a confirmed market event or deadline.",
      "muted small",
    ));
  } else {
    wrapper.append(node("p", "Observed date: not shown — no supporting observed evidence for this why-now.", "muted small"));
  }
  if (why.deadline) {
    wrapper.append(node("p", `${why.deadline.label}: ${why.deadline.statement}`, "muted small"));
  }
  if (!editable) return wrapper;
  const form = node("form", undefined, "why-now-form");
  form.id = "why-now-form";
  const kindLabel = node("label", "Why-now kind");
  const kindSelect = node("select");
  kindSelect.dataset.role = "why-now-kind";
  for (const [value, label] of [["unknown", "Unknown"], ["observed", "Observed (needs supporting evidence and date)"], ["inferred", "Inferred (no verified date)"]]) {
    const option = node("option", label);
    option.value = value;
    kindSelect.append(option);
  }
  kindSelect.value = why.kind ?? "unknown";
  kindLabel.append(kindSelect);
  const statementLabel = node("label", "Why-now statement (bounded)");
  const statementInput = node("textarea");
  statementInput.rows = 2;
  statementInput.maxLength = 300;
  statementInput.dataset.role = "why-now-statement";
  statementInput.value = why.statement ?? "";
  statementLabel.append(statementInput);
  const supportKindLabel = node("label", "Observed support provenance");
  const supportKind = node("select");
  supportKind.dataset.role = "why-now-support-kind";
  for (const [value, label] of [["retrieved-source", "Retrieved source IDs"], ["founder-provided", "Founder-provided observation"]]) {
    const option = node("option", label);
    option.value = value;
    supportKind.append(option);
  }
  supportKind.value = why.support?.kind ?? "retrieved-source";
  supportKindLabel.append(supportKind);
  const sourceLabel = node("label", "Active retrieved source IDs (multi-select)");
  const sourceSelect = node("select");
  sourceSelect.multiple = true;
  sourceSelect.size = Math.min(3, Math.max(1, activeSources.length));
  sourceSelect.dataset.role = "why-now-support-source";
  const cited = new Set(why.support?.sourceIds ?? []);
  for (const source of activeSources) {
    const option = node("option", `${source.host} · ${source.title || source.url}`);
    option.value = source.sourceId;
    option.selected = cited.has(source.sourceId);
    sourceSelect.append(option);
  }
  sourceLabel.append(sourceSelect);
  const observationLabel = node("label", "Founder-provided observation (for observed founder support)");
  const observationInput = node("textarea");
  observationInput.rows = 2;
  observationInput.maxLength = 500;
  observationInput.dataset.role = "why-now-support-observation";
  observationInput.value = why.support?.observation ?? "";
  observationLabel.append(observationInput);
  const observedAtLabel = node("label", "Founder-recorded observation date (required for founder-provided observed why-now)");
  const observedAtInput = node("input");
  observedAtInput.type = "datetime-local";
  observedAtInput.dataset.role = "why-now-support-observed-at";
  observedAtLabel.append(observedAtInput);
  const deadlineLabel = node("label", "Inferred deadline or estimate (not a verified date)");
  const deadlineInput = node("input");
  deadlineInput.maxLength = 200;
  deadlineInput.dataset.role = "why-now-deadline";
  deadlineInput.value = why.deadline?.statement ?? "";
  deadlineLabel.append(deadlineInput);
  const saveButton = node("button", "Save why-now", "secondary");
  saveButton.type = "submit";
  saveButton.dataset.action = "save-why-now";
  form.append(kindLabel, statementLabel, supportKindLabel, sourceLabel, observationLabel, observedAtLabel, deadlineLabel, saveButton);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const kind = kindSelect.value;
    const payload = {
      kind,
      statement: statementInput.value,
      deadline: deadlineInput.value,
    };
    if (kind === "observed") {
      payload.support = supportKind.value === "retrieved-source"
        ? { kind: "retrieved-source", sourceIds: selectedValues(sourceSelect) }
        : { kind: "founder-provided", observation: observationInput.value, observedAt: toIsoOrNull(observedAtInput.value) };
    }
    void saveWhyNow(payload, saveButton);
  });
  wrapper.append(form);
  return wrapper;
}

function renderDecisionAid(detail) {
  const aid = detail.decisionAid;
  const block = section("Owner decision aid (five factors)", "recommendation");
  block.id = "decision-aid-section";
  if (!aid) {
    block.append(node("p", "Decision aid is not available for this opportunity.", "muted small"));
    return block;
  }
  block.append(node("p", aid.note, "muted small"));
  const composite = node("p", undefined, "notice small");
  composite.id = "decision-aid-composite";
  if (aid.composite) {
    composite.textContent = `Weighted decision-aid score: ${aid.composite.score} / ${aid.composite.scaleMax} — ${aid.composite.label}`;
  } else {
    composite.textContent = `Composite unknown — not emitted until all five factors have valid support. Missing or stale: ${aid.missingFactors.join(", ") || "none"}.`;
  }
  block.append(composite);
  const editable = canEditReview();
  const activeSources = (state.current?.evidenceReview?.sources ?? []).filter((source) => source.active);
  for (const factor of aid.factors ?? []) {
    const card = node("article", undefined, "hypothesis-card decision-aid-factor");
    card.dataset.factor = factor.id;
    card.dataset.status = factor.status;
    const head = node("div", undefined, "artifact-head");
    head.append(
      node("strong", `${factor.label} · ${factor.weightPercent}%`),
      pill(factor.status, `state-${factor.status}`),
    );
    if (factor.provenance) {
      head.append(pill(
        factor.provenanceLabel ?? (factor.provenance === "retrieved-source" ? "Retrieved source" : "Founder-provided"),
        `label-${factor.provenance === "retrieved-source" ? "source-verified-excerpt" : "founder-provided"}`,
      ));
    }
    card.append(head);
    card.append(node(
      "p",
      `Rating: ${factor.score === null ? "Unknown" : `${factor.score} / 10`}${factor.stale ? ` — ${factor.staleReason ?? "stale"}` : ""}`,
      "muted small",
    ));
    if (factor.observedDate) {
      const verified = factor.observedDate.verified === true;
      card.append(node(
        "p",
        verified
          ? `Retrieval receipt time: ${formatTime(factor.observedDate.date)} — ${factor.observedDate.label}`
          : `Founder-recorded observation date (not independently verified): ${formatTime(factor.observedDate.date)} — founder-provided attribution; not a confirmed market event or deadline`,
        "muted small",
      ));
    }
    if (factor.provenance === "retrieved-source" && factor.support?.sourceUrls?.length) {
      card.append(node(
        "p",
        `Cited active source IDs: ${factor.support.sourceIds.join(", ")} (${factor.support.sourceUrls.join(", ")})`,
        "muted small",
      ));
    }
    if (factor.provenance === "founder-provided" && factor.support?.observation) {
      card.append(node("p", `Founder-provided observation: ${factor.support.observation}`, "muted small"));
    }
    if (factor.rationale) card.append(node("p", `Rationale: ${factor.rationale}`, "muted small"));
    if (factor.limitations) card.append(node("p", `Limitations: ${factor.limitations}`, "muted small"));
    if (factor.frameworkRefs?.length) {
      card.append(node(
        "p",
        `Framework references (not retrieved evidence): ${factor.frameworkRefs.map((ref) => ref.name).join(", ")}`,
        "muted small",
      ));
    }
    if (editable) card.append(renderFactorForm(factor, activeSources));
    block.append(card);
  }
  block.append(renderWhyNow(aid, editable, activeSources));
  const links = aid.links ?? {};
  block.append(node(
    "p",
    `Links: strategy ${links.strategyId} · opportunity ${links.opportunityId} · revision ${links.strategyRevision ? `${links.strategyRevision.slice(0, 12)}…` : "pending"} · campaign ${links.campaignId ?? "not linked"} · approval ${links.approval?.approved ? "approved" : "not approved"} · qualification ${links.qualificationStatus ?? "unqualified"}`,
    "muted small",
  ));
  if (reviewLockNote()) block.append(node("p", reviewLockNote(), "notice small"));
  return block;
}

function renderOpportunity() {
  const panel = byId("opportunity-panel");
  const summary = state.current?.opportunity;
  const body = byId("opportunity-body");
  if (!summary) {
    panel.hidden = true;
    body.replaceChildren();
    return;
  }
  panel.hidden = false;
  const detail = state.opportunity?.id === summary.id ? state.opportunity : summary;
  const statusPill = byId("opportunity-status");
  statusPill.textContent = detail.status ?? summary.status;
  statusPill.className = `pill state-${detail.status ?? summary.status}`;
  byId("opportunity-intro").textContent =
    `One primary opportunity per strategy. ${detail.evidenceSummary?.fetchedSources ?? 0} fetched source(s); demand ${detail.evidenceSummary?.demand ?? "unverified"}; purchase readiness ${detail.evidenceSummary?.purchaseReadiness ?? "unverified"}. Retrieved product or timing context cannot by itself qualify an opportunity.`;
  body.replaceChildren();
  const replayLocked = isReplaying();

  const overview = node("div", undefined, "meta-grid");
  overview.append(
    meta("Status", detail.status ?? "unknown"),
    meta("Qualification", detail.qualification?.qualified ? "Owner-confirmed qualified" : (detail.qualification?.status ?? "unqualified")),
    meta("Founder annotations", String(detail.founderAnnotations?.length ?? 0)),
    meta("Linked campaign", detail.campaignId ?? "Not linked yet"),
    meta("Selected concept", detail.conceptId ?? "Not selected yet"),
    meta("Strategy revision", detail.strategyRevision ? `${detail.strategyRevision.slice(0, 12)}…` : "Pending"),
  );
  body.append(overview);
  if (dispatchEnabled) {
    body.append(renderEvidenceReviewSummary());
    body.append(renderDecisionAid(detail));
  }

  const fieldsBlock = section("Structured evaluation", "recommendation");
  for (const field of detail.fields ?? []) {
    const card = node("article", undefined, "hypothesis-card");
    const head = node("div", undefined, "artifact-head");
    head.append(node("strong", field.label ?? field.id), labelPill(field.evidenceClass ?? "hypothesis"));
    card.append(head, node("p", field.statement ?? ""));
    if (field.basis) card.append(node("p", `Basis: ${field.basis}`, "muted small"));
    if (field.scope) card.append(node("p", `Scope: ${field.scope} — supports product or timing context only.`, "muted small"));
    if (field.sourceRefs?.length) card.append(node("p", `Source refs: ${field.sourceRefs.join(", ")}`, "muted small"));
    if (field.namedPublicBusiness) {
      card.append(node(
        "p",
        `Named public business opportunity: ${field.namedPublicBusiness.name}${field.namedPublicBusiness.evidenceSourceUrl ? ` (${field.namedPublicBusiness.evidenceSourceUrl})` : ""}`,
        "muted small",
      ));
    }
    if (field.status === "gap" && field.question) card.append(node("p", `Open question: ${field.question}`, "muted small"));
    fieldsBlock.append(card);
  }
  body.append(fieldsBlock);

  const evidenceBlock = section("Retrieved evidence (product or timing context only)", "source-verified-excerpt");
  for (const item of detail.evidence ?? []) {
    const card = node("article", undefined, "source-card");
    const head = node("div", undefined, "artifact-head");
    head.append(
      node("strong", item.title || item.host),
      pill((item.supportedContexts ?? []).join(" / ") || "context", "label-source-verified-excerpt"),
    );
    card.append(
      head,
      node("p", item.sourceUrl, "source-url"),
      node("pre", item.excerpt, "source-excerpt"),
      node("p", item.note ?? "", "muted small"),
    );
    evidenceBlock.append(card);
  }
  body.append(evidenceBlock);

  const actionsBlock = section("Recommended ethical next actions", "recommendation");
  const actionList = node("ul");
  for (const action of detail.nextActions ?? []) {
    const item = node("li");
    item.append(node("strong", action.action), node("span", ` — ${action.rationale}`));
    actionList.append(item);
  }
  actionsBlock.append(actionList);
  if (detail.recommendation) {
    actionsBlock.append(node("p", `Primary recommendation: ${detail.recommendation.action}. ${detail.recommendation.rationale}`, "muted small"));
  }
  body.append(actionsBlock);

  const refs = node("details");
  refs.append(node("summary", `Framework references (${detail.frameworkRefs?.length ?? 0}) — not retrieved market evidence`));
  const refsList = node("ul");
  for (const ref of detail.frameworkRefs ?? []) {
    const item = node("li");
    item.append(node("strong", ref.name), node("span", ` — ${ref.application} `));
    const urls = Array.isArray(ref.urls) ? ref.urls : [ref.url];
    for (const url of urls) {
      const link = node("a", url, "text-link");
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      item.append(link, document.createTextNode(" "));
    }
    refsList.append(item);
  }
  refs.append(refsList, node("p", detail.referencesNote ?? "Framework references are not retrieved market evidence.", "muted small"));
  body.append(refs);

  const annotationsBlock = section("Founder-recorded evidence", "founder-annotation");
  if (!detail.founderAnnotations?.length) {
    annotationsBlock.append(node("p", "No founder evidence recorded yet. Retrieved source context alone cannot qualify the opportunity.", "muted small"));
  }
  for (const annotation of detail.founderAnnotations ?? []) {
    annotationsBlock.append(node("p", `${annotation.field}: ${annotation.statement} (${formatTime(annotation.recordedAt)})`, "muted small"));
  }
  if (replayLocked) annotationsBlock.append(node("p", replayLockNote(), "notice small"));
  const evidenceForm = node("form");
  const fieldLabel = node("label", "Evaluation field");
  const fieldSelect = node("select");
  fieldSelect.name = "field";
  for (const field of detail.fields ?? []) {
    const opt = node("option", field.label ?? field.id);
    opt.value = field.id;
    fieldSelect.append(opt);
  }
  const generalOption = node("option", "General opportunity evidence");
  generalOption.value = "general";
  fieldSelect.append(generalOption);
  fieldLabel.append(fieldSelect);
  const statementLabel = node("label", "Founder evidence statement");
  const statementInput = node("textarea");
  statementInput.name = "statement";
  statementInput.rows = 2;
  statementInput.maxLength = 500;
  statementInput.required = true;
  statementLabel.append(statementInput);
  const sourceLabel = node("label", "Evidence source (optional)");
  const sourceSelect = node("select");
  sourceSelect.name = "sourceUrl";
  const noSource = node("option", "No retrieved source");
  noSource.value = "";
  sourceSelect.append(noSource);
  for (const item of detail.evidence ?? []) {
    const opt = node("option", item.title || item.host);
    opt.value = item.sourceUrl;
    sourceSelect.append(opt);
  }
  sourceLabel.append(sourceSelect);
  const evidenceButton = node("button", "Record founder evidence", "secondary");
  evidenceButton.type = "submit";
  fieldSelect.disabled = replayLocked;
  statementInput.disabled = replayLocked;
  sourceSelect.disabled = replayLocked;
  evidenceButton.disabled = replayLocked;
  if (replayLocked) {
    for (const control of [fieldSelect, statementInput, sourceSelect, evidenceButton]) control.title = replayLockNote();
  }
  evidenceForm.append(fieldLabel, statementLabel, sourceLabel, evidenceButton);
  evidenceForm.addEventListener("submit", (event) => {
    event.preventDefault();
    void recordEvidence(fieldSelect.value, statementInput.value, sourceSelect.value, evidenceButton);
  });
  annotationsBlock.append(evidenceForm);
  body.append(annotationsBlock);

  const qualificationBlock = section("Owner qualification (explicit)", "founder-provided");
  qualificationBlock.append(node(
    "p",
    `Current: ${detail.qualification?.qualified ? "qualified" : detail.qualification?.status ?? "unqualified"}${detail.qualification?.confirmedAt ? ` at ${formatTime(detail.qualification.confirmedAt)}` : ""}`,
    "muted small",
  ));
  if (replayLocked) qualificationBlock.append(node("p", replayLockNote(), "notice small"));
  const qualForm = node("form");
  const qualStatusLabel = node("label", "Qualification status");
  const qualStatus = node("select");
  qualStatus.name = "status";
  for (const [value, label] of [["qualified", "Qualified"], ["needs-evidence", "Needs evidence"], ["not-qualified", "Not qualified"]]) {
    const opt = node("option", label);
    opt.value = value;
    qualStatus.append(opt);
  }
  qualStatusLabel.append(qualStatus);
  const qualNoteLabel = node("label", "Owner note (optional)");
  const qualNote = node("input");
  qualNote.name = "note";
  qualNote.maxLength = 300;
  qualNoteLabel.append(qualNote);
  const qualCheckLabel = node("label", "Confirm explicit owner decision");
  qualCheckLabel.className = "check";
  const qualCheck = node("input");
  qualCheck.type = "checkbox";
  qualCheck.name = "confirmed";
  qualCheck.required = true;
  qualCheckLabel.append(qualCheck, document.createTextNode(" I confirm this explicit owner decision."));
  const qualButton = node("button", "Save qualification", "secondary");
  qualButton.type = "submit";
  qualStatus.disabled = replayLocked;
  qualNote.disabled = replayLocked;
  qualCheck.disabled = replayLocked;
  qualButton.disabled = replayLocked;
  if (replayLocked) {
    for (const control of [qualStatus, qualNote, qualCheck, qualButton]) control.title = replayLockNote();
  }
  qualForm.append(qualStatusLabel, qualNoteLabel, qualCheckLabel, qualButton);
  qualForm.addEventListener("submit", (event) => {
    event.preventDefault();
    void qualifyOpportunity(qualStatus.value, qualNote.value, qualCheck.checked, qualButton);
  });
  qualificationBlock.append(qualForm);
  body.append(qualificationBlock);

  const requestsBlock = section("Consented requests & qualified leads", "source-verified-excerpt");
  requestsBlock.append(node(
    "p",
    "Requests come from consented beta signups attributed to exported revisions of the linked campaign. No email addresses are shown here.",
    "muted small",
  ));
  if (replayLocked) requestsBlock.append(node("p", replayLockNote(), "notice small"));
  const requests = detail.requests ?? [];
  if (!requests.length) {
    requestsBlock.append(node(
      "p",
      "No attributed consented requests yet. Export an approved revision, publish manually, record the publication receipt, and wait for an attributed opt-in.",
      "muted small",
    ));
  }
  for (const request of requests) {
    const card = node("article", undefined, "variation-card");
    card.append(
      node("strong", `${request.channel?.toUpperCase() || "Channel"} · request ${request.requestId.slice(0, 8)}`),
      node("p", `Consent: ${formatTime(request.consentAt)} · revision ${request.revision.slice(0, 12)}…`, "muted small"),
      node("p", `Publication recorded: ${request.publicationRecorded ? "yes" : "no"} · lead status: ${request.leadStatus ?? "not qualified"}`, "muted small"),
    );
    const leadButton = node("button", request.leadStatus === "qualified" ? "Lead qualified" : "Confirm qualified lead", "secondary");
    leadButton.type = "button";
    leadButton.disabled = request.leadStatus === "qualified" || !detail.qualification?.qualified || !request.publicationRecorded || replayLocked;
    if (replayLocked) leadButton.title = replayLockNote();
    leadButton.addEventListener("click", () => { void qualifyLead(request.requestId, leadButton); });
    card.append(leadButton);
    requestsBlock.append(card);
  }
  for (const lead of detail.leads ?? []) {
    requestsBlock.append(node(
      "p",
      `Qualified lead ${lead.id.slice(0, 8)} · ${lead.campaignId} · ${lead.variantId} · revision ${lead.revision.slice(0, 12)}… · ${lead.source}`,
      "muted small",
    ));
  }
  body.append(requestsBlock);

  const paymentsBlock = section("Owner-recorded payments", "recommendation");
  paymentsBlock.append(node(
    "p",
    "Owner recorded — not payment-provider verified. Strictly positive minor units; totals stay per currency. No revenue is inferred from clicks or opt-ins.",
    "muted small",
  ));
  if (replayLocked) paymentsBlock.append(node("p", replayLockNote(), "notice small"));
  const qualifiedLeads = (detail.leads ?? []).filter((lead) => lead.status === "qualified");
  if (qualifiedLeads.length) {
    const payForm = node("form");
    const leadLabel = node("label", "Qualified lead");
    const leadSelect = node("select");
    leadSelect.name = "leadId";
    for (const lead of qualifiedLeads) {
      const opt = node("option", `${lead.id.slice(0, 8)} · ${lead.revision.slice(0, 10)}…`);
      opt.value = lead.id;
      leadSelect.append(opt);
    }
    leadLabel.append(leadSelect);
    const amountLabel = node("label", "Actual amount (minor units)");
    const amountInput = node("input");
    amountInput.name = "amountMinor";
    amountInput.type = "number";
    amountInput.min = "1";
    amountInput.step = "1";
    amountInput.required = true;
    amountLabel.append(amountInput);
    const currencyLabel = node("label", "Currency (3 letters)");
    const currencyInput = node("input");
    currencyInput.name = "currency";
    currencyInput.maxLength = 3;
    currencyInput.placeholder = "USD";
    currencyInput.required = true;
    currencyLabel.append(currencyInput);
    const paidAtLabel = node("label", "Payment date");
    const paidAtInput = node("input");
    paidAtInput.name = "paidAt";
    paidAtInput.type = "datetime-local";
    paidAtInput.required = true;
    paidAtLabel.append(paidAtInput);
    const refLabel = node("label", "Non-sensitive receipt reference");
    const refInput = node("input");
    refInput.name = "receiptReference";
    refInput.maxLength = 120;
    refInput.placeholder = "INV-2026-001";
    refInput.required = true;
    refLabel.append(refInput);
    const payButton = node("button", "Record owner payment", "secondary");
    payButton.type = "submit";
    for (const control of [leadSelect, amountInput, currencyInput, paidAtInput, refInput, payButton]) {
      control.disabled = replayLocked;
      if (replayLocked) control.title = replayLockNote();
    }
    payForm.append(leadLabel, amountLabel, currencyLabel, paidAtLabel, refLabel, payButton);
    payForm.addEventListener("submit", (event) => {
      event.preventDefault();
      void recordPayment(leadSelect.value, Number(amountInput.value), currencyInput.value, paidAtInput.value, refInput.value, payButton);
    });
    paymentsBlock.append(payForm);
  } else {
    paymentsBlock.append(node("p", "Qualify a consented request before recording a payment.", "muted small"));
  }
  for (const payment of detail.payments ?? []) {
    paymentsBlock.append(node(
      "p",
      `${payment.amountMinor} ${payment.currency} minor units · paid ${formatTime(payment.paidAt)} · ref ${payment.receiptReference} · ${payment.source} (not payment-provider verified) · ${payment.variantId} / ${payment.revision.slice(0, 10)}…`,
      "muted small",
    ));
  }
  const totals = Object.entries(detail.commercial?.totalsByCurrency ?? {});
  if (totals.length) {
    paymentsBlock.append(node(
      "p",
      `Totals by currency: ${totals.map(([currency, value]) => `${currency} ${value.amountMinor} (${value.count})`).join(" · ")}`,
      "muted small",
    ));
  }
  body.append(paymentsBlock);
}

async function refreshOpportunity() {
  if (!state.current?.opportunity?.id) {
    state.opportunity = null;
    renderOpportunity();
    return;
  }
  try {
    state.opportunity = await api(`/api/opportunities/${state.current.opportunity.id}`);
  } catch (error) {
    state.opportunity = null;
    status(opportunityMessage, error.message, true);
  }
  renderOpportunity();
}

async function reloadCurrent() {
  if (!state.current) return;
  const strategy = await api(`/api/strategies/${state.current.id}`);
  state.current = strategy;
  if (strategy.opportunity?.id) {
    state.opportunity = await api(`/api/opportunities/${strategy.opportunity.id}`);
  } else {
    state.opportunity = null;
  }
  await loadExecutionProjection();
  renderStrategy();
}

async function recordEvidence(field, statement, sourceUrl, button) {
  if (!state.current?.opportunity?.id || state.busy) return;
  if (blockReplayWrite(opportunityMessage)) return;
  state.busy = true;
  button.disabled = true;
  status(opportunityMessage, "Saving founder evidence…");
  try {
    const payload = { field, statement };
    if (sourceUrl) payload.sourceUrl = sourceUrl;
    await api(`/api/opportunities/${state.current.opportunity.id}/annotations`, "POST", payload);
    state.busy = false;
    await reloadCurrent();
    status(opportunityMessage, "Founder evidence recorded. Qualification still requires an explicit owner decision.");
  } catch (error) {
    state.busy = false;
    status(opportunityMessage, error.message, true);
    renderOpportunity();
  }
}

async function qualifyOpportunity(statusValue, note, confirmed, button) {
  if (!state.current?.opportunity?.id || state.busy) return;
  if (blockReplayWrite(opportunityMessage)) return;
  state.busy = true;
  button.disabled = true;
  status(opportunityMessage, "Saving explicit owner qualification…");
  try {
    await api(`/api/opportunities/${state.current.opportunity.id}/qualification`, "POST", {
      status: statusValue,
      note,
      confirmed,
    });
    state.busy = false;
    await reloadCurrent();
    status(opportunityMessage, "Owner qualification saved.");
  } catch (error) {
    state.busy = false;
    status(opportunityMessage, error.message, true);
    renderOpportunity();
  }
}

async function qualifyLead(requestId, button) {
  if (!state.current?.opportunity?.id || state.busy) return;
  if (blockReplayWrite(opportunityMessage)) return;
  state.busy = true;
  button.disabled = true;
  status(opportunityMessage, "Confirming qualified lead…");
  try {
    await api(`/api/opportunities/${state.current.opportunity.id}/leads`, "POST", {
      requestId,
      confirmed: true,
    });
    state.busy = false;
    await reloadCurrent();
    status(opportunityMessage, "Qualified lead confirmed for this consented attributed request.");
  } catch (error) {
    state.busy = false;
    status(opportunityMessage, error.message, true);
    renderOpportunity();
  }
}

async function recordPayment(leadId, amountMinor, currency, paidAt, receiptReference, button) {
  if (!state.current?.opportunity?.id || state.busy) return;
  if (blockReplayWrite(opportunityMessage)) return;
  state.busy = true;
  button.disabled = true;
  status(opportunityMessage, "Recording owner payment…");
  try {
    await api(`/api/opportunities/${state.current.opportunity.id}/payments`, "POST", {
      leadId,
      amountMinor,
      currency,
      paidAt: new Date(paidAt).toISOString(),
      receiptReference,
    });
    state.busy = false;
    await reloadCurrent();
    status(opportunityMessage, "Owner-recorded payment saved. Not payment-provider verified.");
  } catch (error) {
    state.busy = false;
    status(opportunityMessage, error.message, true);
    renderOpportunity();
  }
}

async function reviewEvidence(sourceId, decision, reason, button) {
  if (!state.current || state.busy) return;
  if (!canEditReview()) {
    status(opportunityMessage, reviewLockNote() || "Review is locked.", true);
    return;
  }
  state.busy = true;
  button.disabled = true;
  status(opportunityMessage, `${decision === "exclude" ? "Excluding" : "Accepting"} retrieved source…`);
  try {
    await api(`/api/strategies/${state.current.id}/evidence/review`, "POST", {
      revision: state.current.revision,
      sourceId,
      decision,
      reason,
    });
    state.busy = false;
    await reloadCurrent();
    status(
      opportunityMessage,
      decision === "exclude"
        ? "Source excluded from current strategy and decision aid. Raw receipt and excerpt are preserved."
        : "Source accepted by owner. Raw receipt and excerpt are preserved.",
    );
  } catch (error) {
    state.busy = false;
    status(opportunityMessage, error.message, true);
    renderStrategy();
  }
}

async function recordCorrection(sourceId, statement, button) {
  if (!state.current || state.busy) return;
  if (!canEditReview()) {
    status(opportunityMessage, reviewLockNote() || "Review is locked.", true);
    return;
  }
  state.busy = true;
  button.disabled = true;
  status(opportunityMessage, "Recording founder-provided correction…");
  try {
    await api(`/api/strategies/${state.current.id}/evidence/corrections`, "POST", {
      revision: state.current.revision,
      sourceId,
      statement,
    });
    state.busy = false;
    await reloadCurrent();
    status(opportunityMessage, "Founder-provided correction recorded separately; the raw retrieved observation is unchanged.");
  } catch (error) {
    state.busy = false;
    status(opportunityMessage, error.message, true);
    renderStrategy();
  }
}

async function saveRating(factor, fields, button) {
  if (!state.current?.opportunity?.id || state.busy) return;
  if (!canEditReview()) {
    status(opportunityMessage, reviewLockNote() || "Review is locked.", true);
    return;
  }
  state.busy = true;
  button.disabled = true;
  status(opportunityMessage, "Saving owner decision-aid rating…");
  try {
    await api(`/api/opportunities/${state.current.opportunity.id}/assessment`, "POST", {
      revision: state.current.revision,
      factor,
      ...fields,
    });
    state.busy = false;
    await reloadCurrent();
    status(opportunityMessage, "Owner decision-aid rating saved. It is a review aid, not validated demand or qualification.");
  } catch (error) {
    state.busy = false;
    status(opportunityMessage, error.message, true);
    renderStrategy();
  }
}

async function saveWhyNow(payload, button) {
  if (!state.current?.opportunity?.id || state.busy) return;
  if (!canEditReview()) {
    status(opportunityMessage, reviewLockNote() || "Review is locked.", true);
    return;
  }
  state.busy = true;
  button.disabled = true;
  status(opportunityMessage, "Saving why-now…");
  try {
    await api(`/api/opportunities/${state.current.opportunity.id}/why-now`, "POST", {
      revision: state.current.revision,
      ...payload,
    });
    state.busy = false;
    await reloadCurrent();
    status(opportunityMessage, "Why-now saved. Retrieved receipt times and founder-recorded dates are labeled separately; inferred deadlines carry no verified date.");
  } catch (error) {
    state.busy = false;
    status(opportunityMessage, error.message, true);
    renderStrategy();
  }
}

async function selectConcept(conceptId, button) {
  if (state.busy) return;
  if (blockReplayWrite(actionMessage)) return;
  state.busy = true;
  button.disabled = true;
  status(actionMessage, "Saving concept selection…");
  try {
    const updated = await api(`/api/strategies/${state.current.id}/select`, "POST", {
      revision: state.current.revision,
      conceptId,
    });
    state.current = updated;
    state.busy = false;
    await loadExecutionProjection();
    renderStrategy();
    if (updated.opportunity) await refreshOpportunity();
    status(actionMessage, `Concept selection saved at ${new Date(updated.updatedAt).toLocaleString()}.`);
  } catch (error) {
    state.busy = false;
    status(actionMessage, error.message, true);
    renderStrategy();
  }
}

async function reviseAssumption(assumptionId, statement, button) {
  if (state.busy) return;
  if (blockReplayWrite(actionMessage)) return;
  state.busy = true;
  button.disabled = true;
  status(actionMessage, "Saving assumption revision…");
  try {
    const updated = await api(`/api/strategies/${state.current.id}/assumptions`, "POST", {
      revision: state.current.revision,
      assumptionId,
      statement,
    });
    state.current = updated;
    state.busy = false;
    await loadExecutionProjection();
    renderStrategy();
    if (updated.opportunity) await refreshOpportunity();
    status(actionMessage, `Assumption saved at ${new Date(updated.updatedAt).toLocaleString()}. Concepts and voice variations regenerated deterministically.`);
  } catch (error) {
    state.busy = false;
    status(actionMessage, error.message, true);
    renderStrategy();
  }
}

function schedulePoll() {
  clearTimeout(state.polling);
  if (!state.current || state.current.status !== "running") return;
  const id = state.current.id;
  state.polling = setTimeout(async () => {
    if (!state.current || state.current.id !== id) return;
    try {
      const updated = await api(`/api/strategies/${id}`);
      if (!state.current || state.current.id !== id) return;
      state.current = updated;
      if (!updated.stages?.some((stage) => stage.key === state.selectedStage)) {
        state.selectedStage = defaultStage(updated);
      }
      await loadExecutionProjection();
      renderStrategy();
      if (updated.status === "running") {
        schedulePoll();
      } else {
        if (updated.opportunity) await refreshOpportunity();
        await refreshRuns();
      }
    } catch (error) {
      status(strategyMessage, error.message, true);
    }
  }, 750);
}

async function openStrategy(id) {
  clearTimeout(state.polling);
  try {
    const strategy = await api(`/api/strategies/${id}`);
    state.current = strategy;
    state.selectedStage = defaultStage(strategy);
    if (state.executionStrategyId !== strategy.id) {
      state.executionStrategyId = strategy.id;
      state.executionOpenLanes.clear();
      state.executionClosedLanes.clear();
    }
    await loadExecutionProjection();
    renderStrategy();
    if (strategy.opportunity) await refreshOpportunity();
    if (strategy.status === "running") schedulePoll();
  } catch (error) {
    status(strategyMessage, error.message, true);
  }
}

strategyForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const button = byId("start-button");
  if (state.busy) return;
  state.busy = true;
  button.disabled = true;
  status(strategyMessage, "Starting strategy run…");
  void (async () => {
    try {
      const data = new FormData(strategyForm);
      const sources = String(data.get("sources") ?? "")
        .split(/\r?\n/u)
        .map((line) => line.trim())
        .filter(Boolean);
      const payload = {
        objective: data.get("objective"),
        note: data.get("note"),
        offer: data.get("offer"),
        cta: data.get("cta"),
        sources,
      };
      const productUrl = String(data.get("productUrl") ?? "").trim();
      if (productUrl) {
        payload.productUrl = productUrl;
        payload.productUrlConsent = data.get("productUrlConsent") === "on";
      }
      const created = await api("/api/strategies", "POST", payload);
      state.current = created;
      state.selectedStage = defaultStage(created);
      state.busy = false;
      button.disabled = false;
      renderStrategy();
      await refreshRuns();
      status(strategyMessage, `Strategy run started at ${formatTime(created.createdAt)}. Polling persisted events.`);
      if (created.status === "running") schedulePoll();
      const swarmSection = byId("swarm-section");
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      (swarmSection ?? byId("strategy")).scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
    } catch (error) {
      state.busy = false;
      button.disabled = false;
      status(strategyMessage, error.message, true);
    }
  })();
});

async function approveStrategy() {
  if (!state.current || state.busy) return;
  if (blockReplayWrite(actionMessage)) return;
  state.busy = true;
  approveButton.disabled = true;
  renderStrategy();
  status(actionMessage, "Approving strategy revision…");
  try {
    const updated = await api(`/api/strategies/${state.current.id}/approve`, "POST", {
      revision: state.current.revision,
    });
    state.current = updated;
    state.busy = false;
    await loadExecutionProjection();
    renderStrategy();
    if (updated.opportunity) await refreshOpportunity();
    await refreshRuns();
    status(
      actionMessage,
      `Strategy approved at ${formatTime(updated.approval.approvedAt)}. Linked campaign created with ${updated.approvalQueue?.variants?.length ?? 0} pending drafts. Approve drafts through the existing review queue.`,
    );
  } catch (error) {
    state.busy = false;
    status(actionMessage, error.message, true);
    renderStrategy();
  }
}

async function cancelStrategy() {
  if (!state.current || state.busy || !dispatchEnabled) return;
  if (blockReplayWrite(actionMessage)) return;
  state.busy = true;
  if (cancelButton) cancelButton.disabled = true;
  status(actionMessage, "Cancelling active run…");
  try {
    const updated = await api(`/api/strategies/${state.current.id}/cancel`, "POST", {});
    state.current = updated;
    state.busy = false;
    clearTimeout(state.polling);
    renderStrategy();
    await refreshRuns();
    status(actionMessage, "Run cancelled by owner. Stored events and any partial results are retained; no automatic retry.");
  } catch (error) {
    state.busy = false;
    status(actionMessage, error.message, true);
    renderStrategy();
  }
}

// ---------------------------------------------------------------------------
// Execution Swarm: owner-only, flag-gated additive surface.
// This block is intentionally DOM-only, uses the existing Swarm mode getter,
// and never replaces the existing Factory strategy controls.
// ---------------------------------------------------------------------------

const EXECUTION_LANES = Object.freeze([
  Object.freeze({ key: "research", title: "Research/strategy", family: "research" }),
  Object.freeze({ key: "creative", title: "Creative", family: "creative" }),
  Object.freeze({ key: "production", title: "Production", family: "production" }),
  Object.freeze({ key: "qa", title: "QA", family: "qa" }),
  Object.freeze({ key: "distribution", title: "Distribution", family: "distribution" }),
  Object.freeze({ key: "learning", title: "Learning", family: "learning" }),
]);

const EXECUTION_LANE_EVENT_TYPES = Object.freeze({
  research: new Set(["strategy.created", "strategy.completed", "strategy.challenged", "concept.selected", "assumption.revised", "strategy.approved"]),
  creative: new Set(["creative.options_ready", "creative.selected"]),
  production: new Set(["task.started", "task.completed", "task.failed", "artifact.ready", "artifact.revised"]),
  qa: new Set(["review.completed", "execution.ready", "execution.stale"]),
  distribution: new Set(["launch.handoff", "release.observed"]),
  learning: new Set(["metric.observed", "experiment.decided"]),
});

const EXECUTION_RELEVANT_EVENT_TYPES = new Set(Object.values(EXECUTION_LANE_EVENT_TYPES)
  .flatMap((set) => [...set]));

function executionEventPayload(event) {
  return event?.payload && typeof event.payload === "object" && !Array.isArray(event.payload)
    ? event.payload
    : {};
}

function executionEventField(event, key) {
  const payload = executionEventPayload(event);
  return event?.[key] ?? payload[key] ?? null;
}

function markExecutionWrite(element) {
  element.dataset.executionWrite = "";
  return element;
}

function executionApiPath(operation = "") {
  if (!state.current?.id) return null;
  const base = `/api/strategies/${encodeURIComponent(state.current.id)}/execution`;
  return operation ? `${base}/${operation}` : base;
}

function executionDownloadPath(artifactId) {
  if (!state.current?.id || !artifactId) return null;
  return `/api/strategies/${encodeURIComponent(state.current.id)}/execution/artifacts/${encodeURIComponent(artifactId)}/download`;
}

function executionAnchorRevision() {
  return state.execution?.anchorRevision ??
    state.current?.approval?.revision ??
    state.current?.revision ??
    null;
}

function executionCurrentRevision() {
  return state.current?.approval?.revision ?? state.current?.revision ?? null;
}

function executionCampaignLookupId(projection = state.execution) {
  const artifactCampaignId = (projection?.package?.artifacts ?? [])
    .map((artifact) => artifact?.campaignId ?? artifact?.content?.campaignId)
    .find((value) => typeof value === "string" && value) ?? null;
  return projection?.approval?.campaignId ??
    state.current?.approval?.campaignId ??
    state.current?.linkedCampaign?.id ??
    artifactCampaignId ??
    null;
}

function executionQueueUrl(current = state.current) {
  return current?.approval?.reviewUrl ?? "/#review";
}

function executionSelectedCreative(projection = state.execution) {
  const selected = projection?.creative?.selected ?? null;
  if (!selected) return null;
  const generation = (projection?.creative?.generations ?? []).find((entry) => entry.id === selected.generationId) ?? null;
  const option = generation?.options?.find((entry) => entry.id === selected.optionId) ?? null;
  if (!generation || !option || generation.revision !== selected.creativeRevision) return null;
  return selected;
}

function executionVariantResolution(artifact) {
  const content = artifact?.content ?? {};
  const campaignId = artifact?.campaignId ?? content.campaignId ?? null;
  const variantId = artifact?.variantId ?? content.variantId ?? null;
  const revision = artifact?.revision ?? content.revision ?? null;
  const snapshotStatus = artifact?.status ?? content.status ?? "pending";
  const base = { campaignId, variantId, revision, snapshotStatus };
  const campaign = state.executionCampaign;
  if (!campaign || !campaignId || campaign.id !== campaignId) {
    return { ...base, live: null, liveStatus: null, liveMatched: false, liveState: "unknown" };
  }
  const variant = (campaign.variants ?? []).find((entry) => entry.id === variantId) ?? null;
  if (!variant || !variantId) {
    return { ...base, live: null, liveStatus: null, liveMatched: false, liveState: "unknown" };
  }
  const liveStatus = variant.status ?? "pending";
  if (!revision || variant.revision !== revision) {
    return { ...base, live: variant, liveStatus, liveMatched: false, liveState: "stale" };
  }
  const liveState = liveStatus === "approved" ? "approved" : liveStatus === "rejected" ? "rejected" : "pending";
  return { ...base, live: variant, liveStatus, liveMatched: true, liveState };
}

function executionHasReviewedVersion(pkg) {
  if (!pkg) return false;
  const reviewed = (entry) => entry?.review?.decision === "pass" || entry?.review?.decision === "reject";
  if (reviewed(pkg)) return true;
  return (pkg.history ?? []).some((entry) => reviewed(entry));
}

function executionCanRecoverStalePackage(pkg, projection, current) {
  if (!pkg?.stale) return false;
  if (!current?.approval) return false;
  if (current.revision && current.approval.revision && current.revision !== current.approval.revision) return false;
  if (!executionHasReviewedVersion(pkg)) return false;
  return Boolean(executionSelectedCreative(projection));
}

function executionCode(value) {
  return node("code", value ?? "Unknown", "execution-code");
}

function executionMeta(label, value, className = "") {
  const item = node("div", undefined, `execution-meta-item ${className}`.trim());
  item.append(
    node("span", label, "execution-meta-label"),
    node("span", String(value ?? "Unknown"), "execution-meta-value"),
  );
  return item;
}

function executionMetaGrid(items) {
  const grid = node("div", undefined, "execution-meta-grid");
  for (const item of items ?? []) grid.append(item);
  return grid;
}

function executionSourceList(refs, label = "Source refs") {
  const wrapper = node("div", undefined, "execution-source-list");
  wrapper.append(node("span", label, "execution-meta-label"));
  if (!refs?.length) {
    wrapper.append(node("span", "None recorded", "execution-meta-value"));
    return wrapper;
  }
  const list = node("ul");
  for (const ref of refs) list.append(node("li", ref));
  wrapper.append(list);
  return wrapper;
}

function executionDownloadLink(artifact) {
  const path = executionDownloadPath(artifact?.id);
  const link = node("a", `Download exact ${artifact.kind} v${artifact.version}`, "text-link execution-download");
  link.href = path ?? "#";
  if (path) link.download = "";
  else link.classList.add("is-disabled");
  return link;
}

function executionTaskModelLabel(task) {
  if (task?.modelId) return `${task.modelId}${task.modelFamily ? ` (${task.modelFamily})` : ""}`;
  return "Unknown";
}

function visibleExecutionEvents() {
  const events = Array.isArray(state.current?.events)
    ? [...state.current.events].sort((left, right) => (left.sequence ?? 0) - (right.sequence ?? 0))
    : [];
  if (!isReplaying()) return events;
  const revealedSequence = swarm.getDerived?.()?.revealedSequence;
  const cursor = Number.isFinite(revealedSequence) ? revealedSequence : 0;
  return events.filter((event) => Number.isFinite(event.sequence) && event.sequence <= cursor);
}

function laneExecutionEvents(key, events) {
  const types = EXECUTION_LANE_EVENT_TYPES[key];
  if (!types) return [];
  return (events ?? []).filter((event) => types.has(event.type));
}

function executionRelevantEvents(events) {
  return (events ?? []).filter((event) => EXECUTION_RELEVANT_EVENT_TYPES.has(event.type));
}

function executionActionFor(current, projection, events) {
  if (!current) return { lane: null, text: "Open or start a strategy run to begin.", href: null };
  if (current.status === "running") {
    return { lane: "research", text: "Waiting for the persisted strategy run to finish. No execution action is simulated.", href: "#execution-swarm" };
  }
  if (current.status === "interrupted" || current.status === "cancelled") {
    return { lane: "research", text: "This run is not active. Start a new strategy before execution.", href: "#start" };
  }
  if (!current.usable) {
    return { lane: "research", text: "This strategy is not usable yet. Review the persisted stages and sources.", href: "#strategy" };
  }

  const challengeRecorded = (events ?? []).some((event) => event.type === "strategy.challenged");
  const approved = Boolean(current.approval);
  const selectedConcept = Boolean(current.selection?.conceptId);
  const creative = projection?.creative ?? null;
  const latestGeneration = creative?.generations?.at(-1) ?? null;
  const selectedCreative = creative?.selected ?? null;
  const selectedIsLatest = Boolean(
    selectedCreative &&
    latestGeneration &&
    selectedCreative.generationId === latestGeneration.id &&
    selectedCreative.creativeRevision === latestGeneration.revision,
  );
  const pkg = projection?.package ?? null;
  const handoff = projection?.handoff ?? null;

  if (!approved) {
    if (!challengeRecorded) {
      return { lane: "research", text: "Run the independent criteria challenge before selecting a concept.", href: "#execution-lane-research" };
    }
    if (!selectedConcept) {
      return { lane: "research", text: "Select one of the three concepts with the existing Swarm control.", href: "#swarm-section" };
    }
    return { lane: "research", text: "Approve the exact selected strategy revision with the existing Factory control.", href: "#strategy" };
  }
  if (!latestGeneration) {
    return { lane: "creative", text: "Generate three persisted template directions for the approved strategy.", href: "#execution-lane-creative" };
  }
  if (!selectedIsLatest) {
    return { lane: "creative", text: "Select one exact creative direction from the latest generation.", href: "#execution-lane-creative" };
  }
  if (!pkg) {
    return { lane: "production", text: "Produce the execution package from the selected creative.", href: "#execution-lane-production" };
  }
  if (pkg.stale) {
    if (executionCanRecoverStalePackage(pkg, projection, current)) {
      return { lane: "production", text: "Produce a new package version from the exact current creative inputs, then review it again.", href: "#execution-lane-production" };
    }
    return { lane: "qa", text: "Return the package to current inputs, then review it again.", href: "#execution-lane-qa" };
  }
  if (pkg.review?.decision === "reject") {
    return { lane: "qa", text: "Revise the affected artifact and record a new review decision.", href: "#execution-lane-production" };
  }
  if (!pkg.ready) {
    return { lane: "qa", text: "Review the current package: pass or reject it with a specific reason.", href: "#execution-lane-qa" };
  }
  if (handoff?.stale) {
    return { lane: "distribution", text: "The recorded handoff is stale. Return the package to current inputs and review it before another manual action.", href: "#execution-lane-distribution" };
  }
  if (!handoff) {
    const xArtifact = pkg.artifacts?.find((artifact) => artifact.kind === "social-x") ?? null;
    const xState = xArtifact ? executionVariantResolution(xArtifact) : null;
    if (!xState || !xState.liveMatched || xState.liveState !== "approved") {
      const text = !xState || xState.liveState === "unknown"
        ? "Confirm and approve the exact X draft revision in the existing review queue before handoff."
        : xState.liveState === "rejected"
          ? "The exact X draft revision was rejected. Approve the current revision in the existing review queue."
          : xState.liveState === "stale"
            ? "The campaign X draft changed after this package was produced. Approve the exact current draft in the existing review queue, then recover the package."
            : "Approve the exact X draft revision in the existing review queue before handoff.";
      return { lane: "distribution", text, href: executionQueueUrl(current) };
    }
    return { lane: "distribution", text: "Authorize the exact manual X composer handoff. Pilot will not send it.", href: "#execution-lane-distribution" };
  }
  return { lane: "distribution", text: "Manual handoff recorded. No post was sent; open the composer only when you choose to.", href: "#execution-lane-distribution" };
}

function laneHasExecutionState(key, { current, projection, events, replay }) {
  const laneEvents = laneExecutionEvents(key, events);
  if (key === "research") return Boolean(current);
  if (key === "creative") {
    return laneEvents.length > 0 || Boolean(!replay && (current?.approval || projection?.creative?.generations?.length || projection?.creative?.selected));
  }
  if (key === "production") {
    return laneEvents.length > 0 || Boolean(!replay && projection?.package);
  }
  if (key === "qa") {
    return laneEvents.length > 0 || Boolean(!replay && projection?.package);
  }
  if (key === "distribution") {
    return laneEvents.length > 0 || Boolean(!replay && (projection?.handoff || projection?.package?.ready));
  }
  if (key === "learning") {
    return laneEvents.length > 0 || Boolean(!replay && projection?.learning);
  }
  return false;
}

function renderExecutionEventList(events, { emptyText = "No recorded event for this lane yet." } = {}) {
  if (!events?.length) return node("p", emptyText, "muted small execution-event-empty");
  const list = node("ol", undefined, "execution-event-list");
  for (const event of events) {
    const item = node("li");
    const head = node("div", undefined, "execution-event-head");
    head.append(
      node("strong", event.type ?? "unknown"),
      node("span", Number.isFinite(event.sequence) ? `seq ${event.sequence}` : "seq unknown", "execution-event-seq"),
    );
    item.append(head);
    if (event.at) item.append(node("span", formatTime(event.at), "execution-event-time"));
    if (event.message) item.append(node("span", event.message, "execution-event-message"));
    if (String(event.type ?? "").startsWith("task.")) {
      const role = executionEventField(event, "role");
      const modelId = executionEventField(event, "modelId");
      const provider = executionEventField(event, "provider");
      const harness = executionEventField(event, "harness");
      item.append(node(
        "span",
        `Role: ${role ?? "Unknown"} · Model: ${modelId ?? "Unknown"}${provider ? ` · Provider: ${provider}` : ""}${harness ? ` · Harness: ${harness}` : ""}`,
        "execution-event-instrumentation",
      ));
    }
    list.append(item);
  }
  return list;
}

function renderChallengeConcept(concept) {
  const card = node("article", undefined, "execution-card execution-challenge-card");
  card.append(node("h4", concept.title ?? "Concept"));
  const grid = node("dl", undefined, "execution-definition-grid");
  const rows = [
    ["Buyer", concept.buyer],
    ["Pain", concept.pain],
    ["Offer", concept.offer],
    ["Timing boundary", concept.timing],
    ["Hypothesis", concept.hypothesis],
    ["Controlled variable", concept.controlledVariable],
    ["Call to action", concept.cta],
    ["Primary metric", concept.primaryMetric],
  ];
  for (const [label, value] of rows) {
    grid.append(node("dt", label), node("dd", value ?? "Unknown"));
  }
  card.append(grid, executionSourceList(concept.sourceRefs, "Explicit source refs"));
  return card;
}

function renderResearchLane({ current, projection, events, replay }) {
  const block = node("section", undefined, "execution-block");
  block.append(node("h3", "Independent criteria challenge", "execution-block-title"));
  block.append(node(
    "p",
    "A deterministic local check of observed source coverage, offer evidence and missing buyer proof. It is not a model call, demand proof, or a replacement for the existing selection and approval controls.",
    "muted small",
  ));

  const controls = node("div", undefined, "execution-actions");
  const challengeRecorded = laneExecutionEvents("research", events).some((event) => event.type === "strategy.challenged");
  if (!replay) {
    const button = node("button", "Run independent criteria challenge", "secondary");
    button.type = "button";
    markExecutionWrite(button);
    button.disabled = state.busy || current.status === "running" || current.status === "interrupted" || !current.usable;
    button.addEventListener("click", () => { void runExecutionChallenge(button); });
    controls.append(button);
  }
  const strategyLink = node("a", "Existing strategy controls →", "text-link");
  strategyLink.href = "#strategy";
  const swarmLink = node("a", "Existing Swarm choices →", "text-link");
  swarmLink.href = "#swarm-section";
  controls.append(strategyLink, swarmLink);
  block.append(controls, node(
    "p",
    replay
      ? "Replay is read-only: only recorded events at the visible cursor are shown. Current approval and challenge state stay hidden until Return to live."
      : `Challenge event recorded: ${challengeRecorded ? "yes" : "not yet"} · Strategy approved: ${current.approval ? "yes" : "not yet"}`,
    "muted small",
  ));

  const challenge = projection?.challenge;
  if (challenge) {
    const summary = node("section", undefined, "execution-card execution-challenge-summary");
    summary.append(node("h4", "Observed coverage and limits", "execution-card-title"));
    const coverage = challenge.sourceCoverage?.observed ?? {};
    summary.append(executionMetaGrid([
      executionMeta("Requested sources", coverage.total ?? 0),
      executionMeta("Fetched", coverage.fetched ?? 0),
      executionMeta("Skipped", coverage.skipped ?? 0),
      executionMeta("Blocked", coverage.blocked ?? 0),
      executionMeta("Coverage ratio", challenge.sourceCoverage?.coverageRatio === null || challenge.sourceCoverage?.coverageRatio === undefined
        ? "Not available"
        : `${Math.round(challenge.sourceCoverage.coverageRatio * 100)}%`),
      executionMeta("Missing buyer evidence", challenge.missingBuyerEvidence ? "Yes" : "No"),
      executionMeta("Offer evidence", challenge.offerEvidence?.status ?? "Unknown"),
    ]));
    summary.append(node("p", challenge.sourceCoverage?.limitation ?? "Coverage limitation unavailable.", "muted small"));
    summary.append(node("p", challenge.offerEvidence?.limitation ?? "Offer evidence limitation unavailable.", "muted small"));
    const limitations = node("ul", undefined, "execution-limit-list");
    for (const limitation of challenge.limitations ?? []) limitations.append(node("li", limitation));
    summary.append(node("h5", "Limitations"), limitations);
    block.append(summary);

    const concepts = node("section", undefined, "execution-challenge-concepts");
    concepts.append(node("h4", `Concept critique (${challenge.concepts?.length ?? 0})`, "execution-card-title"));
    for (const concept of challenge.concepts ?? []) concepts.append(renderChallengeConcept(concept));
    block.append(concepts);
  } else if (!replay) {
    block.append(node("p", "Execution projection is loading or unavailable.", "muted small"));
  }
  return block;
}

function safeExecutionHex(value, fallback) {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
}

function creativeLayoutClass(layout) {
  if (layout === "single-column-ledger") return "execution-preview-ledger";
  if (layout === "modular-evidence-grid") return "execution-preview-grid";
  if (layout === "split-panel-field-notes") return "execution-preview-split";
  return "execution-preview-default";
}

function renderCreativeOption(option, generation, selected) {
  const palette = {
    background: safeExecutionHex(option.palette?.background, "#fff8ed"),
    foreground: safeExecutionHex(option.palette?.foreground, "#171310"),
    accent: safeExecutionHex(option.palette?.accent, "#b34000"),
  };
  const card = node("article", undefined, "execution-card execution-option-card");
  const head = node("div", undefined, "execution-card-head");
  head.append(node("h4", option.name ?? "Creative direction"));
  if (selected) head.append(pill("Selected exact direction", "state-approved"));
  card.append(head);

  const preview = node("div", undefined, `execution-preview ${creativeLayoutClass(option.layout)}`);
  preview.style.backgroundColor = palette.background;
  preview.style.color = palette.foreground;
  preview.style.borderColor = palette.accent;
  preview.style.setProperty("--execution-preview-accent", palette.accent);
  preview.append(
    node("span", option.preview?.label ?? "Template preview", "execution-preview-kind"),
    node("strong", option.preview?.headline ?? "Founder campaign", "execution-preview-headline"),
    node("span", option.preview?.audienceLine ?? "Founders", "execution-preview-audience"),
    node("span", option.preview?.offerLine ?? "Offer pending", "execution-preview-offer"),
    node("span", option.preview?.cta ?? "Request access.", "execution-preview-cta"),
  );
  card.append(preview);

  const grid = executionMetaGrid([
    executionMeta("Layout", option.layout ?? "Unknown"),
    executionMeta("Typography", option.typography?.family ?? "Unknown"),
    executionMeta("Headline scale", option.typography?.scale?.headline ?? "Unknown"),
    executionMeta("Motif", option.motif ?? "Unknown"),
    executionMeta("Foreground/background contrast", `${option.contrast?.foregroundOnBackground?.ratio ?? "Unknown"}:1`),
    executionMeta("Accent/background contrast", `${option.contrast?.accentOnBackground?.ratio ?? "Unknown"}:1`),
  ]);
  card.append(grid);

  const paletteRow = node("div", undefined, "execution-palette-row");
  for (const [name, value] of Object.entries(palette)) {
    const chip = node("span", undefined, "execution-palette-chip");
    chip.style.setProperty("--execution-chip-color", value);
    chip.append(node("span", name), node("code", value));
    paletteRow.append(chip);
  }
  card.append(paletteRow, node("p", option.rationale ?? "No rationale recorded.", "muted small"));
  card.append(executionSourceList(option.sourceRefs, "Template source refs"));

  if (state.current?.approval && !isReplaying()) {
    const button = node("button", selected ? "Selected exact direction" : "Select this exact direction", selected ? "secondary" : "compact");
    button.type = "button";
    markExecutionWrite(button);
    button.disabled = state.busy || selected;
    button.addEventListener("click", () => { void selectExecutionCreative(option, generation, button); });
    card.append(button);
  }
  return card;
}

function renderCreativeRerollForm(generation) {
  const form = node("form", undefined, "execution-form execution-reroll-form");
  const feedbackLabel = node("label", "Creative feedback (required, bounded)");
  const feedback = node("textarea");
  feedback.rows = 3;
  feedback.maxLength = 500;
  feedback.required = true;
  feedback.placeholder = "Make the founder route warmer and more direct.";
  markExecutionWrite(feedback);
  feedbackLabel.append(feedback);

  const paletteSet = node("fieldset", undefined, "execution-palette-inputs");
  const legend = node("legend", "Optional custom palette — strict six-digit hex");
  paletteSet.append(legend, node(
    "p",
    "Leave all three blank for the deterministic default. If you provide any color, provide all three; the server also requires at least 4.5:1 foreground/background contrast.",
    "muted small",
  ));
  const colorInputs = [];
  for (const name of ["background", "foreground", "accent"]) {
    const label = node("label", name);
    const input = node("input");
    input.type = "text";
    input.pattern = "#[0-9a-fA-F]{6}";
    input.placeholder = "#fff8ed";
    input.spellcheck = false;
    input.autocapitalize = "none";
    markExecutionWrite(input);
    label.append(input);
    paletteSet.append(label);
    colorInputs.push(input);
  }

  const button = node("button", "Reroll three directions", "secondary");
  button.type = "submit";
  markExecutionWrite(button);
  button.disabled = state.busy || !state.current?.approval || isReplaying();
  form.append(feedbackLabel, paletteSet, button);

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const values = colorInputs.map((input) => input.value.trim());
    const anyColor = values.some(Boolean);
    if (anyColor && values.some((value) => !value)) {
      status(state.executionMessageEl, "Provide all three custom colors or leave all three blank.", true);
      return;
    }
    const colors = anyColor ? {
      background: values[0],
      foreground: values[1],
      accent: values[2],
    } : undefined;
    void rerollExecutionCreative(generation, feedback.value, colors, button);
  });
  return form;
}

function renderCreativeLane({ current, projection, events, replay }) {
  const block = node("section", undefined, "execution-block");
  block.append(node("h3", "Creative decision", "execution-block-title"));
  block.append(node(
    "p",
    "Exactly three persisted template previews from saved tokens. Logical roles are not separate live agents or inference jobs.",
    "muted small",
  ));

  if (replay) {
    block.append(node("p", "Creative options and save controls are hidden during replay. Only recorded creative events are shown.", "notice small"));
    return block;
  }
  if (!current.approval) {
    block.append(node("p", "Approve the exact strategy revision before generating creative directions.", "muted small"));
    return block;
  }

  const creative = projection?.creative;
  const latestGeneration = creative?.generations?.at(-1) ?? null;
  const actions = node("div", undefined, "execution-actions");
  if (!latestGeneration) {
    const button = node("button", "Generate three template directions", "secondary");
    button.type = "button";
    markExecutionWrite(button);
    button.disabled = state.busy;
    button.addEventListener("click", () => { void generateExecutionCreativeOptions(button); });
    actions.append(button);
    block.append(actions);
    return block;
  }

  const generationMeta = node("section", undefined, "execution-card execution-generation-card");
  const head = node("div", undefined, "execution-card-head");
  head.append(node("h4", "Latest generation"), pill("Persisted", "state-complete"));
  generationMeta.append(head);
  const idRow = node("div", undefined, "execution-code-row");
  idRow.append(node("span", "Generation ID", "execution-meta-label"), executionCode(latestGeneration.id));
  const revisionRow = node("div", undefined, "execution-code-row");
  revisionRow.append(node("span", "Creative revision", "execution-meta-label"), executionCode(latestGeneration.revision));
  const parentRow = node("div", undefined, "execution-code-row");
  parentRow.append(node("span", "Parent generation", "execution-meta-label"), executionCode(latestGeneration.parentGenerationId ?? "none"));
  generationMeta.append(
    idRow,
    revisionRow,
    parentRow,
    node("p", latestGeneration.feedback ? `Feedback: ${latestGeneration.feedback}` : "No feedback recorded for this generation.", "muted small"),
    node("p", `${Math.max(0, (creative.generations?.length ?? 1) - 1)} earlier generation(s) remain immutable.`, "muted small"),
  );
  block.append(generationMeta);

  const options = node("div", undefined, "execution-option-grid");
  for (const option of latestGeneration.options ?? []) {
    const selected = creative?.selected?.optionId === option.id &&
      creative?.selected?.generationId === latestGeneration.id &&
      creative?.selected?.creativeRevision === latestGeneration.revision;
    options.append(renderCreativeOption(option, latestGeneration, selected));
  }
  block.append(options);

  const selectedSummary = node("section", undefined, "execution-card execution-selected-card");
  if (creative?.selected) {
    selectedSummary.append(node("h4", "Currently selected direction", "execution-card-title"));
    selectedSummary.append(executionMetaGrid([
      executionMeta("Generation", creative.selected.generationId),
      executionMeta("Option", creative.selected.optionId),
      executionMeta("Creative revision", creative.selected.creativeRevision),
      executionMeta("Selected at", formatTime(creative.selected.selectedAt)),
      executionMeta("Layout", creative.selected.layout),
    ]));
  } else {
    selectedSummary.append(node("h4", "No direction selected", "execution-card-title"));
    selectedSummary.append(node("p", "Select one exact option before producing artifacts.", "muted small"));
  }
  block.append(selectedSummary, renderCreativeRerollForm(latestGeneration));
  return block;
}

function renderExecutionTasks(tasks) {
  const wrapper = node("section", undefined, "execution-tasks");
  wrapper.append(node("h4", "Actual task receipts", "execution-card-title"));
  if (!tasks?.length) {
    wrapper.append(node("p", "No task receipts recorded.", "muted small"));
    return wrapper;
  }
  const list = node("div", undefined, "execution-task-grid");
  for (const task of tasks) {
    const card = node("article", undefined, "execution-card execution-task-card");
    card.append(node("h5", task.role ?? "Unknown role"));
    card.append(executionMetaGrid([
      executionMeta("Task ID", task.taskId ?? "Unknown"),
      executionMeta("Started", formatTime(task.startedAt)),
      executionMeta("Completed", formatTime(task.completedAt)),
      executionMeta("Model", executionTaskModelLabel(task)),
      executionMeta("Provider", task.provider ?? "Unknown"),
      executionMeta("Harness", task.harness ?? "Unknown"),
      executionMeta("Usage", task.usage ?? "Not observed"),
      executionMeta("Spend", task.spend ?? "Not observed"),
    ]));
    card.append(node("p", "Local deterministic instrumentation · logical role, not a separate live agent.", "muted small"));
    list.append(card);
  }
  wrapper.append(list);
  return wrapper;
}

function renderArticleArtifact(artifact, pkg) {
  const wrapper = node("section", undefined, "execution-card execution-article-card");
  wrapper.append(node("h4", `Article v${artifact.version}`, "execution-card-title"));
  wrapper.append(node("pre", artifact.content ?? "", "execution-copy"));

  if (!isReplaying()) {
    const form = node("form", undefined, "execution-form");
    const label = node("label", "Edit article plaintext (invalidates review)");
    const textarea = node("textarea", undefined, "execution-article-input");
    textarea.value = artifact.content ?? "";
    textarea.rows = 10;
    textarea.maxLength = 20000;
    textarea.required = true;
    markExecutionWrite(textarea);
    label.append(textarea);
    const button = node("button", "Save revised article", "secondary");
    button.type = "submit";
    markExecutionWrite(button);
    button.disabled = state.busy || !pkg;
    form.append(label, button);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!form.reportValidity()) return;
      void saveExecutionArticle(pkg, textarea.value, button);
    });
    wrapper.append(form);
  }
  wrapper.append(executionDownloadLink(artifact));
  return wrapper;
}

const SVG_PREVIEW_ALLOWED_TAGS = new Set(["svg", "title", "desc", "g", "rect", "path", "text", "circle", "ellipse", "line", "polyline", "polygon"]);
const SVG_PREVIEW_ALLOWED_ATTRS = new Set(["xmlns", "viewBox", "width", "height", "role", "aria-labelledby", "id", "fill", "stroke", "stroke-width", "d", "x", "y", "font-family", "font-size", "font-weight", "text-anchor"]);

function sanitizeSvgNode(source) {
  if (source?.nodeType === Node.TEXT_NODE) {
    if (!String(source.data ?? "").trim()) return null;
    return document.createTextNode(String(source.data));
  }
  if (source?.nodeType !== Node.ELEMENT_NODE) return null;
  const tag = source.nodeName?.toLowerCase() ?? "";
  if (!SVG_PREVIEW_ALLOWED_TAGS.has(tag)) return null;
  const clean = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const attr of [...source.attributes]) {
    if (SVG_PREVIEW_ALLOWED_ATTRS.has(attr.name)) clean.setAttribute(attr.name, attr.value);
  }
  for (const child of [...source.childNodes]) {
    const cleanChild = sanitizeSvgNode(child);
    if (cleanChild) clean.append(cleanChild);
  }
  return clean;
}

function renderSafeSvgPreview(artifact) {
  const wrapper = node("div", undefined, "execution-graphic-inline");
  try {
    const parsed = new DOMParser().parseFromString(artifact.content ?? "", "image/svg+xml");
    const root = parsed.documentElement;
    if (!root || root.nodeName?.toLowerCase() !== "svg") throw new Error("not-svg");
    const cleanRoot = sanitizeSvgNode(root);
    if (!cleanRoot) throw new Error("empty");
    cleanRoot.classList.add("execution-graphic-svg");
    wrapper.append(cleanRoot);
  } catch {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 1200 630");
    svg.classList.add("execution-graphic-svg", "execution-graphic-fallback");
    const background = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    background.setAttribute("width", "1200");
    background.setAttribute("height", "630");
    background.setAttribute("fill", "#fff8ed");
    const border = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    border.setAttribute("x", "48");
    border.setAttribute("y", "48");
    border.setAttribute("width", "1104");
    border.setAttribute("height", "534");
    border.setAttribute("fill", "none");
    border.setAttribute("stroke", "#b34000");
    border.setAttribute("stroke-width", "8");
    const text = document.createElementNS("http://www.w3.org/2000/svg", "text");
    text.setAttribute("x", "96");
    text.setAttribute("y", "315");
    text.setAttribute("font-size", "42");
    text.setAttribute("fill", "#171310");
    text.textContent = "Safe template preview unavailable";
    svg.append(background, border, text);
    wrapper.append(svg);
  }
  return wrapper;
}

function renderGraphicArtifact(artifact) {
  const wrapper = node("section", undefined, "execution-card execution-graphic-card");
  wrapper.append(node("h4", `Safe graphic v${artifact.version}`, "execution-card-title"));
  wrapper.append(node("p", "Sanitized inline preview of the exact stored SVG artifact. Only the existing safe SVG allowlist is rendered; no external resources, scripts, or links are loaded.", "muted small"));
  wrapper.append(renderSafeSvgPreview(artifact), executionDownloadLink(artifact));
  return wrapper;
}

function renderLandingArtifact(artifact) {
  const content = artifact.content ?? {};
  const wrapper = node("section", undefined, "execution-card execution-landing-card");
  wrapper.append(node("h4", `Landing preview v${artifact.version}`, "execution-card-title"));
  wrapper.append(
    node("strong", content.headline ?? "Founder campaign", "execution-preview-headline"),
    node("p", content.audience ?? "Founders", "muted small"),
    node("p", content.promise ?? "No promise recorded.", "muted small"),
  );
  const sections = node("dl", undefined, "execution-definition-grid");
  for (const section of content.sections ?? []) {
    sections.append(node("dt", section.title ?? "Section"), node("dd", section.body ?? "No content recorded."));
  }
  wrapper.append(sections);

  const action = content.action ?? {};
  const actionLine = node("p", undefined, "execution-landing-action");
  actionLine.append(
    node("strong", action.label ?? "Request access."),
    node("span", `Existing path: ${action.endpoint ?? "/api/beta"} · Consent required: ${action.consentRequired === true ? "yes" : "no"}`, "muted small"),
  );
  const betaLink = node("a", "Open existing beta consent path →", "text-link");
  betaLink.href = "/beta";
  actionLine.append(betaLink);
  wrapper.append(actionLine, node("p", content.rights ?? "Rights metadata unavailable.", "muted small"), executionDownloadLink(artifact));
  return wrapper;
}

function renderPackageArtifactList(pkg) {
  const wrapper = node("section", undefined, "execution-artifact-list");
  wrapper.append(node("h4", "Exact artifact lineage", "execution-card-title"));
  const grid = node("div", undefined, "execution-artifact-grid");
  for (const artifact of pkg.artifacts ?? []) {
    const card = node("article", undefined, "execution-card execution-artifact-card");
    card.append(node("h5", `${artifact.kind} v${artifact.version}`));
    card.append(executionMetaGrid([
      executionMeta("Artifact ID", artifact.id),
      executionMeta("Media type", artifact.mediaType),
      executionMeta("Content hash", artifact.contentHash),
      executionMeta("Rights", artifact.rightsStatus),
      executionMeta("Version", artifact.version),
    ]));
    card.append(executionSourceList(artifact.sourceRefs, "Source refs"), executionDownloadLink(artifact));
    grid.append(card);
  }
  wrapper.append(grid);
  return wrapper;
}

function renderProductionLane({ current, projection, events, replay }) {
  const block = node("section", undefined, "execution-block");
  block.append(node("h3", "Production", "execution-block-title"));
  block.append(node("p", "Artifacts are produced only after an approved strategy and exact creative selection.", "muted small"));

  if (replay) {
    block.append(node("p", "Current package artifacts and save controls are hidden during replay. Only recorded production events are shown.", "notice small"));
    return block;
  }

  const pkg = projection?.package ?? null;
  if (!pkg) {
    const selected = projection?.creative?.selected ?? null;
    const actions = node("div", undefined, "execution-actions");
    if (current.approval && selected) {
      const button = node("button", "Produce execution package", "secondary");
      button.type = "button";
      markExecutionWrite(button);
      button.disabled = state.busy;
      button.addEventListener("click", () => { void produceExecutionPackage(selected, button); });
      actions.append(button);
    } else {
      actions.append(node("p", "Select an exact creative direction before production.", "muted small"));
    }
    block.append(actions);
    return block;
  }

  const summary = node("section", undefined, "execution-card execution-package-card");
  summary.append(node("h4", `Package v${pkg.version ?? 1}`, "execution-card-title"));
  const revisionRow = node("div", undefined, "execution-code-row");
  revisionRow.append(node("span", "Package revision", "execution-meta-label"), executionCode(pkg.revision));
  summary.append(
    revisionRow,
    executionMetaGrid([
      executionMeta("Created", formatTime(pkg.createdAt)),
      executionMeta("Updated", formatTime(pkg.updatedAt)),
      executionMeta("Artifacts", pkg.artifacts?.length ?? 0),
      executionMeta("Task receipts", pkg.tasks?.length ?? 0),
      executionMeta("State", pkg.state ?? "Unknown"),
    ]),
    executionSourceList(pkg.sourceRefs, "Package source refs"),
  );
  if (pkg.stale) summary.append(node("p", "This package is stale. Current inputs changed after it was produced.", "notice small"));
  block.append(summary);
  if (pkg.stale) {
    const selected = executionSelectedCreative(projection);
    if (executionCanRecoverStalePackage(pkg, projection, current)) {
      const recovery = node("section", undefined, "execution-card execution-package-recovery");
      recovery.append(node("p", "Recover this stale package with a new version produced from the exact current creative selection and linked campaign drafts. The new version still requires exact owner review before handoff.", "muted small"));
      const actions = node("div", undefined, "execution-actions");
      const button = node("button", "Produce execution package", "secondary");
      button.type = "button";
      markExecutionWrite(button);
      button.disabled = state.busy;
      button.addEventListener("click", () => { void produceExecutionPackage(selected, button); });
      actions.append(button);
      recovery.append(actions);
      block.append(recovery);
    } else {
      block.append(node("p", selected
        ? "Recovery production stays gated until a prior reviewed package version exists."
        : "Select an exact creative direction before production.", "muted small"));
    }
  }

  const article = pkg.artifacts?.find((artifact) => artifact.kind === "article") ?? null;
  const graphic = pkg.artifacts?.find((artifact) => artifact.kind === "graphic") ?? null;
  const landing = pkg.artifacts?.find((artifact) => artifact.kind === "landing") ?? null;
  const productionGrid = node("div", undefined, "execution-production-grid");
  if (article) productionGrid.append(renderArticleArtifact(article, pkg));
  if (graphic) productionGrid.append(renderGraphicArtifact(graphic));
  if (landing) productionGrid.append(renderLandingArtifact(landing));
  block.append(productionGrid, renderPackageArtifactList(pkg), renderExecutionTasks(pkg.tasks));
  return block;
}

function renderQaLane({ projection, events, replay }) {
  const block = node("section", undefined, "execution-block");
  block.append(node("h3", "QA", "execution-block-title"));
  block.append(node("p", "Independent owner review is separate from production. Pass requires all current required artifacts.", "muted small"));

  if (replay) {
    block.append(node("p", "Review controls are hidden during replay. Only recorded QA events are shown.", "notice small"));
    return block;
  }

  const pkg = projection?.package ?? null;
  if (!pkg) {
    block.append(node("p", "No package is available to review yet.", "muted small"));
    return block;
  }

  const summary = node("section", undefined, "execution-card execution-review-summary");
  summary.append(node("h4", "Current review state", "execution-card-title"));
  const revisionRow = node("div", undefined, "execution-code-row");
  revisionRow.append(node("span", "Package revision", "execution-meta-label"), executionCode(pkg.revision));
  summary.append(
    revisionRow,
    executionMetaGrid([
      executionMeta("State", pkg.state ?? "Unknown"),
      executionMeta("Ready", pkg.ready ? "Yes" : "No"),
      executionMeta("Stale", pkg.stale ? "Yes" : "No"),
      executionMeta("Review decision", pkg.review?.decision ?? "None"),
      executionMeta("Reviewed at", formatTime(pkg.review?.reviewedAt)),
      executionMeta("Reviewer", pkg.review?.reviewer ?? "None"),
    ]),
  );
  if (pkg.review?.reason) summary.append(node("p", `Reason: ${pkg.review.reason}`, "muted small"));
  if (pkg.staleReasons?.length) {
    const reasons = node("ul", undefined, "execution-limit-list");
    for (const reason of pkg.staleReasons) reasons.append(node("li", reason.message ?? reason.code ?? "Stale input"));
    summary.append(node("h5", "Stale reasons"), reasons);
  }
  block.append(summary);

  if (!pkg.stale) {
    const form = node("form", undefined, "execution-form execution-review-form");
    const decisionSet = node("fieldset", undefined, "execution-decision-set");
    decisionSet.append(node("legend", "Explicit decision"));
    for (const [value, label] of [["pass", "Pass current package"], ["reject", "Reject current package"]]) {
      const labelElement = node("label", undefined, "execution-decision-option");
      const input = node("input");
      input.type = "radio";
      input.name = "execution-review-decision";
      input.value = value;
      input.required = true;
      input.checked = value === "reject";
      markExecutionWrite(input);
      labelElement.append(input, node("span", label));
      decisionSet.append(labelElement);
    }
    const reasonLabel = node("label", "Specific reason (20–500 characters)");
    const reason = node("textarea");
    reason.rows = 3;
    reason.minLength = 20;
    reason.maxLength = 500;
    reason.required = true;
    markExecutionWrite(reason);
    reasonLabel.append(reason);
    const button = node("button", "Record review decision", "secondary");
    button.type = "submit";
    markExecutionWrite(button);
    button.disabled = state.busy;
    form.append(decisionSet, reasonLabel, button);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!form.reportValidity()) return;
      const selected = form.querySelector('input[name="execution-review-decision"]:checked');
      void reviewExecutionPackage(pkg, selected?.value, reason.value, button);
    });
    block.append(form);
  } else {
    block.append(node("p", "Return the package to current inputs before recording another review.", "notice small"));
  }
  return block;
}

function renderSocialArtifact(artifact) {
  const content = artifact.content ?? {};
  const resolution = executionVariantResolution(artifact);
  const card = node("article", undefined, "execution-card execution-social-card");
  const head = node("div", undefined, "execution-card-head");
  const channel = artifact.kind === "social-x" ? "X" : "LinkedIn";
  head.append(node("h4", `${channel} draft v${artifact.version}`));
  head.append(pill(`Snapshot: ${resolution.snapshotStatus}`, resolution.snapshotStatus));
  head.append(resolution.liveMatched
    ? pill(`Live campaign: ${resolution.liveStatus}`, resolution.liveStatus)
    : pill(`Live campaign: ${resolution.liveState}`, resolution.liveState === "stale" ? "state-partial" : "state-pending"));
  card.append(head);
  card.append(
    node("p", content.hook ?? "No hook recorded."),
    node("pre", content.body ?? "No body recorded.", "execution-copy"),
    node("p", `CTA: ${content.cta ?? "None recorded"}`, "muted small"),
  );
  card.append(executionMetaGrid([
    executionMeta("Variant ID", artifact.variantId ?? content.variantId ?? "Unknown"),
    executionMeta("Draft revision", artifact.revision ?? content.revision ?? "Unknown"),
    executionMeta("Campaign", artifact.campaignId ?? content.campaignId ?? "Unknown"),
    executionMeta("Snapshot status", resolution.snapshotStatus),
    executionMeta("Live campaign status", resolution.liveMatched ? resolution.liveStatus : resolution.liveState === "stale" ? "Stale revision" : "Unknown"),
    executionMeta("Destination", content.destination ?? "Unknown"),
  ]));
  if (!resolution.liveMatched) {
    card.append(node(
      "p",
      resolution.liveState === "stale"
        ? "The linked campaign draft revision changed after this package snapshot was produced."
        : "The current campaign approval for this exact draft could not be confirmed; only the package snapshot status is shown.",
      "notice small",
    ));
  } else if (resolution.liveState === "rejected") {
    card.append(node("p", "The live campaign draft is rejected. Approve the exact current revision through the existing review queue.", "notice small"));
  }
  card.append(executionDownloadLink(artifact));
  return card;
}

function renderHandoffSection(pkg, projection, current) {
  const block = node("section", undefined, "execution-handoff");
  block.append(node("h4", "Exact manual X handoff", "execution-card-title"));
  block.append(node("p", "Pilot never auto-opens, sends, schedules, or publishes. The external composer appears only after an owner authorizes the exact package and approved X revision.", "muted small"));

  const xArtifact = pkg?.artifacts?.find((artifact) => artifact.kind === "social-x") ?? null;
  const xState = xArtifact ? executionVariantResolution(xArtifact) : null;
  const handoff = projection?.handoff ?? null;
  if (handoff) {
    const card = node("section", undefined, "execution-card");
    card.append(executionMetaGrid([
      executionMeta("Handoff ID", handoff.handoffId),
      executionMeta("Delivery", handoff.delivery ?? "manual-composer"),
      executionMeta("Sent", handoff.sent === false ? "No" : "Unknown"),
      executionMeta("Status", handoff.status ?? "Unknown"),
      executionMeta("Authorized at", formatTime(handoff.authorizedAt)),
      executionMeta("Publication receipt", handoff.receipt ? "Owner-reported" : "None"),
    ]));
    const handoffStale = Boolean(
      handoff.stale ||
      pkg?.stale ||
      (handoff.packageRevision && pkg?.revision && handoff.packageRevision !== pkg.revision),
    );
    if (handoffStale) {
      card.append(node("p", "This handoff is stale history because the package or its inputs changed after authorization. Composer and attributed beta links are hidden until the current package is produced and reviewed again.", "notice small"));
      if (!xState || !xState.liveMatched || xState.liveState !== "approved") {
        const queueLink = node("a", "Open existing review queue →", "text-link");
        queueLink.href = executionQueueUrl(current);
        card.append(queueLink);
      }
    } else {
      const composerLink = node("a", "Open X composer manually →", "text-link execution-external-link");
      composerLink.href = handoff.composerUrl ?? "#";
      composerLink.target = "_blank";
      composerLink.rel = "noopener noreferrer";
      const betaLink = node("a", "Open attributed beta link →", "text-link execution-external-link");
      betaLink.href = handoff.betaUrl ?? "/beta";
      betaLink.target = handoff.betaUrl?.startsWith("http") ? "_blank" : "_self";
      betaLink.rel = handoff.betaUrl?.startsWith("http") ? "noopener noreferrer" : "";
      card.append(composerLink, betaLink);
    }
    block.append(card);
    return block;
  }

  if (!pkg?.ready) {
    block.append(node("p", "Pass the current package review before handoff.", "muted small"));
    return block;
  }
  if (!xArtifact || !xState) {
    const queueLink = node("a", "Open existing review queue →", "text-link");
    queueLink.href = executionQueueUrl(current);
    block.append(node("p", "The reviewed package has no exact X draft artifact. Open the existing review queue to verify the X draft.", "notice small"), queueLink);
    return block;
  }

  const liveLabel = xState.liveMatched
    ? `Live campaign status: ${xState.liveState} (exact campaign, variant and revision matched)`
    : xState.liveState === "stale"
      ? "Live campaign status: stale (the campaign draft revision changed since the package snapshot)"
      : "Live campaign status: unknown (the exact campaign draft could not be confirmed)";
  block.append(node("p", `${liveLabel}. Package snapshot status: ${xState.snapshotStatus}.`, "muted small"));

  if (!xState.liveMatched || xState.liveState !== "approved") {
    const queueLink = node("a", "Open existing review queue →", "text-link");
    queueLink.href = executionQueueUrl(current);
    const message = xState.liveState === "stale"
      ? "The linked campaign X draft revision changed after this package was produced. Approve the exact current draft in the existing review queue, then recover and review the package."
      : xState.liveState === "rejected"
        ? "The exact X draft revision was rejected. Approve the current revision through the existing review queue first."
        : xState.liveState === "pending"
          ? "Approve the exact X draft revision through the existing review queue first."
          : "The live campaign approval for this exact X draft could not be confirmed. Open the existing review queue to verify the exact draft.";
    block.append(node("p", message, "notice small"), queueLink);
    return block;
  }

  const form = node("form", undefined, "execution-form execution-handoff-form");
  const authorization = node("label", undefined, "check execution-check");
  const checkbox = node("input");
  checkbox.type = "checkbox";
  checkbox.required = true;
  markExecutionWrite(checkbox);
  authorization.append(checkbox, node("span", "I authorize this exact package and approved X revision for a manual composer handoff. I understand Pilot will not send it."));
  const button = node("button", "Authorize manual X handoff", "secondary");
  button.type = "submit";
  markExecutionWrite(button);
  button.disabled = state.busy;
  form.append(authorization, button);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    void handoffExecutionPackage(pkg, xArtifact, button);
  });
  block.append(form);
  return block;
}

function renderReleaseSection(projection, current) {
  const block = node("section", undefined, "execution-release");
  block.append(node("h4", "Owner-confirmed release metadata", "execution-card-title"));
  const release = projection?.release ?? null;
  if (release) {
    const card = node("section", undefined, "execution-card");
    card.append(executionMetaGrid([
      executionMeta("Commit", release.commit),
      executionMeta("Released at", formatTime(release.releasedAt)),
      executionMeta("Confirmed by", release.confirmedBy ?? "owner"),
      executionMeta("Confirmed at", formatTime(release.confirmedAt)),
      executionMeta("Read-only", release.readOnly === true ? "Yes" : "No"),
      executionMeta("Repository accessed", release.repoAccess === false ? "No" : "Unknown"),
    ]));
    card.append(node("p", "Read-only owner-confirmed context. It is not a marketing outcome and does not prove causality.", "muted small"));
    block.append(card);
    return block;
  }

  const form = node("form", undefined, "execution-form execution-release-form");
  const commitLabel = node("label", "Git commit (7–64 hex characters)");
  const commit = node("input");
  commit.type = "text";
  commit.pattern = "[a-fA-F0-9]{7,64}";
  commit.required = true;
  commit.spellcheck = false;
  markExecutionWrite(commit);
  commitLabel.append(commit);
  const releasedLabel = node("label", "Release timestamp");
  const releasedAt = node("input");
  releasedAt.type = "datetime-local";
  releasedAt.required = true;
  markExecutionWrite(releasedAt);
  releasedLabel.append(releasedAt);
  const confirm = node("label", undefined, "check execution-check");
  const checkbox = node("input");
  checkbox.type = "checkbox";
  checkbox.required = true;
  markExecutionWrite(checkbox);
  confirm.append(checkbox, node("span", "I confirm this commit and timestamp as the owner. Pilot will not access the repository."));
  const button = node("button", "Record owner-confirmed release", "secondary");
  button.type = "submit";
  markExecutionWrite(button);
  button.disabled = state.busy || !current.approval;
  form.append(commitLabel, releasedLabel, confirm, button);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const releasedAtValue = new Date(releasedAt.value);
    if (!Number.isFinite(releasedAtValue.getTime())) {
      status(state.executionMessageEl, "Enter a valid release timestamp.", true);
      return;
    }
    void recordExecutionRelease({
      commit: commit.value.trim(),
      releasedAt: releasedAtValue.toISOString(),
      confirm: true,
    }, button);
  });
  block.append(form);
  return block;
}

function renderDistributionLane({ current, projection, events, replay }) {
  const block = node("section", undefined, "execution-block");
  block.append(node("h3", "Distribution", "execution-block-title"));
  block.append(node("p", "Existing queue drafts and exact manual handoff only. No connector, spend, or automated publication is added.", "muted small"));

  if (replay) {
    block.append(node("p", "Draft copies, handoff controls, and release input are hidden during replay. Only recorded distribution events are shown.", "notice small"));
    return block;
  }

  const pkg = projection?.package ?? null;
  if (pkg) {
    const social = node("section", undefined, "execution-social-list");
    social.append(node("h4", "Actual social draft copy", "execution-card-title"));
    const socialGrid = node("div", undefined, "execution-social-grid");
    for (const kind of ["social-x", "social-linkedin"]) {
      const artifact = pkg.artifacts?.find((entry) => entry.kind === kind);
      if (artifact) socialGrid.append(renderSocialArtifact(artifact));
    }
    social.append(socialGrid);
    const queueLink = node("a", "Open existing review queue →", "text-link");
    queueLink.href = current.approval?.reviewUrl ?? "/#review";
    social.append(queueLink);
    block.append(social, renderHandoffSection(pkg, projection, current));
  } else {
    block.append(node("p", "No package is available for distribution yet.", "muted small"));
  }
  block.append(renderReleaseSection(projection, current));
  return block;
}

function renderLearningLane({ projection, events, replay }) {
  const block = node("section", undefined, "execution-block");
  block.append(node("h3", "Learning", "execution-block-title"));
  const learning = replay ? null : projection?.learning ?? null;
  if (!learning) {
    block.append(node("p", replay ? "Learning projection is hidden during replay. No learning event is shown unless it has reached the visible cursor." : "No learning projection is available yet.", "muted small"));
    return block;
  }
  const card = node("section", undefined, "execution-card execution-learning-card");
  card.append(executionMetaGrid([
    executionMeta("Source", learning.source ?? "existing-campaign-summary"),
    executionMeta("Measured outcomes", learning.outcomes ? "Recorded" : "Missing"),
    executionMeta("Next test", learning.nextTest ?? "Unknown"),
  ]));
  card.append(node("p", learning.note ?? "No learning note recorded.", "muted small"));
  if (learning.outcomes === null || learning.outcomes === undefined) {
    card.append(node("p", "No measured outcome is recorded yet. Missing is not zero.", "notice small"));
  } else {
    const list = node("ul", undefined, "execution-limit-list");
    for (const outcome of learning.outcomes) {
      list.append(node("li", `${outcome.channel?.toUpperCase() ?? "channel"} ${outcome.label ?? ""} · revision ${outcome.revision ?? "unknown"} · observation ${outcome.observation ? "recorded" : "missing"} · opt-ins ${outcome.optIns ?? "unknown"}`));
    }
    card.append(list);
  }
  const link = node("a", "Open existing learning panel →", "text-link");
  link.href = "/#learn";
  card.append(link);
  block.append(card);
  return block;
}

function renderExecutionLane(lane, context) {
  const events = laneExecutionEvents(lane.key, context.events);
  const details = node("details", undefined, `execution-lane execution-family-${lane.family}`);
  details.dataset.family = lane.family;
  details.id = `execution-lane-${lane.key}`;
  const summary = node("summary", undefined, "execution-lane-summary");
  const chip = node("span", lane.title, "execution-family-chip");
  const count = node("span", events.length ? `${events.length} recorded` : "No event yet", "execution-lane-count");
  summary.append(chip, count);
  details.append(summary);

  const body = node("div", undefined, "execution-lane-body");
  body.append(renderExecutionEventList(events));
  if (lane.key === "research") body.append(renderResearchLane(context));
  if (lane.key === "creative") body.append(renderCreativeLane(context));
  if (lane.key === "production") body.append(renderProductionLane(context));
  if (lane.key === "qa") body.append(renderQaLane(context));
  if (lane.key === "distribution") body.append(renderDistributionLane(context));
  if (lane.key === "learning") body.append(renderLearningLane(context));
  details.append(body);

  if (state.executionOpenLanes.has(lane.key)) details.open = true;
  else if (state.executionClosedLanes.has(lane.key)) details.open = false;
  else details.open = !context.replay && context.action.lane === lane.key;
  details.addEventListener("toggle", () => {
    if (details.open) {
      state.executionOpenLanes.add(lane.key);
      state.executionClosedLanes.delete(lane.key);
    } else {
      state.executionClosedLanes.add(lane.key);
      state.executionOpenLanes.delete(lane.key);
    }
  });
  return details;
}

function lockExecutionWrites() {
  if (!state.executionPanel) return;
  const locked = isReplaying() || state.executionBusy || state.busy;
  if (!locked) return;
  for (const element of state.executionPanel.querySelectorAll("[data-execution-write]")) {
    element.disabled = true;
  }
}

function createExecutionPanel() {
  const existing = byId("execution-swarm");
  if (existing) {
    state.executionPanel = existing;
    state.executionLanesEl = byId("execution-lanes");
    state.executionMessageEl = byId("execution-message");
    return;
  }
  const panel = node("section", undefined, "panel execution-panel");
  panel.id = "execution-swarm";
  panel.setAttribute("aria-labelledby", "execution-swarm-title");

  const head = node("div", undefined, "section-head execution-head");
  const headingWrap = node("div", undefined, "execution-heading");
  headingWrap.append(node("p", "Self-launch · P0", "eyebrow execution-eyebrow"));
  const heading = node("h2", "Execution Swarm", "execution-title");
  heading.id = "execution-swarm-title";
  headingWrap.append(heading);
  const statusPill = node("span", "Loading", "pill execution-status");
  statusPill.id = "execution-status";
  head.append(headingWrap, statusPill);

  const intro = node(
    "p",
    "A compact, event-backed execution lane view beside the existing Swarm. It uses the same persisted event ledger and owner APIs; replay is read-only and never shows later artifacts as history.",
    "muted small execution-intro",
  );
  const currentAction = node("p", undefined, "execution-current-action");
  currentAction.id = "execution-current-action";
  currentAction.setAttribute("role", "status");
  currentAction.setAttribute("aria-live", "polite");
  const replayNotice = node("p", undefined, "notice small execution-replay-notice");
  replayNotice.id = "execution-replay-notice";
  replayNotice.hidden = true;
  const lanes = node("div", undefined, "execution-lanes");
  lanes.id = "execution-lanes";
  const message = node("p", undefined, "form-status");
  message.id = "execution-message";
  message.setAttribute("role", "status");

  panel.append(head, intro, currentAction, replayNotice, lanes, message);
  const swarmSection = byId("swarm-section");
  if (swarmSection?.parentNode) swarmSection.insertAdjacentElement("afterend", panel);
  else byId("strategy")?.before(panel);

  state.executionPanel = panel;
  state.executionLanesEl = lanes;
  state.executionMessageEl = message;
}

async function initExecutionSurface() {
  if (!dispatchEnabled) {
    state.executionSurface = { enabled: false };
    return;
  }
  let enabled = document.documentElement.dataset.execution === "on";
  if (!enabled) {
    try {
      const health = await api("/health");
      enabled = health?.executionEnabled === true;
    } catch {
      enabled = false;
    }
  }
  state.executionSurface = { enabled };
  if (!enabled) return;
  createExecutionPanel();
}

async function loadExecutionProjection() {
  if (!state.executionSurface.enabled || !state.current?.id) {
    state.execution = null;
    state.executionCampaignRequest = (state.executionCampaignRequest ?? 0) + 1;
    state.executionCampaign = null;
    return null;
  }
  const id = state.current.id;
  try {
    const projection = await api(executionApiPath());
    if (!state.current || state.current.id !== id) return null;
    state.execution = projection;
    await loadExecutionCampaign(id, projection);
    return projection;
  } catch {
    if (state.current?.id === id) {
      state.execution = null;
      state.executionCampaignRequest = (state.executionCampaignRequest ?? 0) + 1;
      state.executionCampaign = null;
    }
    return null;
  }
}

async function loadExecutionCampaign(strategyId, projection) {
  const request = (state.executionCampaignRequest = (state.executionCampaignRequest ?? 0) + 1);
  const campaignId = executionCampaignLookupId(projection);
  if (!campaignId) {
    state.executionCampaign = null;
    return;
  }
  try {
    const campaign = await api(`/api/campaigns/${encodeURIComponent(campaignId)}`);
    if (!state.current || state.current.id !== strategyId || request !== state.executionCampaignRequest) return;
    state.executionCampaign = campaign?.id === campaignId ? campaign : null;
  } catch {
    if (state.current?.id === strategyId && request === state.executionCampaignRequest) state.executionCampaign = null;
  }
}

async function refreshExecutionState({ reloadStrategy = true } = {}) {
  if (!state.executionSurface.enabled || !state.current?.id) return;
  const id = state.current.id;
  if (reloadStrategy) {
    const strategy = await api(`/api/strategies/${id}`);
    if (!state.current || state.current.id !== id) return;
    state.current = strategy;
  }
  await loadExecutionProjection();
  renderStrategy();
}

async function executionWrite(button, pendingMessage, action) {
  if (!state.current || state.busy) return;
  if (blockReplayWrite(state.executionMessageEl)) return;
  state.busy = true;
  state.executionBusy = true;
  if (button) button.disabled = true;
  status(state.executionMessageEl, pendingMessage);
  lockExecutionWrites();
  try {
    const successMessage = await action();
    state.busy = false;
    state.executionBusy = false;
    await refreshExecutionState();
    status(
      state.executionMessageEl,
      state.execution ? (successMessage ?? "Execution state saved.") : `${successMessage ?? "Execution state saved."} The execution projection could not be refreshed.`,
    );
  } catch (error) {
    state.busy = false;
    state.executionBusy = false;
    status(state.executionMessageEl, error.message, true);
    renderExecution();
  }
}

async function runExecutionChallenge(button) {
  await executionWrite(button, "Recording the independent criteria challenge…", async () => {
    const revision = executionCurrentRevision();
    await api(executionApiPath("challenge"), "POST", { revision });
    return "Independent criteria challenge recorded. The existing strategy revision and history are unchanged.";
  });
}

async function generateExecutionCreativeOptions(button) {
  await executionWrite(button, "Generating three persisted template directions…", async () => {
    await api(executionApiPath("creative-options"), "POST", { revision: executionAnchorRevision() }, 201);
    return "Three persisted template directions are ready.";
  });
}

async function rerollExecutionCreative(generation, feedback, colors, button) {
  await executionWrite(button, "Rerolling three template directions…", async () => {
    const payload = {
      revision: executionAnchorRevision(),
      feedback,
      ...(colors ? { colors } : {}),
    };
    await api(executionApiPath("creative-options/reroll"), "POST", payload, 201);
    return `Three new directions replaced generation ${generation.id} as active; the prior generation remains immutable.`;
  });
}

async function selectExecutionCreative(option, generation, button) {
  await executionWrite(button, `Selecting ${option.name ?? "creative direction"}…`, async () => {
    await api(executionApiPath("creative-select"), "POST", {
      revision: executionAnchorRevision(),
      generationId: generation.id,
      optionId: option.id,
      creativeRevision: generation.revision,
    });
    return `Exact creative direction selected for generation ${generation.id}.`;
  });
}

async function produceExecutionPackage(selected, button) {
  await executionWrite(button, "Producing the execution package…", async () => {
    await api(executionApiPath("produce"), "POST", {
      revision: executionAnchorRevision(),
      creativeRevision: selected.creativeRevision,
    }, 201);
    return "Execution package produced from the exact selected creative and existing campaign drafts.";
  });
}

async function saveExecutionArticle(pkg, content, button) {
  await executionWrite(button, "Saving the revised article…", async () => {
    await api(executionApiPath("article"), "POST", {
      revision: executionAnchorRevision(),
      packageRevision: pkg.revision,
      content,
    });
    return "Article revision saved. The package returned to owner review.";
  });
}

async function reviewExecutionPackage(pkg, decision, reason, button) {
  await executionWrite(button, `Recording owner review (${decision})…`, async () => {
    await api(executionApiPath("review"), "POST", {
      revision: executionAnchorRevision(),
      packageRevision: pkg.revision,
      decision,
      reason,
    });
    return decision === "pass"
      ? "Package passed owner review and is ready for explicit manual handoff, not publication."
      : "Package rejected by owner. Revise the affected artifact before another review.";
  });
}

async function handoffExecutionPackage(pkg, xArtifact, button) {
  await executionWrite(button, "Authorizing the exact manual X handoff…", async () => {
    await api(executionApiPath("handoff"), "POST", {
      revision: executionAnchorRevision(),
      packageRevision: pkg.revision,
      xVariantId: xArtifact.variantId ?? xArtifact.content?.variantId,
      xRevision: xArtifact.revision ?? xArtifact.content?.revision,
      authorize: true,
      destination: "x-composer",
    });
    return "Manual X handoff authorized. No post was sent or scheduled; open the composer only when you choose to.";
  });
}

async function recordExecutionRelease(input, button) {
  await executionWrite(button, "Recording owner-confirmed release metadata…", async () => {
    await api(executionApiPath("release"), "POST", {
      revision: executionAnchorRevision(),
      ...input,
    }, 201);
    return "Owner-confirmed release metadata recorded as read-only context. No repository was accessed.";
  });
}

function renderExecution() {
  if (!state.executionSurface.enabled || !state.executionPanel) return;
  const current = state.current;
  const replay = isReplaying();
  const events = visibleExecutionEvents();
  const projection = replay ? null : state.execution;
  const action = replay
    ? { lane: null, text: "Replay is read-only. Return to live to select, generate, review, or authorize handoff.", href: null }
    : executionActionFor(current, projection, events);
  const statusPill = byId("execution-status");
  const currentAction = byId("execution-current-action");
  const replayNotice = byId("execution-replay-notice");
  const lanes = state.executionLanesEl;
  if (!statusPill || !currentAction || !replayNotice || !lanes) return;

  currentAction.replaceChildren(node("strong", "Current action: "), node("span", action.text));
  if (action.href) {
    const link = node("a", "Go →", "text-link execution-action-link");
    link.href = action.href;
    currentAction.append(link);
  }

  replayNotice.hidden = !replay;
  replayNotice.textContent = replay
    ? "Replay is read-only: only execution events at or before the visible Swarm cursor are shown. Current artifacts and save controls are hidden until Return to live."
    : "";

  if (!current) {
    statusPill.textContent = "No run selected";
    statusPill.className = "pill execution-status state-empty";
    lanes.replaceChildren(node("p", "Open or start a strategy run to use Execution Swarm.", "muted"));
    lockExecutionWrites();
    return;
  }

  statusPill.textContent = replay
    ? "Replay · read-only"
    : state.executionBusy || state.busy
      ? "Saving…"
      : projection?.package?.state
        ? `Package: ${projection.package.state}`
        : current.approval
          ? "Approved · execution"
          : "Live";
  statusPill.className = `pill execution-status ${replay ? "state-partial" : projection?.package?.state ? `state-${projection.package.state}` : current.approval ? "state-approved" : "state-complete"}`;

  lanes.replaceChildren();
  const context = { current, projection, events, replay, action };
  for (const lane of EXECUTION_LANES) {
    if (laneHasExecutionState(lane.key, context)) lanes.append(renderExecutionLane(lane, context));
  }
  if (replay) {
    const relevant = executionRelevantEvents(events);
    const replayDetails = node("details", undefined, "execution-lane execution-replay-event-lane");
    replayDetails.open = true;
    replayDetails.append(node("summary", "Replay event aggregate at visible cursor", "execution-lane-summary"), renderExecutionEventList(relevant, {
      emptyText: "No execution event has reached the visible replay cursor yet.",
    }));
    lanes.append(replayDetails);
  }
  lockExecutionWrites();
}


approveButton.addEventListener("click", () => {
  void approveStrategy();
});

cancelButton?.addEventListener("click", () => {
  void cancelStrategy();
});

async function init() {
  try {
    await initExecutionSurface();
    const workspace = await api("/api/workspace");
    state.profile = workspace.profile;
    renderProfile();
    state.strategies = await api("/api/strategies");
    renderRunList();
    const preferred = state.strategies.find((strategy) => strategy.status === "running") ?? state.strategies[0];
    if (preferred) await openStrategy(preferred.id);
  } catch (error) {
    status(strategyMessage, error.message, true);
  }
}

void init();
