// Pilot Dispatch v4.2 — unified private campaign view.
// One run, one URL, three primary modes (Command / Focus / Review) plus the
// agent-collaboration Swarm view.
// All data comes from existing owner-only APIs; nothing here auto-runs work,
// publishes, sends, spends or invents agent/model activity.
// Pure reducer/contract helpers are exported for Node tests. DOM code only
// initializes when a browser document is present.

export const CAMPAIGN_MODES = Object.freeze(["command", "focus", "review"]);
export const SWARM_MODE = "swarm";
export const CAMPAIGN_VIEWS = Object.freeze([...CAMPAIGN_MODES, SWARM_MODE]);

export const SVG_ALLOWED_TAGS = new Set([
  "svg", "title", "desc", "g", "rect", "circle", "ellipse", "line", "polyline",
  "polygon", "path", "text", "tspan", "defs", "linearGradient", "radialGradient",
  "stop", "clipPath",
]);

export const SVG_ALLOWED_ATTRS = new Set([
  "xmlns", "viewBox", "width", "height", "role", "aria-labelledby", "aria-label",
  "id", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "d",
  "points", "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin",
  "stroke-dasharray", "stroke-opacity", "fill-opacity", "opacity", "font-family",
  "font-family", "font-size", "font-weight", "font-style", "text-anchor",
  "dominant-baseline", "letter-spacing", "transform", "dx", "dy", "offset",
  "stop-color", "stop-opacity", "preserveAspectRatio",
]);

const SAFE_SVG_COLOR = /^(#[0-9a-f]{3,8}|rgba?\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*(?:,\s*[\d.]+\s*)?\)|none|transparent|currentColor|[a-zA-Z]{3,20})$/;
const SAFE_SVG_NUMBER = /^-?\d+(?:\.\d+)?(?:px|%|em|rem|pt)?$/;
const SAFE_SVG_PATH = /^[MmLlHhVvCcSsQqTtAaZz0-9.,\-\s]+$/;
const SAFE_SVG_VIEWBOX = /^-?\d+(?:\.\d+)?(?:\s+|\s*,\s*)-?\d+(?:\.\d+)?(?:\s+|\s*,\s*)-?\d+(?:\.\d+)?(?:\s+|\s*,\s*)-?\d+(?:\.\d+)?$/;
const SAFE_SVG_TRANSFORM = /^[a-zA-Z0-9(),.\-\s]+$/;
const SAFE_SVG_FONT = /^[A-Za-z0-9\s,\-'" ]+$/;
const SAFE_SVG_ID = /^[A-Za-z0-9_\- ]+$/;

export function isSafeSvgAttrValue(name, value) {
  if (typeof name !== "string" || !SVG_ALLOWED_ATTRS.has(name)) return false;
  if (typeof value !== "string") return false;
  if (/^on/i.test(name)) return false;
  const v = value.trim();
  if (!v || v.length > 2000) return false;
  if (/[<>]/.test(v)) return false;
  if (/javascript:|data:|url\s*\(/i.test(v)) return false;
  if (name === "fill" || name === "stroke" || name === "stop-color") return SAFE_SVG_COLOR.test(v);
  if (["x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "width", "height", "stroke-width", "font-size", "opacity", "fill-opacity", "stroke-opacity", "stop-opacity", "offset", "letter-spacing", "dx", "dy"].includes(name)) {
    return SAFE_SVG_NUMBER.test(v);
  }
  if (name === "d" || name === "points") return SAFE_SVG_PATH.test(v);
  if (name === "viewBox") return SAFE_SVG_VIEWBOX.test(v);
  if (name === "transform") return SAFE_SVG_TRANSFORM.test(v);
  if (name === "font-family") return SAFE_SVG_FONT.test(v);
  if (name === "id" || name === "aria-labelledby") return SAFE_SVG_ID.test(v);
  if (name === "xmlns") return v === "http://www.w3.org/2000/svg";
  if (name === "role") return /^[a-z]+$/i.test(v);
  return /^[A-Za-z0-9_\-.,:;()'\s]+$/.test(v);
}

export function encodeReplayCursor(runId, seq) {
  const json = JSON.stringify({ v: 1, runId, seq });
  if (typeof Buffer !== "undefined") return Buffer.from(json, "utf8").toString("base64url");
  const bytes = new TextEncoder().encode(json);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function normalizeEvent(event, index = 0) {
  const payload = event?.payload && typeof event.payload === "object" ? event.payload : (event ?? {});
  const seq = Number.isInteger(event?.seq)
    ? event.seq
    : Number.isInteger(event?.sequence)
      ? event.sequence
      : index + 1;
  return {
    seq,
    eventId: event?.eventId ?? null,
    timestamp: event?.timestamp ?? event?.at ?? payload.at ?? null,
    type: event?.type ?? payload.type ?? "unknown",
    contractType: event?.contractType ?? payload.type ?? "unknown",
    payload,
  };
}

export function deriveReplayProjection(events, visibleSeq, runId = "") {
  const all = (Array.isArray(events) ? events : [])
    .map((event, index) => normalizeEvent(event, index))
    .sort((a, b) => a.seq - b.seq);
  const latestSeq = all.reduce((max, event) => Math.max(max, event.seq), 0);
  const cursor = Number.isFinite(visibleSeq)
    ? Math.max(0, Math.min(Math.trunc(visibleSeq), latestSeq))
    : latestSeq;
  const visible = all.filter((event) => event.seq <= cursor);

  const projection = {
    runId,
    events: visible,
    latestSeq,
    visibleSeq: cursor,
    strategyStatus: null,
    stages: {},
    sources: [],
    evidence: [],
    challenge: null,
    selectedConceptId: null,
    strategyRevision: null,
    strategyApproved: null,
    creative: { generations: [], selected: null },
    voice: null,
    boardStages: {},
    boardProduced: null,
    boardApproval: null,
    allPassed: false,
    executionReady: false,
    tasks: [],
    artifacts: [],
    reviews: [],
    handoffs: [],
    releases: [],
    payments: [],
    ready: false,
    stale: false,
    packageRevision: null,
    lastEvent: visible.at(-1) ?? null,
  };

  const sourceByUrl = new Map();
  const taskById = new Map();
  const artifactById = new Map();

  for (const event of visible) {
    const p = event.payload ?? {};
    const at = event.timestamp;
    switch (event.type) {
      case "strategy.created":
        projection.strategyStatus = "running";
        break;
      case "stage.started":
        if (p.stage) projection.stages[p.stage] = { state: "running", message: p.message ?? "", at };
        break;
      case "stage.completed":
        if (p.stage) projection.stages[p.stage] = { state: "complete", message: p.message ?? "", at };
        break;
      case "stage.partial":
        if (p.stage) projection.stages[p.stage] = { state: "partial", message: p.message ?? "", at };
        break;
      case "stage.blocked":
        if (p.stage) projection.stages[p.stage] = { state: "blocked", message: p.message ?? "", at };
        break;
      case "stage.interrupted":
        if (p.stage) projection.stages[p.stage] = { state: "interrupted", message: p.message ?? "", at };
        break;
      case "stage.cancelled":
        if (p.stage) projection.stages[p.stage] = { state: "cancelled", message: p.message ?? "", at };
        break;
      case "source.requested":
      case "source.fetched":
      case "source.blocked":
      case "source.skipped": {
        const url = p.url ?? "";
        if (!url) break;
        const status = event.type === "source.fetched" ? "fetched"
          : event.type === "source.blocked" ? "blocked"
            : event.type === "source.skipped" ? "skipped" : "requested";
        const entry = sourceByUrl.get(url) ?? { url, host: p.host ?? "", status, at, message: p.message ?? "" };
        entry.status = status;
        entry.at = at;
        entry.message = p.message ?? "";
        entry.host = p.host ?? entry.host;
        if (status === "fetched") {
          entry.title = p.title ?? entry.title ?? "";
          entry.excerpt = p.excerpt ?? entry.excerpt ?? "";
          entry.retrievedAt = p.retrievedAt ?? at;
        } else {
          entry.reason = p.reason ?? p.message ?? "";
        }
        sourceByUrl.set(url, entry);
        break;
      }
      case "evidence.added":
        projection.evidence.push({
          evidenceId: p.evidenceId ?? null,
          summary: p.summary ?? "",
          sourceUrls: p.sourceUrls ?? [],
          classification: p.classification ?? null,
          evidenceClass: p.evidenceClass ?? null,
          provenance: p.provenance ?? null,
          at,
        });
        break;
      case "strategy.completed":
        projection.strategyStatus = p.status ?? "complete";
        projection.strategyRevision = p.revision ?? projection.strategyRevision;
        break;
      case "strategy.blocked":
        projection.strategyStatus = "blocked";
        break;
      case "strategy.interrupted":
        projection.strategyStatus = "interrupted";
        break;
      case "strategy.cancelled":
        projection.strategyStatus = "cancelled";
        break;
      case "strategy.challenged":
        projection.challenge = {
          revision: p.revision ?? null,
          independent: p.independent ?? null,
          sourceCoverage: p.sourceCoverage ?? null,
          offerEvidenceStatus: p.offerEvidenceStatus ?? null,
          missingBuyerEvidence: p.missingBuyerEvidence ?? null,
          at,
        };
        break;
      case "concept.selected":
        projection.selectedConceptId = p.conceptId ?? projection.selectedConceptId;
        break;
      case "strategy.approved":
        projection.strategyApproved = {
          revision: p.revision ?? null,
          campaignId: p.campaignId ?? null,
          at,
        };
        break;
      case "creative.options_ready":
        projection.creative.generations.push({
          generationId: p.generationId ?? null,
          creativeRevision: p.creativeRevision ?? null,
          optionIds: p.optionIds ?? [],
          parentGenerationId: p.parentGenerationId ?? null,
          at,
        });
        break;
      case "creative.selected":
        projection.creative.selected = {
          generationId: p.generationId ?? null,
          optionId: p.optionId ?? null,
          creativeRevision: p.creativeRevision ?? null,
          at,
        };
        break;
      case "task.started": {
        const taskId = p.taskId ?? `task-${event.seq}`;
        const task = {
          taskId,
          role: p.role ?? null,
          kind: p.kind ?? null,
          status: "running",
          startedAt: p.startedAt ?? at,
          completedAt: null,
          modelId: p.modelId ?? null,
          modelFamily: p.modelFamily ?? null,
          harness: p.harness ?? null,
          provider: p.provider ?? null,
          inputRefs: p.inputRefs ?? [],
          outputRefs: [],
          errorSanitized: null,
        };
        taskById.set(taskId, task);
        break;
      }
      case "task.completed": {
        const taskId = p.taskId ?? null;
        const task = taskId ? taskById.get(taskId) : null;
        if (task) {
          task.status = "completed";
          task.completedAt = p.completedAt ?? at;
          task.outputRefs = p.outputRefs ?? [];
        }
        break;
      }
      case "task.failed": {
        const taskId = p.taskId ?? null;
        const task = taskId ? taskById.get(taskId) : null;
        if (task) {
          task.status = "failed";
          task.completedAt = at;
          task.errorSanitized = p.errorSanitized ?? null;
        }
        break;
      }
      case "artifact.ready": {
        const artifactId = p.artifactId ?? null;
        if (!artifactId) break;
        const artifact = {
          artifactId,
          kind: p.kind ?? null,
          version: p.version ?? null,
          contentHash: p.contentHash ?? null,
          mediaType: p.mediaType ?? null,
          rightsStatus: p.rightsStatus ?? null,
          sourceRefs: p.sourceRefs ?? [],
          lineage: p.lineage ?? null,
          at,
          event: "ready",
        };
        artifactById.set(artifactId, artifact);
        break;
      }
      case "artifact.revised": {
        const artifactId = p.artifactId ?? null;
        if (!artifactId) break;
        const artifact = artifactById.get(artifactId) ?? { artifactId };
        Object.assign(artifact, {
          artifactId,
          kind: p.kind ?? artifact.kind ?? null,
          version: p.version ?? artifact.version ?? null,
          contentHash: p.contentHash ?? artifact.contentHash ?? null,
          parentArtifactId: p.parentArtifactId ?? null,
          at,
          event: "revised",
        });
        artifactById.set(artifactId, artifact);
        break;
      }
      case "review.completed":
        projection.reviews.push({
          artifactId: p.artifactId ?? null,
          packageRevision: p.packageRevision ?? null,
          decision: p.decision ?? null,
          reason: p.reason ?? null,
          reasonHash: p.reasonHash ?? null,
          at,
        });
        break;
      case "execution.ready":
        projection.executionReady = true;
        break;
      case "campaign.ready":
        projection.ready = true;
        projection.allPassed = true;
        projection.stale = false;
        projection.packageRevision = p.packageRevision ?? projection.packageRevision;
        break;
      case "execution.stale":
        projection.ready = false;
        projection.allPassed = false;
        projection.boardApproval = null;
        projection.stale = true;
        projection.packageRevision = p.packageRevision ?? projection.packageRevision;
        break;
      case "campaign.stage_started":
        if (p.stage) projection.boardStages[p.stage] = { state: "running", at, message: p.message ?? "", packageRevision: p.packageRevision ?? null };
        break;
      case "campaign.stage_completed":
        if (p.stage) projection.boardStages[p.stage] = { state: "complete", at, message: p.message ?? "", packageRevision: p.packageRevision ?? null };
        break;
      case "campaign.voice_recorded":
        projection.voice = {
          revision: p.voiceRevision ?? null,
          version: p.version ?? null,
          limitedContext: p.limitedContext ?? null,
          exampleProvided: p.exampleProvided ?? null,
          at,
        };
        break;
      case "campaign.produced":
        projection.packageRevision = p.packageRevision ?? projection.packageRevision;
        projection.boardProduced = {
          packageRevision: p.packageRevision ?? null,
          version: p.version ?? null,
          strategyRevision: p.strategyRevision ?? null,
          creativeRevision: p.creativeRevision ?? null,
          voiceRevision: p.voiceRevision ?? null,
          artifactRefs: p.artifactRefs ?? [],
          at,
        };
        break;
      case "campaign.artifact_reviewed":
        projection.reviews.push({
          artifactId: p.artifactId ?? null,
          packageRevision: p.packageRevision ?? null,
          decision: p.decision ?? null,
          reason: null,
          reasonHash: p.reasonHash ?? null,
          kind: p.kind ?? null,
          contentHash: p.contentHash ?? null,
          at,
        });
        if (p.decision === "pass" && p.allPassed === true) projection.allPassed = true;
        if (p.decision === "reject") projection.allPassed = false;
        break;
      case "campaign.approved":
        projection.packageRevision = p.packageRevision ?? projection.packageRevision;
        projection.allPassed = true;
        projection.ready = true;
        projection.boardApproval = {
          id: p.approvalId ?? null,
          revision: p.approvalRevision ?? null,
          packageRevision: p.packageRevision ?? null,
          strategyRevision: p.strategyRevision ?? null,
          creativeRevision: p.creativeRevision ?? null,
          voiceRevision: p.voiceRevision ?? null,
          confirmedBy: p.confirmedBy ?? "owner",
          publicationAuthorized: p.publicationAuthorized ?? false,
          artifacts: p.artifactRefs ?? [],
          approvedAt: at,
        };
        break;
      case "launch.handoff":
        projection.handoffs.push({
          packageRevision: p.packageRevision ?? null,
          xVariantId: p.xVariantId ?? null,
          xRevision: p.xRevision ?? null,
          delivery: p.delivery ?? null,
          sent: p.sent ?? false,
          at,
        });
        break;
      case "release.observed":
        projection.releases.push({ commit: p.commit ?? null, releasedAt: p.releasedAt ?? null, at });
        break;
      case "payment.recorded":
        projection.payments.push({ amountMinor: p.amountMinor ?? null, currency: p.currency ?? null, at });
        break;
      default:
        break;
    }
  }

  projection.sources = [...sourceByUrl.values()];
  projection.tasks = [...taskById.values()];
  projection.artifacts = [...artifactById.values()];
  return projection;
}

function stageStateFor(stages, keys) {
  const states = (stages ?? []).filter((stage) => keys.includes(stage.key));
  if (states.some((stage) => stage.state === "running")) return "running";
  if (states.some((stage) => ["blocked", "interrupted", "cancelled"].includes(stage.state))) return "blocked";
  if (states.some((stage) => stage.state === "partial")) return "partial";
  if (states.length && states.every((stage) => stage.state === "complete")) return "complete";
  return states.length ? states[0].state : "pending";
}

const RESEARCH_STAGES = ["product-intelligence", "customer-pain", "source-support", "competitive-positioning"];
const STRATEGY_STAGES = ["offer-conversion", "campaign-concepts"];
const APPROVAL_STAGES = ["approval-queue", "measurement-plan"];

function taskRoleFamily(role) {
  const value = String(role ?? "").toLowerCase();
  if (["product_intelligence", "market_researcher", "research_lead", "opportunity_scout"].includes(value)) return "research_lead";
  if (["cmo", "offer_strategist", "sales_strategist"].includes(value)) return "cmo";
  if (["creative_director"].includes(value)) return "creative_director";
  if (["editor", "reviewer"].includes(value)) return "quality_lead";
  if (["copywriter", "long_form_writer", "visual_designer", "image_producer", "video_producer", "web_producer", "ops_lead", "distribution_specialist"].includes(value)) return "ops_lead";
  return null;
}

function stageRoleFamily(stageKey) {
  if (RESEARCH_STAGES.includes(stageKey)) return "research_lead";
  if (STRATEGY_STAGES.includes(stageKey)) return "cmo";
  if (stageKey === "founder-voice") return "creative_director";
  if (APPROVAL_STAGES.includes(stageKey)) return "ops_lead";
  return null;
}

export function deriveRoleRail({ strategy, execution, board, replayProjection, replay = false }) {
  const stages = replay
    ? Object.entries(replayProjection?.stages ?? {}).map(([key, value]) => ({ key, ...value }))
    : (strategy?.stages ?? []);
  const tasks = replay
    ? (replayProjection?.tasks ?? [])
    : [...(execution?.package?.tasks ?? []), ...(board?.package?.tasks ?? []), ...(board?.tasks ?? [])];
  const strategyStatus = replay ? replayProjection?.strategyStatus : strategy?.status;
  const sources = replay ? (replayProjection?.sources ?? []) : (strategy?.sources?.items ?? []);
  const blockedRun = ["blocked", "interrupted", "cancelled"].includes(strategyStatus);
  const hasApproval = replay ? Boolean(replayProjection?.strategyApproved) : Boolean(strategy?.approval);
  const hasConcepts = replay
    ? Boolean(replayProjection?.selectedConceptId) || (replayProjection?.challenge != null)
    : (strategy?.artifacts?.concepts?.length ?? 0) > 0;
  const hasCreative = replay ? Boolean(replayProjection?.creative?.selected) : Boolean(execution?.creative?.selected);
  const hasGenerations = replay
    ? (replayProjection?.creative?.generations?.length ?? 0) > 0
    : (execution?.creative?.generations?.length ?? 0) > 0;
  const assets = replay ? (replayProjection?.artifacts ?? []) : (board?.assets ?? execution?.package?.artifacts ?? []);
  const reviews = replay ? (replayProjection?.reviews ?? []) : assets.map((asset) => asset.review).filter(Boolean);
  const hasPackage = assets.length > 0;
  const passedCount = assets.filter((asset) => {
    const decision = typeof asset.review === "string" ? asset.review : (asset.review?.decision ?? asset.review?.status);
    return ["pass", "passed", "approved"].includes(String(decision ?? "").toLowerCase());
  }).length;
  const rejectedCount = assets.filter((asset) => {
    const decision = typeof asset.review === "string" ? asset.review : (asset.review?.decision ?? asset.review?.status);
    return ["reject", "rejected"].includes(String(decision ?? "").toLowerCase());
  }).length;

  const activeRoles = new Set();
  for (const stage of stages) {
    if (stage.state !== "running") continue;
    const role = stageRoleFamily(stage.key);
    if (role) activeRoles.add(role);
  }
  for (const task of tasks) {
    if (task.status !== "running") continue;
    const role = taskRoleFamily(task.role);
    if (role) activeRoles.add(role);
  }
  const boardStages = replay
    ? Object.entries(replayProjection?.boardStages ?? {}).map(([key, value]) => ({ key, ...value }))
    : (board?.stages ?? []);
  for (const stage of boardStages) {
    if (stage.state !== "running") continue;
    if (stage.key === "voice") activeRoles.add("creative_director");
    if (stage.key === "production") activeRoles.add("ops_lead");
    if (stage.key === "editorial") activeRoles.add("quality_lead");
    if (stage.key === "approval") activeRoles.add("ops_lead");
  }
  if (strategyStatus === "running" && stages.length === 0) activeRoles.add("research_lead");

  const fetched = sources.filter((item) => item.status === "fetched").length;
  const blocked = sources.filter((item) => item.status === "blocked").length;

  const roles = [
    {
      id: "cmo",
      name: "CMO",
      family: "Strategy",
      familyClass: "role-strategy",
      initial: "C",
      stage: "strategy",
      status: activeRoles.has("cmo") ? "active"
        : blockedRun ? "blocked"
          : (hasApproval || hasConcepts) ? "available" : "waiting",
      detail: hasApproval ? "Strategy approved" : hasConcepts ? "Founder choice pending" : "Waiting for research",
    },
    {
      id: "research_lead",
      name: "Research lead",
      family: "Evidence",
      familyClass: "role-research",
      initial: "R",
      stage: "research",
      status: activeRoles.has("research_lead") ? "active"
        : blockedRun ? "blocked"
          : (sources.length > 0 || ["complete", "partial"].includes(strategyStatus)) ? "available" : "waiting",
      detail: sources.length ? `${fetched} of ${sources.length} sources retrieved${blocked ? ` · ${blocked} blocked` : ""}` : "Evidence quality",
    },
    {
      id: "creative_director",
      name: "Creative director",
      family: "Creative",
      familyClass: "role-creative",
      initial: "C",
      stage: "voice",
      status: activeRoles.has("creative_director") ? "active"
        : blockedRun ? "blocked"
          : (hasCreative || hasGenerations) ? "available" : "waiting",
      detail: hasCreative ? "Style selected" : hasGenerations ? "Three directions ready" : "Voice + style kit",
    },
    {
      id: "ops_lead",
      name: "Operations",
      family: "Delivery",
      familyClass: "role-delivery",
      initial: "O",
      stage: "production",
      status: activeRoles.has("ops_lead") ? "active"
        : blockedRun ? "blocked"
          : hasPackage ? "available" : "waiting",
      detail: hasPackage ? `${assets.length} asset component${assets.length === 1 ? "" : "s"} recorded` : "Task graph + package",
    },
    {
      id: "quality_lead",
      name: "Quality lead",
      family: "Review",
      familyClass: "role-qa",
      initial: "Q",
      stage: "qa",
      status: activeRoles.has("quality_lead") ? "active"
        : (rejectedCount > 0 || (replay ? replayProjection?.stale : execution?.package?.stale)) ? "blocked"
          : (hasPackage && passedCount >= assets.length && assets.length > 0) ? "available"
            : "waiting",
      detail: hasPackage ? `${passedCount} passed${rejectedCount ? ` · ${rejectedCount} rejected` : ""}` : "Independent review",
    },
  ];
  return roles;
}

function reviewDecisionOf(review) {
  const raw = typeof review === "string" ? review : (review?.decision ?? review?.status ?? null);
  if (!raw) return null;
  const value = String(raw).toLowerCase();
  if (["pass", "passed", "approve", "approved"].includes(value)) return "pass";
  if (["reject", "rejected"].includes(value)) return "reject";
  return value;
}

const REQUIRED_KINDS = Object.freeze(["social-x", "social-linkedin", "social-ig", "graphic", "carousel", "article"]);

function assetReviewDecision(asset) {
  const rawStatus = String(asset?.reviewStatus ?? "").toLowerCase();
  if (rawStatus === "passed") return "pass";
  if (rawStatus === "rejected") return "reject";
  if (rawStatus === "stale" || asset?.stale === true) return "stale";
  return reviewDecisionOf(asset?.review);
}

export function deriveRoomStates({ strategy, execution, board, replayProjection, replay = false }) {
  const rp = replay ? (replayProjection ?? deriveReplayProjection([], 0, "")) : null;
  const status = replay ? rp.strategyStatus : strategy?.status;
  const stages = replay
    ? Object.entries(rp.stages).map(([key, value]) => ({ key, ...value }))
    : (strategy?.stages ?? []);
  const sources = replay
    ? { items: rp.sources, total: rp.sources.length, fetched: rp.sources.filter((s) => s.status === "fetched").length, blocked: rp.sources.filter((s) => s.status === "blocked").length }
    : (strategy?.sources ?? { items: [], total: 0, fetched: 0, blocked: 0 });
  const concepts = replay
    ? (rp.selectedConceptId ? [{ id: rp.selectedConceptId }] : [])
    : (strategy?.artifacts?.concepts ?? []);
  const approval = replay ? rp.strategyApproved : (strategy?.approval ?? null);
  const challenge = replay ? rp.challenge : (execution?.challenge ?? null);
  const creative = replay ? rp.creative : (execution?.creative ?? { generations: [], selected: null });
  const assets = replay ? rp.artifacts : (board?.assets ?? execution?.package?.artifacts ?? []);
  const reviews = replay
    ? rp.reviews
    : assets.map((asset) => asset.review).filter(Boolean);
  const blockedRun = ["blocked", "interrupted", "cancelled"].includes(status);
  const stale = replay ? rp.stale : Boolean(execution?.package?.stale);
  const boardReady = replay
    ? Boolean(rp.approvalReady || rp.allPassed || rp.ready)
    : (board
      ? Boolean(board.approvalReady === true || board.allPassed === true || board.ready === true)
      : execution?.package?.ready === true);
  const boardApproval = replay ? (rp.boardApproval ?? null) : (board?.approval ?? null);
  const hasAllKinds = REQUIRED_KINDS.every((kind) => assets.some((asset) => asset.kind === kind));
  const passed = assets.filter((asset) => assetReviewDecision(asset) === "pass").length;
  const rejected = assets.filter((asset) => assetReviewDecision(asset) === "reject" || assetReviewDecision(asset) === "stale").length;
  const pending = Math.max(0, assets.length - passed - rejected);
  const researchState = stageStateFor(stages, RESEARCH_STAGES);
  const strategyState = stageStateFor(stages, STRATEGY_STAGES);
  const approvalState = stageStateFor(stages, APPROVAL_STAGES);

  const researchStatus = researchState === "running" || (status === "running" && !researchState)
    ? "active"
    : (blockedRun || researchState === "blocked") ? "blocked"
      : (["complete", "partial"].includes(researchState) || ["complete", "partial"].includes(status)) ? "done"
        : "wait";
  const strategyStatusRoom = approval
    ? "done"
    : blockedRun ? "blocked"
      : (concepts.length > 0 && ["complete", "partial"].includes(status)) ? "active"
        : (strategyState === "running" ? "active" : "wait");
  const voiceStatus = creative.selected
    ? "done"
    : blockedRun ? "blocked"
      : (approval || creative.generations?.length) ? "active"
        : "wait";
  const productionStatus = blockedRun
    ? "blocked"
    : (board && hasAllKinds) ? "done"
      : (assets.length > 0 || creative.selected) ? "active"
        : "wait";
  const qaStatus = (stale || rejected > 0)
    ? "blocked"
    : (assets.length > 0 && hasAllKinds && passed >= REQUIRED_KINDS.length) ? "done"
      : assets.length > 0 ? "active" : "wait";
  const reviewStatus = boardApproval
    ? "done"
    : blockedRun ? "blocked"
      : boardReady ? "active" : "wait";

  const assetCount = assets.filter((asset) => REQUIRED_KINDS.includes(asset.kind)).length;
  const uniqueKinds = new Set(assets.map((asset) => asset.kind).filter((kind) => REQUIRED_KINDS.includes(kind))).size;

  return [
    {
      id: "research",
      number: "01",
      title: "Research Lab",
      stage: "research",
      status: researchStatus,
      roles: [
        { name: "Product intelligence", detail: "Product and release context", family: "product" },
        { name: "Market researcher", detail: "Retrieved market evidence", family: "research" },
        { name: "Research lead", detail: "Evidence quality", family: "research" },
      ],
      outputLabel: "Evidence brief",
      outputDetail: sources.total
        ? `${sources.fetched} of ${sources.total} sources retrieved${sources.blocked ? ` · ${sources.blocked} blocked` : ""}`
        : "No external sources requested",
    },
    {
      id: "strategy",
      number: "02",
      title: "Strategy Room",
      stage: "strategy",
      status: strategyStatusRoom,
      roles: [
        { name: "CMO", detail: "Diagnose bottleneck + options", family: "strategy" },
        { name: "Offer strategist", detail: "Offer and conversion", family: "strategy" },
        { name: "Founder", detail: "Selects exact strategy revision", family: "product" },
      ],
      outputLabel: "Campaign strategy",
      outputDetail: approval
        ? `Approved revision ${String(approval.revision ?? "").slice(0, 12)}…`
        : concepts.length
          ? `${concepts.length} options ready · founder selection pending`
          : "Waiting for research",
    },
    {
      id: "voice",
      number: "03",
      title: "Voice & Creative Studio",
      stage: "voice",
      status: voiceStatus,
      roles: [
        { name: "Copywriter / ghostwriter", detail: "Calibrated voice profile", family: "voice" },
        { name: "Creative director", detail: "Three design directions", family: "creative" },
      ],
      outputLabel: "Voice + style kit",
      outputDetail: creative.selected
        ? `Style selected · ${String(creative.selected.creativeRevision ?? "").slice(0, 10)}…`
        : creative.generations?.length
          ? `${creative.generations.at(-1)?.options?.length ?? 3} directions ready`
          : "Voice and style pending",
    },
    {
      id: "production",
      number: "04",
      title: "Production Floor",
      stage: "production",
      status: productionStatus,
      roles: [
        { name: "Writing specialists", detail: "X, LinkedIn, IG caption, blog", family: "voice" },
        { name: "Creative specialists", detail: "Graphic + carousel slides", family: "creative" },
      ],
      outputLabel: `${uniqueKinds} of ${REQUIRED_KINDS.length} channel assets`,
      outputDetail: assets.length
        ? `${assetCount} asset component${assetCount === 1 ? "" : "s"} recorded`
        : "No artifacts produced yet",
    },
    {
      id: "qa",
      number: "05",
      title: "Editorial & QA",
      stage: "qa",
      status: qaStatus,
      roles: [
        { name: "Editor", detail: "Improve voice and clarity", family: "voice" },
        { name: "Independent reviewer", detail: "Verify claims and media", family: "qa" },
      ],
      outputLabel: "Reviewed revisions",
      outputDetail: assets.length
        ? `${passed} passed · ${pending} pending · ${rejected} rejected`
        : "No assets to review",
    },
    {
      id: "review",
      number: "06",
      title: "Campaign Review Desk",
      stage: "approval",
      status: reviewStatus,
      roles: [
        { name: "Operations", detail: "Assemble final package", family: "delivery" },
        { name: "Founder", detail: "Approve exact revisions", family: "product" },
      ],
      outputLabel: boardApproval ? "Approved exact package" : boardReady ? "Approval-ready package" : "Approval",
      outputDetail: boardApproval
        ? `Exact manifest ${String(boardApproval.packageRevision ?? boardApproval.revision ?? "").slice(0, 12)}…`
        : boardReady ? "Ready for exact founder approval" : "Waiting for reviewed assets",
    },
  ];
}

const ASSET_GROUP_DEFS = Object.freeze([
  { key: "x", label: "X", platform: "X post", kinds: ["social-x"] },
  { key: "linkedin", label: "LinkedIn", platform: "LinkedIn post", kinds: ["social-linkedin"] },
  { key: "instagram", label: "Instagram", platform: "Instagram caption + graphic", kinds: ["social-ig", "graphic"] },
  { key: "carousel", label: "Carousel", platform: "Carousel slides + caption", kinds: ["carousel"] },
  { key: "blog", label: "Blog", platform: "Blog article", kinds: ["article"] },
]);

function normalizeAsset(asset, source) {
  return {
    ...asset,
    id: asset.id,
    kind: asset.kind,
    revision: asset.revision ?? asset.version ?? null,
    contentHash: asset.contentHash ?? null,
    content: asset.content ?? null,
    review: asset.review ?? null,
    reviewStatus: asset.reviewStatus ?? null,
    stale: asset.stale === true,
    staleReasons: asset.staleReasons ?? [],
    editable: asset.editable,
    downloadUrl: asset.downloadUrl ?? null,
    slideDownloads: asset.slideDownloads ?? null,
    source,
  };
}

export function deriveAssetGroups({ board, execution }) {
  const boardAssets = Array.isArray(board?.assets) ? board.assets.map((asset) => normalizeAsset(asset, "campaign-board")) : null;
  const execAssets = Array.isArray(execution?.package?.artifacts)
    ? execution.package.artifacts.map((asset) => normalizeAsset(asset, "execution-package"))
    : [];
  const list = boardAssets ?? execAssets;
  const byKind = new Map();
  for (const asset of list) {
    if (!asset?.kind) continue;
    byKind.set(asset.kind, asset);
  }
  const boardApproved = Boolean(board?.approval);

  return ASSET_GROUP_DEFS.map((def) => {
    const assets = def.kinds.map((kind) => byKind.get(kind)).filter(Boolean);
    const missingKinds = def.kinds.filter((kind) => !byKind.has(kind));
    const decisions = assets.map((asset) => assetReviewDecision(asset));
    let status;
    if (missingKinds.length > 0) status = "missing";
    else if (decisions.includes("reject")) status = "rejected";
    else if (decisions.includes("stale")) status = "stale";
    else if (decisions.every((decision) => decision === "pass")) status = boardApproved ? "approved" : "passed";
    else if (decisions.some((decision) => decision === "pass")) status = "partial";
    else status = "draft";
    const issues = [];
    let slideCount = null;
    if (def.key === "carousel" && assets[0]) {
      const slides = Array.isArray(assets[0].content?.slides) ? assets[0].content.slides ?? assets[0].content.slides : [];
      slideCount = slides.length;
      if (slideCount < 4 || slideCount > 6) {
        issues.push(`Carousel needs 4–6 rendered slides (found ${slideCount}).`);
        if (status !== "rejected") status = "incomplete";
      }
    }
    const summary = missingKinds.length
      ? `Missing: ${missingKinds.join(", ")}`
      : status === "passed" || status === "approved"
        ? "Reviewed exact revision"
        : status === "rejected"
          ? "Rejected — revision needed"
          : status === "stale"
            ? "Stale — re-produce required before review"
            : status === "partial"
              ? "Partially reviewed"
              : "Produced — review pending";
    return { ...def, assets, missingKinds, status, summary, issues, slideCount };
  });
}

export function canFinalApprove(board) {
  if (!board || board.approval) return false;
  if (board.approvalReady === true) return true;
  if (board.allPassed === true && !(Array.isArray(board.staleReasons) && board.staleReasons.length > 0)) return true;
  return board.ready === true;
}

export function deriveCampaignStatus({ replay, strategy, board, execution, replayProjection }) {
  if (replay) return "REPLAY";
  if (!strategy && !replayProjection) return "WAITING";
  const status = strategy?.status ?? replayProjection?.strategyStatus ?? null;
  if (status === "running") return "LIVE";
  if (["blocked", "interrupted", "cancelled"].includes(status)) return "BLOCKED";
  if (board?.approval || board?.approvalReady === true || board?.ready === true || execution?.package?.ready === true) return "READY";
  return "WAITING";
}

export function replayHidesLiveArtifacts(replay) {
  return Boolean(replay);
}

const START_OBJECTIVE_KEYS = new Set(["paying-customers", "validate-demand", "launch-product", "founder-authority"]);

export function buildStartStrategyPayload(input = {}) {
  const objective = String(input.objective ?? "").trim();
  if (!START_OBJECTIVE_KEYS.has(objective)) throw new Error("Choose a commercial objective.");
  const note = String(input.note ?? "").trim();
  if (!note) throw new Error("Enter a founder note.");
  const cta = String(input.cta ?? "").trim();
  if (!cta) throw new Error("Enter a call to action.");
  const offer = String(input.offer ?? "").trim();
  let rawSources = input.sources ?? [];
  if (typeof rawSources === "string") rawSources = rawSources.split(/\r?\n/);
  if (!Array.isArray(rawSources)) rawSources = [];
  const sources = rawSources.map((value) => String(value ?? "").trim()).filter(Boolean);
  if (sources.length > 5) throw new Error("List at most 5 explicit public source URLs.");
  return { objective, note, offer, cta, sources };
}

export function parseArticleBlocks(text) {
  const lines = String(text ?? "").replace(/\r\n/g, "\n").split("\n");
  const blocks = [];
  let paragraph = [];
  let list = null;
  const flushParagraph = () => {
    if (paragraph.length) {
      blocks.push({ type: "p", text: paragraph.join(" ").trim() });
      paragraph = [];
    }
  };
  const flushList = () => {
    if (list) {
      blocks.push({ type: "ul", items: list });
      list = null;
    }
  };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) { flushParagraph(); flushList(); continue; }
    if (line.startsWith("### ")) { flushParagraph(); flushList(); blocks.push({ type: "h3", text: line.slice(4).trim() }); continue; }
    if (line.startsWith("## ")) { flushParagraph(); flushList(); blocks.push({ type: "h2", text: line.slice(3).trim() }); continue; }
    if (line.startsWith("# ")) { flushParagraph(); flushList(); blocks.push({ type: "h1", text: line.slice(2).trim() }); continue; }
    if (/^[-*]\s+/.test(line)) {
      flushParagraph();
      if (!list) list = [];
      list.push(line.replace(/^[-*]\s+/, "").trim());
      continue;
    }
    if (line.startsWith("> ")) { flushParagraph(); flushList(); blocks.push({ type: "quote", text: line.slice(2).trim() }); continue; }
    flushList();
    paragraph.push(line);
  }
  flushParagraph();
  flushList();
  return blocks;
}

export function assetPrimaryText(asset) {
  const content = asset?.content;
  if (typeof content === "string") return content;
  if (!content || typeof content !== "object") return "";
  const kind = asset?.kind;
  if (kind === "social-x" || kind === "social-linkedin") {
    return [content.hook, content.body, content.cta].filter(Boolean).join("\n\n");
  }
  if (kind === "social-ig") return String(content.caption ?? content.text ?? "");
  if (kind === "carousel") return String(content.caption ?? "");
  if (kind === "article") return String(content.article ?? content.body ?? content.text ?? "");
  if (kind === "graphic") return typeof content.svg === "string" ? content.svg : "";
  return String(content.text ?? content.caption ?? "");
}

function previewIdentity(product, handles = null) {
  const name = String(product ?? "").trim() || "Pilot";
  const initials = name.split(/\s+/u).map((word) => word[0]).join("").slice(0, 2).toUpperCase() || "GL";
  const xHandle = handles?.x ? String(handles.x).replace(/^@/u, "") : "";
  const igHandle = handles?.instagram ? String(handles.instagram).replace(/^@/u, "") : "";
  const handle = `@${xHandle || name.toLowerCase().replace(/[^a-z0-9]+/gu, "")}`;
  return { name, initials, handle, username: igHandle || handle.slice(1) };
}

const PREVIEW_LABEL = "Preview · not published";

function articleTitle(text) {
  const lines = String(text ?? "").split(/\r?\n/u);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (/^#{1,3}\s+/u.test(trimmed)) return trimmed.replace(/^#{1,3}\s+/u, "").trim();
    return trimmed.slice(0, 120);
  }
  return "Founder notes";
}

export function platformPreviewModel(group, { product = "Pilot", slideIndex = 0, handles = null } = {}) {
  if (!group || !Array.isArray(group.assets) || !group.assets.length) return null;
  const identity = previewIdentity(product, handles);
  const base = { ...identity, previewLabel: PREVIEW_LABEL, kind: group.key };
  if (group.key === "x" || group.key === "linkedin") {
    const asset = group.assets[0];
    const content = asset?.content && typeof asset.content === "object" ? asset.content : {};
    const hook = content.hook ?? "";
    const body = content.body ?? "";
    const cta = content.cta ?? "";
    const text = [hook, body].filter(Boolean).join("\n\n") || assetPrimaryText(asset);
    const charCount = [...[hook, body, cta].filter(Boolean).join("\n\n")].length;
    return { ...base, text, cta, charCount, headline: "Founder post · 1st" };
  }
  if (group.key === "instagram") {
    const graphic = group.assets.find((asset) => asset.kind === "graphic");
    const ig = group.assets.find((asset) => asset.kind === "social-ig");
    const media = graphic ? (typeof graphic.content === "string" ? graphic.content : graphic.content?.svg ?? "") : "";
    return { ...base, caption: ig ? assetPrimaryText(ig) : "", media };
  }
  if (group.key === "carousel") {
    const asset = group.assets[0];
    const content = asset?.content && typeof asset.content === "object" ? asset.content : {};
    const slides = Array.isArray(content.slides) ? content.slides : [];
    const index = slides.length ? ((Math.trunc(Number(slideIndex)) % slides.length) + slides.length) % slides.length : 0;
    const slide = slides[index] ?? null;
    return { ...base, caption: String(content.caption ?? ""), slides, index, slideTitle: slide?.title ?? "", slideSvg: slide?.svg ?? "" };
  }
  if (group.key === "blog") {
    const asset = group.assets[0];
    const body = assetPrimaryText(asset);
    const title = articleTitle(body);
    const rest = body.replace(/^\s*#{1,3}\s+[^\n]*\n?/u, "").trim();
    const deck = (rest.split(/\n{2,}/u)[0] ?? "").replace(/\s+/gu, " ").trim().slice(0, 160);
    const nextStep = /^#{1,3}\s*next step\s*\n+([^\n#]+)/imu.exec(rest);
    const cta = nextStep ? nextStep[1].trim().slice(0, 120) : "";
    return { ...base, title, deck, cta, body: rest };
  }
  return { ...base };
}

const SLOP_RULES = Object.freeze([
  { id: "markdown", re: /\*\*|__|(^|\n)\s*#{1,3}\s/u, message: "Literal markdown in outward copy." },
  { id: "internal-note", re: /\b(founder voice|no public source excerpt|keep proof limited|offer hypothesis|evidence and boundaries|evidence class|content hash)\b/iu, message: "Internal note leaked into outward copy." },
  { id: "placeholder", re: /\b(undefined|null|\[object object\])\b/iu, message: "Placeholder text in outward copy." },
  { id: "hash", re: /\b[0-9a-f]{24,}\b/iu, message: "Raw hash or id in outward copy." },
  { id: "em-dash", re: /—/u, message: "Em dash in outward copy." },
  { id: "engagement-bait", re: /\bcomment\s+(yes|below|link)\b|\btype\s+(yes|below)\b|\b(like|share)\s+if\b|\bagree\?/iu, message: "Engagement bait in outward copy." },
  { id: "stock-opener", re: /\b(here'?s the part nobody warns you about|let that sink in|humbled to announce|in today'?s fast[- ]paced world)\b/iu, message: "Stock opener in outward copy." },
]);

export function auditDeliverableCopy(text) {
  const value = String(text ?? "");
  const issues = [];
  for (const rule of SLOP_RULES) if (rule.re.test(value)) issues.push(rule.message);
  return issues;
}

export function auditDeliverableModel(model) {
  if (!model) return ["No deliverable model."];
  const parts = [];
  if (model.kind === "x" || model.kind === "linkedin") parts.push(model.text, model.cta);
  if (model.kind === "instagram") parts.push(model.caption);
  if (model.kind === "carousel") parts.push(model.caption);
  if (model.kind === "blog") {
    // Article headings are the article's structure, not slop: strip heading markers before the copy audit.
    const body = String(model.body ?? "").replace(/(^|\n)\s*#{1,3}\s+[^\n]*/gu, "$1");
    parts.push(model.title, model.deck, model.cta, body);
  }
  const issues = auditDeliverableCopy(parts.filter(Boolean).join("\n"));
  if (model.kind === "x" && model.charCount > 280) issues.push("X post is over 280 characters.");
  return [...new Set(issues)];
}

// ---------------------------------------------------------------------------
// Agent-collaboration Swarm view. Every card, visit, cursor and stream line is
// derived from persisted run events, the exact board projection and the
// existing client quality gate. No fabricated agents, activity or outcomes.
// ---------------------------------------------------------------------------

export const SWARM_AGENTS = Object.freeze([
  { id: "researcher", name: "Researcher", short: "Researcher", color: "#86BEDF" },
  { id: "strategist", name: "Strategist", short: "Strategist", color: "#E6C479" },
  { id: "writer", name: "Writer", short: "Writer", color: "#C7ADE9" },
  { id: "designer", name: "Designer", short: "Designer", color: "#E6A7BC" },
  { id: "editor", name: "Editor in chief", short: "Editor", color: "#91D7CA" },
  { id: "qa", name: "Quality gate", short: "QA", color: "#A6CEA9" },
  { id: "analyst", name: "Analyst", short: "Analyst", color: "#F3A06E" },
  { id: "founder", name: "Eric · Founder", short: "Founder", color: "#F5F2E7" },
]);

const SWARM_AGENT_BY_ID = new Map(SWARM_AGENTS.map((agent) => [agent.id, agent]));

const SWARM_KIND_CARD = Object.freeze({
  "social-x": "x",
  "social-linkedin": "linkedin",
  "social-ig": "ig",
  "graphic": "ig",
  "carousel": "carousel",
  "article": "blog",
});

const SWARM_DELIVERABLES = Object.freeze([
  { id: "x", groupKey: "x", kicker: "X post", kinds: ["social-x"] },
  { id: "linkedin", groupKey: "linkedin", kicker: "LinkedIn post", kinds: ["social-linkedin"] },
  { id: "ig", groupKey: "instagram", kicker: "Instagram · caption + 1:1 graphic", kinds: ["social-ig", "graphic"] },
  { id: "carousel", groupKey: "carousel", kicker: "Carousel · slides + caption", kinds: ["carousel"] },
  { id: "blog", groupKey: "blog", kicker: "Blog article", kinds: ["article"] },
]);

function swarmVisit(agent, state, detail = "") {
  const meta = SWARM_AGENT_BY_ID.get(agent) ?? { id: agent, name: agent, short: agent, color: "#F5F2E7" };
  return { agent: meta.id, name: meta.short, color: meta.color, state, detail };
}

function swarmEventAgent(event) {
  const p = event.payload ?? {};
  const type = event.type;
  if (type === "strategy.created" || type === "strategy.completed" || type === "strategy.blocked" || type === "strategy.interrupted" || type === "strategy.cancelled") return "strategist";
  if (type === "stage.started" || type === "stage.started" || type === "stage.completed" || type === "stage.partial" || type === "stage.blocked" || type === "stage.interrupted" || type === "stage.cancelled") {
    if (RESEARCH_STAGES.includes(p.stage)) return "researcher";
    if (p.stage === "founder-voice") return "writer";
    return "strategist";
  }
  if (String(type).startsWith("source.") || type === "evidence.added" || type === "evidence.reviewed" || type === "evidence.corrected") return "researcher";
  if (type === "concept.selected" || type === "strategy.challenged" || type === "creative.options_ready" || type === "creative.selected" || type === "assumption.revised") return "strategist";
  if (type === "strategy.approved") return "founder";
  if (type === "campaign.voice_recorded") return "writer";
  if (type === "task.started" || type === "task.completed" || type === "task.failed") {
    const role = String(p.role ?? "").toLowerCase();
    if (["visual_designer", "image_producer", "creative_director"].includes(role)) return "designer";
    if (["editor", "reviewer"].includes(role)) return "editor";
    if (["product_intelligence", "market_researcher", "research_lead"].includes(role)) return "researcher";
    return "writer";
  }
  if (type === "artifact.ready" || type === "artifact.revised") {
    return p.kind === "graphic" || p.kind === "carousel" ? "designer" : "writer";
  }
  if (type === "campaign.produced" || type === "campaign.ready") return "writer";
  if (type === "campaign.artifact_reviewed" || type === "review.completed") return "editor";
  if (type === "campaign.stage_started" || type === "campaign.stage_completed") {
    if (p.stage === "editorial") return "editor";
    if (p.stage === "approval") return "founder";
    return "writer";
  }
  if (type === "campaign.approved" || type === "launch.handoff") return "founder";
  if (type === "campaign.result" || type === "release.observed" || type === "payment.recorded") return "analyst";
  return "strategist";
}

function swarmEventTone(event) {
  const p = event.payload ?? {};
  const type = event.type;
  if (["source.blocked", "source.skipped", "stage.blocked", "stage.interrupted", "stage.cancelled", "task.failed", "execution.stale"].includes(type)) return "rej";
  if (type === "stage.partial" || type === "strategy.challenged" || type === "artifact.revised") return "warn";
  if (type === "campaign.artifact_reviewed" || type === "review.completed") {
    return String(p.decision ?? "").toLowerCase() === "reject" ? "rej" : "ok";
  }
  if (["concept.selected", "creative.selected", "strategy.approved", "campaign.produced", "campaign.approved", "artifact.ready", "campaign.result"].includes(type)) return "hot";
  return "ok";
}

function swarmEventCard(event) {
  const p = event.payload ?? {};
  const type = event.type;
  if (String(type).startsWith("source.") || type === "evidence.added" || RESEARCH_STAGES.includes(p.stage)) return "evidence";
  if (type === "concept.selected" || type === "strategy.created" || type === "strategy.completed" || type === "strategy.approved" || type === "strategy.challenged" || type === "assumption.revised") return "bet";
  if (type === "creative.options_ready" || type === "creative.selected" || type === "campaign.voice_recorded") return "voice";
  if (type === "task.started" || type === "task.completed" || type === "task.failed" || type === "artifact.ready" || type === "artifact.revised") {
    return SWARM_KIND_CARD[p.kind] ?? "bet";
  }
  if (type === "campaign.produced") {
    const refs = Array.isArray(p.artifactRefs) ? p.artifactRefs : [];
    const last = refs[refs.length - 1];
    return SWARM_KIND_CARD[last?.kind] ?? "approval";
  }
  if (type === "campaign.artifact_reviewed" || type === "review.completed") return SWARM_KIND_CARD[p.kind] ?? "approval";
  if (type === "campaign.approved" || type === "launch.handoff") return "approval";
  if (type === "campaign.stage_started" || type === "campaign.stage_completed") {
    if (p.stage === "approval") return "approval";
    if (p.stage === "editorial") return "approval";
    if (p.stage === "production") return "blog";
    if (p.stage === "voice") return "voice";
    return "bet";
  }
  if (type === "campaign.result" || type === "release.observed" || type === "payment.recorded") return "results";
  if (type === "stage.started" || type === "stage.completed" || type === "stage.partial" || type === "stage.blocked") {
    if (STRATEGY_STAGES.includes(p.stage) || APPROVAL_STAGES.includes(p.stage)) return "bet";
    if (p.stage === "founder-voice") return "voice";
    return "evidence";
  }
  return null;
}

function swarmNormalizeStage(state) {
  if (state === "complete") return "done";
  if (state === "running") return "working";
  return state ?? "pending";
}

function swarmDeliverableState(groupStatus) {
  if (groupStatus === "approved") return "passed";
  if (groupStatus === "passed") return "passed";
  if (groupStatus === "rejected") return "rejected";
  if (groupStatus === "stale") return "stale";
  if (groupStatus === "partial") return "partial";
  if (groupStatus === "incomplete") return "incomplete";
  if (groupStatus === "draft") return "pending";
  return "missing";
}

const SWARM_WIRES = Object.freeze([
  { id: "evidence-bet", from: "evidence", to: "bet", d: "M120 328 C 120 300, 120 280, 120 252" },
  { id: "bet-x", from: "bet", to: "x", d: "M232 70 C 238 70, 238 70, 244 70" },
  { id: "bet-linkedin", from: "bet", to: "linkedin", d: "M200 252 C 220 252, 226 280, 244 282" },
  { id: "x-ig", from: "x", to: "ig", d: "M504 120 C 510 120, 510 120, 516 120" },
  { id: "linkedin-carousel", from: "linkedin", to: "carousel", d: "M504 360 C 510 360, 510 360, 516 360" },
  { id: "blog-carousel", from: "blog", to: "carousel", d: "M504 620 C 510 620, 510 520, 516 520" },
  { id: "ig-approval", from: "ig", to: "approval", d: "M756 120 C 762 120, 762 120, 768 120" },
  { id: "carousel-voice", from: "carousel", to: "voice", d: "M756 400 C 762 400, 762 400, 768 400" },
  { id: "voice-approval", from: "voice", to: "approval", d: "M878 298 C 878 260, 878 230, 878 196" },
  { id: "blog-results", from: "blog", to: "results", d: "M370 762 C 380 800, 300 730, 232 720" },
]);

function swarmDeliverableContent(def, model) {
  if (!model) return null;
  if (def.id === "x" || def.id === "linkedin") {
    return {
      text: model.text,
      cta: model.cta,
      charCount: model.charCount,
      name: model.name,
      initials: model.initials,
      handle: model.handle,
    };
  }
  if (def.id === "ig") {
    return { caption: model.caption, media: model.media, username: model.username, initials: model.initials };
  }
  if (def.id === "carousel") {
    return {
      caption: model.caption,
      slides: (model.slides ?? []).map((slide) => ({ title: slide.title, svg: slide.svg })),
    };
  }
  if (def.id === "blog") {
    const sections = [];
    for (const line of String(model.body ?? "").split(/\r?\n/u)) {
      const match = /^#{2,3}\s+(.+)$/u.exec(line.trim());
      if (match) sections.push(match[1].trim());
    }
    return { title: model.title, deck: model.deck, cta: model.cta, body: model.body, sections };
  }
  return null;
}

export function deriveSwarmView({ strategy = null, execution = null, board = null, replayProjection = null, replay = false, product = "Pilot", liveBoard = null, handles = null } = {}) {
  const runId = (replay ? replayProjection?.runId : strategy?.id) ?? "";
  const rp = replay
    ? (replayProjection ?? deriveReplayProjection([], 0, runId))
    : deriveReplayProjection(strategy?.events ?? [], Number.MAX_SAFE_INTEGER, runId);
  const events = rp.events;
  const lastEvent = events[events.length - 1] ?? null;
  const strategyStatus = replay ? rp.strategyStatus : (strategy?.status ?? rp.strategyStatus);
  const running = strategyStatus === "running";

  // Strategy stages (live snapshot or replay projection).
  const strategyStages = replay
    ? Object.entries(rp.stages ?? {}).map(([key, value]) => ({ key, ...value }))
    : (strategy?.stages ?? []);
  const boardStageList = replay
    ? Object.entries(rp.boardStages ?? {}).map(([key, value]) => ({ key, ...value }))
    : (board?.stages ?? []);
  const boardStageState = (key) => {
    const stage = boardStageList.find((entry) => entry.key === key);
    return stage ? swarmNormalizeStage(stage.state) : "pending";
  };

  const selectedConceptId = rp.selectedConceptId
    ?? strategy?.selection?.conceptId
    ?? strategy?.artifacts?.approvalQueue?.selectedConceptId
    ?? null;
  const conceptEvent = [...events].reverse().find((event) => event.type === "concept.selected");
  const conceptFromEvent = conceptEvent?.payload?.message
    ? String(conceptEvent.payload.message).replace(/^Concept selected:\s*/u, "").replace(/\.$/u, "").trim()
    : "";
  const liveConcept = !replay && strategy?.artifacts?.concepts
    ? strategy.artifacts.concepts.find((entry) => entry.id === selectedConceptId)
    : null;
  const conceptTitle = liveConcept?.title ?? conceptFromEvent ?? (selectedConceptId ? String(selectedConceptId) : "");

  // Evidence / sources.
  const sources = replay ? (rp.sources ?? []) : (strategy?.sources?.items ?? []);
  const fetchedCount = sources.filter((item) => item.status === "fetched").length;
  const blockedCount = sources.filter((item) => item.status === "blocked").length;
  const skippedCount = sources.filter((item) => item.status === "skipped").length;
  const sourceStageState = stageStateFor(strategyStages, ["source-support"]);
  const claim = replay ? "" : (strategy?.profileSnapshot?.source?.claim ?? "");
  const brandHandles = handles ?? strategy?.profileSnapshot?.handles ?? null;

  // Live deliverables via the existing groups, preview models and quality gate.
  const groups = !replay && board ? deriveAssetGroups({ board, execution }) : [];
  const groupByKey = new Map(groups.map((group) => [group.key, group]));
  const replayArtifactsByKind = new Map();
  for (const artifact of rp.artifacts ?? []) {
    if (artifact?.kind) replayArtifactsByKind.set(artifact.kind, artifact);
  }
  const artifactKindById = new Map((rp.artifacts ?? []).map((artifact) => [artifact.artifactId, artifact.kind]));
  const replayLatestReviewByKind = new Map();
  for (const review of rp.reviews ?? []) {
    const kind = review.kind ?? artifactKindById.get(review.artifactId) ?? null;
    if (!kind) continue;
    replayLatestReviewByKind.set(kind, review);
  }
  // Replay/playback post content: show a current board asset only when the recorded
  // content hash at the cursor equals that asset's exact hash (immutable proof of what
  // existed at that event). Assets edited later stay hidden until their revise event.
  const replayVisibleKinds = new Map();
  if (replay) {
    for (const event of events) {
      const p = event.payload ?? {};
      if ((event.type === "artifact.ready" || event.type === "artifact.revised") && p.kind) {
        replayVisibleKinds.set(p.kind, p.contentHash ?? null);
      }
      if (event.type === "campaign.produced" && Array.isArray(p.artifactRefs)) {
        for (const ref of p.artifactRefs) if (ref?.kind) replayVisibleKinds.set(ref.kind, ref.contentHash ?? null);
      }
    }
  }
  const replayVisibleAssets = replay
    ? (liveBoard?.assets ?? []).filter((asset) => asset?.kind && replayVisibleKinds.get(asset.kind) && replayVisibleKinds.get(asset.kind) === asset.contentHash)
    : [];
  const replayGroupByKey = new Map(
    replayVisibleAssets.length
      ? deriveAssetGroups({ board: { assets: replayVisibleAssets }, execution: null }).map((group) => [group.key, group])
      : [],
  );
  const graphicSvgOf = (asset) => {
    if (!asset) return "";
    if (typeof asset.content === "string") return asset.content;
    return typeof asset.content?.svg === "string" ? asset.content.svg : "";
  };
  const sharedGraphic = replay
    ? graphicSvgOf(replayGroupByKey.get("instagram")?.assets.find((asset) => asset.kind === "graphic"))
    : graphicSvgOf((board?.assets ?? []).find((asset) => asset.kind === "graphic"));

  const cards = [];

  // 1. The bet (strategy card).
  {
    const conceptApproved = replay ? Boolean(rp.strategyApproved) : Boolean(strategy?.approval);
    const conceptSelected = Boolean(selectedConceptId);
    const betState = conceptApproved ? "approved" : conceptSelected ? "done" : running ? "working" : "waiting";
    const buyer = replay ? "" : (strategy?.profileSnapshot?.audience ?? "");
    const belief = replay ? "" : (String(strategy?.founderInputs?.note ?? "").split(/(?<=[.!?])\s/u)[0] ?? "");
    const offer = replay ? "" : (liveConcept?.offer ?? strategy?.founderInputs?.offer ?? "");
    const cta = replay ? "" : (liveConcept?.cta ?? strategy?.founderInputs?.cta ?? "");
    const hypothesis = replay ? "" : (liveConcept?.hypothesis?.statement ?? "");
    const lines = [
      buyer ? { label: "Buyer", text: buyer } : null,
      belief ? { label: "Belief", text: belief } : null,
      offer ? { label: "Offer", text: offer } : null,
      cta ? { label: "CTA", text: cta } : null,
      hypothesis ? { label: "Hypothesis", text: hypothesis } : null,
    ].filter(Boolean);
    cards.push({
      id: "bet",
      kicker: "Strategy · the bet",
      title: conceptTitle || (conceptSelected ? "Concept selected" : "No concept selected yet"),
      lines,
      state: betState,
      content: { conceptTitle, buyer, belief, offer, cta, hypothesis, conceptApproved, selectedConceptId },
      visits: [
        swarmVisit("strategist", conceptSelected ? "done" : "pending", conceptSelected ? `Selected ${conceptTitle || "a concept"}` : "3 concepts proposed"),
        swarmVisit("founder", conceptApproved ? "passed" : "pending", conceptApproved ? "Strategy approved" : "Strategy approval pending"),
      ],
    });
  }

  // 2. Evidence card.
  {
    let evidenceState = "done";
    if (sourceStageState === "running") evidenceState = "working";
    else if (sources.length === 0) evidenceState = strategyStatus === "complete" || strategyStatus === "partial" ? "done" : "pending";
    else if (fetchedCount === sources.length) evidenceState = "done";
    else if (fetchedCount > 0) evidenceState = "partial";
    else evidenceState = "blocked";
    const detail = sources.length
      ? `${fetchedCount} of ${sources.length} sources fetched${blockedCount ? ` · ${blockedCount} blocked` : ""}${skippedCount ? ` · ${skippedCount} skipped` : ""}`
      : "No external sources requested";
    cards.push({
      id: "evidence",
      kicker: "Evidence",
      title: sources.length ? "Sources & proof" : "Founder-confirmed claim",
      lines: [
        claim ? { label: "Claim", text: claim } : null,
        ...sources.slice(0, 4).map((item) => ({ label: item.status, text: item.title || item.host || item.url })),
      ].filter(Boolean),
      state: evidenceState,
      content: {
        claim,
        fetchedCount,
        blockedCount,
        skippedCount,
        sources: sources.map((item) => ({ url: item.url, host: item.host ?? "", status: item.status, title: item.title ?? "" })),
      },
      visits: [
        swarmVisit("researcher", sources.length || strategyStatus === "complete" || strategyStatus === "partial" ? "done" : "pending", detail),
      ],
    });
  }

  // 3. Voice & style card.
  {
    const voice = replay ? rp.voice : (board?.voice ?? null);
    const selectedCreative = replay ? rp.creative?.selected : (execution?.creative?.selected ?? null);
    let styleName = "";
    if (!replay && selectedCreative) {
      for (const generation of execution?.creative?.generations ?? []) {
        const option = (generation.options ?? []).find((entry) => entry.id === selectedCreative.optionId);
        if (option) { styleName = option.name ?? option.layout ?? ""; break; }
      }
    }
    const voiceState = voice ? "done" : boardStageState("voice") === "working" ? "working" : "waiting";
    const guidance = replay ? "" : (voice?.guidance ?? "");
    cards.push({
      id: "voice",
      kicker: "Voice & style",
      title: voice ? `Voice v${voice.version ?? 1}` : "No voice recorded yet",
      lines: [
        guidance ? { label: "Guidance", text: guidance } : null,
        styleName ? { label: "Style", text: styleName } : (selectedCreative ? { label: "Style", text: "Selected" } : null),
      ].filter(Boolean),
      state: voiceState,
      content: { version: voice?.version ?? null, guidance, style: styleName, limitedContext: voice?.limitedContext ?? null },
      visits: [
        swarmVisit("writer", voice ? "done" : "pending", voice ? "Voice profile recorded" : "Voice pending"),
        swarmVisit("designer", selectedCreative ? "done" : "pending", selectedCreative ? (styleName || "Style selected") : "Style pending"),
      ],
    });
  }

  // 4. Deliverable cards (X, LinkedIn, Instagram, Carousel, Blog).
  for (const def of SWARM_DELIVERABLES) {
    const visits = [];
    let state = "missing";
    let content = null;
    let title = "";
    let lines = [];
    let editorDetail = "";
    let qaDetail = "";
    if (!replay) {
      const group = groupByKey.get(def.groupKey) ?? null;
      const assetByKind = new Map((group?.assets ?? []).map((asset) => [asset.kind, asset]));
      const hasAny = (group?.assets?.length ?? 0) > 0;
      state = swarmDeliverableState(group?.status ?? "missing");
      const model = group ? platformPreviewModel(group, { product, handles: brandHandles }) : null;
      const issues = model ? auditDeliverableModel(model) : [];
      const assets = group?.assets ?? [];
      const rejectedAsset = assets.find((asset) => assetReviewDecision(asset) === "reject") ?? null;
      const passedAll = hasAny && assets.every((asset) => assetReviewDecision(asset) === "pass");
      if (def.id === "ig") {
        if (assetByKind.has("social-ig")) visits.push(swarmVisit("writer", "done", "Caption produced"));
        if (assetByKind.has("graphic")) visits.push(swarmVisit("designer", "done", "1:1 graphic produced"));
      } else if (def.id === "carousel") {
        if (hasAny) visits.push(swarmVisit("designer", "done", `${group.slideCount ?? 0} slides produced`));
      } else if (hasAny) {
        visits.push(swarmVisit("writer", "done", "Draft produced"));
      }
      if (!hasAny) {
        visits.push(swarmVisit("writer", "pending", "Not produced yet"));
        if (def.id === "ig" || def.id === "carousel") visits.push(swarmVisit("designer", "pending", "Not produced yet"));
      }
      const editorState = rejectedAsset ? "rejected" : passedAll ? "passed" : "pending";
      editorDetail = rejectedAsset
        ? (rejectedAsset.review?.reason || "Rejected in review")
        : passedAll
          ? (assets[0]?.review?.reason || "Passed exact revision review")
          : "Review pending";
      visits.push(swarmVisit("editor", editorState, editorDetail));
      const qaState = !hasAny ? "pending" : issues.length ? "rejected" : "passed";
      qaDetail = !hasAny ? "Not produced yet" : issues.length ? issues[0] : "Quality gate · 0 issues";
      visits.push(swarmVisit("qa", qaState, qaDetail));
      if (model) {
        if (def.id === "x" || def.id === "linkedin") title = assetByKind.get(def.kinds[0])?.content?.hook ?? "";
        else if (def.id === "ig") title = "Instagram caption + graphic";
        else if (def.id === "carousel") title = `${group.slideCount ?? 0} slides`;
        else if (def.id === "blog") title = model.title;
        content = swarmDeliverableContent(def, model);
        if (content && sharedGraphic && ["x", "linkedin", "blog"].includes(def.id)) content.media = sharedGraphic;
      }
    } else {
      const presentKinds = def.kinds.filter((kind) => replayArtifactsByKind.has(kind));
      const hasAny = presentKinds.length > 0;
      const reviews = def.kinds.map((kind) => replayLatestReviewByKind.get(kind)).filter(Boolean);
      const rejected = reviews.find((review) => String(review.decision ?? "").toLowerCase() === "reject") ?? null;
      const allPassed = hasAny && presentKinds.every((kind) => {
        const review = replayLatestReviewByKind.get(kind);
        return review && String(review.decision ?? "").toLowerCase() === "pass";
      });
      state = !hasAny ? "missing" : rejected ? "rejected" : allPassed ? "passed" : "pending";
      if (def.id === "ig") {
        if (presentKinds.includes("social-ig")) visits.push(swarmVisit("writer", "done", "Caption produced"));
        if (presentKinds.includes("graphic")) visits.push(swarmVisit("designer", "done", "1:1 graphic produced"));
      } else if (def.id === "carousel") {
        if (hasAny) visits.push(swarmVisit("designer", "done", "Slides produced"));
      } else if (hasAny) {
        visits.push(swarmVisit("writer", "done", "Draft produced"));
      }
      if (!hasAny) {
        visits.push(swarmVisit("writer", "pending", "Not produced yet"));
        if (def.id === "ig" || def.id === "carousel") visits.push(swarmVisit("designer", "pending", "Not produced yet"));
      }
      const editorState = rejected ? "rejected" : allPassed ? "passed" : "pending";
      editorDetail = rejected ? (rejected.reason || "Rejected in review") : allPassed ? "Passed exact revision review" : "Review pending";
      visits.push(swarmVisit("editor", editorState, editorDetail));
      visits.push(swarmVisit("qa", editorState === "passed" ? "passed" : editorState === "rejected" ? "rejected" : "pending", editorState === "passed" ? "Quality gate · 0 issues" : editorState === "rejected" ? "Rejected in review" : "Not reviewed yet"));
      const replayGroup = replayGroupByKey.get(def.groupKey) ?? null;
      const replayModel = replayGroup ? platformPreviewModel(replayGroup, { product, handles: brandHandles }) : null;
      if (replayModel) {
        content = swarmDeliverableContent(def, replayModel);
        if (content && sharedGraphic && ["x", "linkedin", "blog"].includes(def.id)) content.media = sharedGraphic;
        if (def.id === "x" || def.id === "linkedin") title = replayGroup.assets[0]?.content?.hook ?? def.kicker;
        else if (def.id === "blog") title = replayModel.title;
        else if (def.id === "carousel") title = `${replayModel.slides?.length ?? 0} slides`;
        else title = "Instagram caption + graphic";
      } else if (hasAny) {
        title = def.kicker;
      }
    }
    cards.push({
      id: def.id,
      kicker: def.kicker,
      title,
      lines,
      state,
      content,
      contentExact: replay && Boolean(content),
      visits,
      replayHidden: replay && !content,
    });
  }

  // 5. Founder approval gate.
  {
    const approval = replay ? rp.boardApproval : (board?.approval ?? null);
    const assetCount = replay ? (rp.artifacts?.length ?? 0) : (board?.assets?.length ?? 0);
    const passedCount = replay
      ? [...replayLatestReviewByKind.values()].filter((review) => String(review.decision ?? "").toLowerCase() === "pass").length
      : (board?.assets ?? []).filter((asset) => assetReviewDecision(asset) === "pass").length;
    const rejectedCount = replay
      ? [...replayLatestReviewByKind.values()].filter((review) => String(review.decision ?? "").toLowerCase() === "reject").length
      : (board?.assets ?? []).filter((asset) => assetReviewDecision(asset) === "reject").length;
    const stale = replay ? Boolean(rp.stale) : Boolean(board?.staleReasons?.length);
    const allPassed = replay ? Boolean(rp.allPassed) : Boolean(board?.allPassed);
    let gateState;
    if (approval) gateState = "approved";
    else if (rejectedCount > 0 || stale) gateState = "blocked";
    else if (assetCount > 0) gateState = allPassed ? "ready" : "reviewing";
    else gateState = "waiting";
    const packageRevision = replay ? (rp.packageRevision ?? approval?.packageRevision ?? null) : (board?.packageRevision ?? null);
    const publicationAuthorized = approval ? Boolean(approval.publicationAuthorized) : false;
    cards.push({
      id: "approval",
      kicker: "Founder approval gate",
      title: approval ? "Approved exact package" : gateState === "ready" ? "Ready for founder approval" : gateState === "blocked" ? "Blocked by review" : gateState === "reviewing" ? "Reviews in progress" : "Waiting for a package",
      lines: [
        { label: "Reviews", text: `${passedCount} of ${assetCount} assets passed${rejectedCount ? ` · ${rejectedCount} rejected` : ""}` },
        { label: "Publishing", text: publicationAuthorized ? "Authorized" : "Manual · not authorized" },
        packageRevision ? { label: "Package", text: short(packageRevision, 12) } : null,
      ].filter(Boolean),
      state: gateState,
      content: { approved: Boolean(approval), publicationAuthorized, passedCount, rejectedCount, assetCount, packageRevision, approvalId: approval?.id ?? null },
      visits: [
        swarmVisit("founder", approval ? "passed" : "pending", approval ? "Approved exact package · publishing stays manual" : gateState === "blocked" ? "Blocked by a rejected review" : "Awaiting exact package approval"),
      ],
    });
  }

  // 6. Results card.
  {
    let results;
    let state;
    if (!replay) {
      results = board?.results ?? { target: null, receipt: null, observations: [] };
      state = results.receipt ? "measured" : results.target ? "target" : "empty";
    } else {
      const resultEvents = events.filter((event) => event.type === "campaign.result");
      const types = resultEvents.map((event) => String(event.payload?.resultType ?? "").toLowerCase());
      const hasReceipt = types.includes("receipt") || types.includes("observation");
      const hasTarget = types.includes("target");
      results = { target: hasTarget ? { requests: null, days: null } : null, receipt: hasReceipt ? { channel: "", url: "" } : null, observations: types.filter((type) => type === "observation").map(() => ({})) };
      state = hasReceipt ? "measured" : hasTarget ? "target" : "empty";
    }
    const verdict = replay ? { text: state === "measured" ? "Receipt recorded" : state === "target" ? "Target set · no measured requests yet" : "No target set yet" } : resultsVerdict(results);
    cards.push({
      id: "results",
      kicker: "Results",
      title: state === "measured" ? "Receipt recorded" : state === "target" ? "Target set" : "No target set yet",
      lines: [
        !replay && results.target ? { label: "Target", text: `${results.target.requests} requests in ${results.target.days} days` } : null,
        !replay && results.receipt ? { label: "Receipt", text: `${results.receipt.channel} · ${results.receipt.url}` } : null,
        { label: "Verdict", text: verdict.text },
      ].filter(Boolean),
      state,
      content: { target: results.target ?? null, receipt: results.receipt ?? null, observations: results.observations?.length ?? 0, verdict: verdict.text },
      visits: [
        swarmVisit("analyst", state === "empty" ? "pending" : "done", state === "empty" ? "No result recorded yet" : verdict.text),
      ],
    });
  }

  // Stream: every persisted event, attributed to the agent that did the work.
  const stream = events.map((event) => {
    const agent = swarmEventAgent(event);
    const meta = SWARM_AGENT_BY_ID.get(agent) ?? { id: agent, name: agent, short: agent };
    const p = event.payload ?? {};
    const detailParts = [];
    if (p.kind) detailParts.push(String(p.kind));
    if (p.decision) detailParts.push(String(p.decision));
    if (p.stage && (event.type === "campaign.stage_started" || event.type === "campaign.stage_completed")) detailParts.push(String(p.stage));
    return {
      seq: event.seq,
      at: event.timestamp,
      type: event.type,
      agent: meta.id,
      agentName: meta.short,
      text: String(p.message ?? event.type),
      detail: detailParts.join(" · "),
      tone: swarmEventTone(event),
    };
  });

  // Agent cursors: each agent sits on the card of its latest real action.
  const latestByAgent = new Map();
  for (const event of events) {
    const agent = swarmEventAgent(event);
    const cardId = swarmEventCard(event);
    if (cardId) latestByAgent.set(agent, { cardId, event });
  }
  const latestReviewEvent = [...events].reverse().find((event) => event.type === "campaign.artifact_reviewed" || event.type === "review.completed");
  const cursors = SWARM_AGENTS.map((agent) => {
    let latest = latestByAgent.get(agent.id) ?? null;
    if (agent.id === "qa" && !latest && latestReviewEvent) {
      const cardId = swarmEventCard(latestReviewEvent);
      if (cardId) latest = { cardId, event: latestReviewEvent };
    }
    if (!latest) return { agent: agent.id, ...agent, cardId: null, state: "idle", seq: null, at: null, detail: "" };
    return {
      agent: agent.id,
      ...agent,
      cardId: latest.cardId,
      state: running && latest.event === lastEvent ? "working" : "done",
      seq: latest.event.seq,
      at: latest.event.timestamp,
      detail: String(latest.event.payload?.message ?? latest.event.type),
    };
  });

  const stages = [
    { key: "research", label: "Research", state: swarmNormalizeStage(stageStateFor(strategyStages, RESEARCH_STAGES)) },
    { key: "strategy", label: "Strategy", state: swarmNormalizeStage(stageStateFor(strategyStages, STRATEGY_STAGES)) },
    { key: "voice", label: "Voice & creative", state: boardStageState("voice") !== "pending" ? boardStageState("voice") : swarmNormalizeStage(stageStateFor(strategyStages, ["founder-voice"])) },
    { key: "production", label: "Production", state: boardStageState("production") },
    { key: "editorial", label: "Editorial & QA", state: boardStageState("editorial") },
    { key: "approval", label: "Founder approval", state: boardStageState("approval") !== "pending" ? boardStageState("approval") : (cards.find((entry) => entry.id === "approval")?.state === "approved" ? "done" : "pending") },
  ];

  // Wires between cards: done when the target card has been reached, active when the
  // latest real event happened at either end, pending otherwise.
  const cardById = new Map(cards.map((entry) => [entry.id, entry]));
  const lastEventCard = lastEvent ? swarmEventCard(lastEvent) : null;
  const targetReached = {
    bet: Boolean(selectedConceptId) || cardById.get("bet")?.state === "approved",
    voice: cardById.get("voice")?.state === "done",
    x: cardById.get("x")?.state !== "missing",
    linkedin: cardById.get("linkedin")?.state !== "missing",
    ig: cardById.get("ig")?.state !== "missing",
    carousel: cardById.get("carousel")?.state !== "missing",
    blog: cardById.get("blog")?.state !== "missing",
    approval: cardById.get("approval")?.state === "approved",
    results: cardById.get("results")?.state !== "empty",
  };
  const evidenceReached = ["done", "partial", "blocked"].includes(cardById.get("evidence")?.state);
  const wires = SWARM_WIRES.map((wire) => {
    const done = Boolean(targetReached[wire.to]);
    const fromDone = wire.from === "evidence" ? evidenceReached : Boolean(targetReached[wire.from]);
    const active = !done && fromDone && (lastEventCard === wire.to || lastEventCard === wire.from);
    return { ...wire, state: done ? "done" : active ? "active" : "pending" };
  });

  return {
    runId,
    replay: Boolean(replay),
    product,
    approved: Boolean(cards.find((entry) => entry.id === "approval")?.content?.approved),
    published: false,
    cards,
    agents: SWARM_AGENTS,
    cursors,
    stream,
    stages,
    wires,
    lastEventCard,
    focusCard: lastEventCard,
    stats: {
      objects: cards.length,
      agentsActive: cursors.filter((cursor) => cursor.cardId).length,
      events: events.length,
      approved: Boolean(cards.find((entry) => entry.id === "approval")?.content?.approved),
      published: false,
    },
  };
}

export function buildLaunchKit({ view, handles = null } = {}) {
  if (!view || !Array.isArray(view.cards)) return "";
  const card = (id) => view.cards.find((entry) => entry.id === id) ?? null;
  const gate = card("approval");
  const results = card("results");
  const rejected = view.cards.filter((entry) => entry.state === "rejected");
  const approved = Boolean(gate?.content?.approved);
  const xHandle = handles?.x ? `@${String(handles.x).replace(/^@/u, "")}` : "@ericofchong";
  const status = approved
    ? "APPROVED exact package · not published · publicationAuthorized: false"
    : rejected.length
      ? `BLOCKED — ${rejected.length} rejected asset(s): ${rejected.map((entry) => `${entry.id} (${entry.visits.find((visit) => visit.agent === "editor")?.detail || "rejected"})`).join("; ")}`
      : "NOT APPROVED — review and owner approval are required before posting · not published · publicationAuthorized: false";
  const lines = [
    `# Launch kit — ${view.product || "Pilot"}`,
    "",
    `Package revision: ${gate?.content?.packageRevision ?? "none"}`,
    `Status: ${status}`,
    `Channels: X ${xHandle} · LinkedIn Eric Chong · bio link /links`,
    "",
  ];
  const postBlock = (title, text) => {
    lines.push(`## ${title}`, "", "```", text, "```", "");
  };
  const x = card("x");
  if (x?.content) {
    postBlock(`X (${xHandle}) — ${x.content.charCount}/280`, `${x.content.text}${x.content.cta ? `\n\n${x.content.cta}` : ""}`);
  }
  const linkedin = card("linkedin");
  if (linkedin?.content) {
    postBlock("LinkedIn (Eric Chong)", `${linkedin.content.text}${linkedin.content.cta ? `\n\n${linkedin.content.cta}` : ""}`);
  }
  const ig = card("ig");
  if (ig?.content) {
    lines.push("## Instagram (caption + 1:1 graphic)", "", ig.content.caption || "", "", "Graphic: download the approved graphic asset from the package.", "");
  }
  const carousel = card("carousel");
  if (carousel?.content) {
    lines.push("## Carousel (caption + slides)", "", carousel.content.caption || "", "", `Slides: ${carousel.content.slides?.length ?? 0} approved slides in the package.`, "");
  }
  const blog = card("blog");
  if (blog?.content) {
    lines.push("## Blog", "", `# ${blog.content.title}`, "", blog.content.deck || "", "", blog.content.body || "", "");
  }
  const target = results?.content?.target;
  lines.push("## Target", "", target ? `${target.requests} requests in ${target.days} days` : "No target set yet", "");
  lines.push("Post manually only after the owner approves this exact text; record the receipt and observations in Results. Pilot never posts, sends or spends.");
  return lines.join("\n");
}

function readingMinutes(text) {
  const words = String(text ?? "").split(/\s+/u).filter(Boolean).length;
  return Math.max(1, Math.round(words / 200));
}

function platformPreviewNode(group, ctx, { slideIndex = 0, compact = false } = {}) {
  const product = ctx?.strategy?.profileSnapshot?.product ?? state.profile?.product ?? "Pilot";
  const model = platformPreviewModel(group, { product, slideIndex, handles: ctx?.strategy?.profileSnapshot?.handles ?? null });
  if (!model) return null;
  const issues = auditDeliverableModel(model);
  const finish = (el) => {
    if (issues.length) {
      el.classList.add("has-slop");
      el.append(h("p", { class: "pf-slop", text: `Quality check: ${issues.join(" ")}` }));
    }
    return el;
  };
  if (model.kind === "x") {
    const el = h("div", { class: "pf pf-x", "aria-label": "X post preview, not published" });
    el.append(h("div", { class: "pf-head" }, [
      h("span", { class: "pf-avatar", "aria-hidden": "true", text: model.initials }),
      h("span", { class: "pf-id" }, [
        h("strong", { class: "pf-name", text: model.name }),
        h("span", { class: "pf-meta", text: `${model.handle} · now` }),
      ]),
      h("span", { class: "pf-badge", text: model.previewLabel }),
    ]));
    if (model.text) el.append(h("p", { class: "pf-text", text: model.text }));
    if (model.cta) el.append(h("div", { class: "pf-linkcard" }, [
      h("strong", { text: model.cta }),
      h("span", { class: "pf-linkcard-sub", text: "Link card · preview" }),
    ]));
    el.append(h("div", { class: "pf-actions" }, [
      h("span", { text: "Reply" }), h("span", { text: "Repost" }), h("span", { text: "Like" }), h("span", { text: "Share" }),
      h("span", { class: "pf-count", text: `${model.charCount} / 280` }),
    ]));
    return finish(el);
  }
  if (model.kind === "linkedin") {
    const el = h("div", { class: "pf pf-li", "aria-label": "LinkedIn post preview, not published" });
    el.append(h("div", { class: "pf-head" }, [
      h("span", { class: "pf-avatar pf-avatar-square", "aria-hidden": "true", text: model.initials }),
      h("span", { class: "pf-id" }, [
        h("strong", { class: "pf-name", text: model.name }),
        h("span", { class: "pf-meta", text: model.headline }),
        h("span", { class: "pf-meta", text: "now" }),
      ]),
      h("span", { class: "pf-follow", text: "Follow" }),
    ]));
    el.append(h("p", { class: "pf-text", text: model.text }));
    if (model.cta) el.append(h("p", { class: "pf-cta-line", text: model.cta }));
    el.append(h("div", { class: "pf-actions" }, [
      h("span", { text: "Like" }), h("span", { text: "Comment" }), h("span", { text: "Repost" }), h("span", { text: "Send" }),
    ]));
    return finish(el);
  }
  if (model.kind === "instagram") {
    const el = h("div", { class: "pf pf-ig", "aria-label": "Instagram post preview, not published" });
    el.append(h("div", { class: "pf-head" }, [
      h("span", { class: "pf-avatar pf-avatar-sm", "aria-hidden": "true", text: model.initials }),
      h("strong", { class: "pf-name", text: model.username }),
      h("span", { class: "pf-meta pf-more", text: "···" }),
    ]));
    const media = h("div", { class: "pf-media" });
    if (model.media) renderSvgInto(media, model.media, "Instagram graphic preview");
    el.append(media);
    el.append(h("div", { class: "pf-actions" }, [
      h("span", { text: "♡" }), h("span", { text: "◯" }), h("span", { text: "↗" }),
      h("span", { class: "pf-count", text: model.previewLabel }),
    ]));
    if (model.caption) el.append(h("p", { class: "pf-caption" }, [h("strong", { text: model.username }), " ", model.caption]));
    return finish(el);
  }
  if (model.kind === "carousel") {
    const el = h("div", { class: "pf pf-ig pf-carousel", "aria-label": "Instagram carousel preview, not published" });
    el.append(h("div", { class: "pf-head" }, [
      h("span", { class: "pf-avatar pf-avatar-sm", "aria-hidden": "true", text: model.initials }),
      h("strong", { class: "pf-name", text: model.username }),
      h("span", { class: "pf-meta", text: `${model.index + 1} / ${Math.max(1, model.slides.length)}` }),
    ]));
    const media = h("div", { class: "pf-media" });
    if (model.slideSvg) renderSvgInto(media, model.slideSvg, model.slideTitle || "Carousel slide preview");
    el.append(media);
    const pager = h("div", { class: "pf-pager" });
    const prev = h("button", { type: "button", class: "pf-pager-btn", "aria-label": "Previous slide", text: "‹" });
    const next = h("button", { type: "button", class: "pf-pager-btn", "aria-label": "Next slide", text: "›" });
    const dots = h("span", { class: "pf-dots" });
    model.slides.forEach((_, index) => dots.append(h("i", { class: `pf-dot${index === model.index ? " is-on" : ""}` })));
    if (model.slides.length > 1) {
      prev.addEventListener("click", (event) => { event.stopPropagation(); state.carouselIndex = (model.index - 1 + model.slides.length) % model.slides.length; renderAll(); });
      next.addEventListener("click", (event) => { event.stopPropagation(); state.carouselIndex = (model.index + 1) % model.slides.length; renderAll(); });
    }
    pager.append(prev, dots, next);
    el.append(pager);
    if (model.caption) el.append(h("p", { class: "pf-caption" }, [h("strong", { text: model.username }), " ", model.caption]));
    el.append(h("span", { class: "pf-note", text: model.previewLabel }));
    return finish(el);
  }
  if (model.kind === "blog") {
    const el = h("article", { class: "pf pf-blog", "aria-label": "Blog article preview, not published" });
    el.append(h("div", { class: "pf-blog-top" }, [
      h("span", { class: "pf-blog-site", text: model.name }),
      h("span", { class: "pf-blog-nav", text: "Writing · About" }),
    ]));
    el.append(h("div", { class: "pf-blog-hero" }, [
      h("p", { class: "pf-blog-kicker", text: "FOUNDER NOTES" }),
      h("h3", { class: "pf-title", text: model.title }),
      model.deck ? h("p", { class: "pf-blog-deck", text: model.deck }) : null,
    ]));
    el.append(h("div", { class: "pf-blog-byline" }, [
      h("span", { class: "pf-avatar pf-avatar-sm", "aria-hidden": "true", text: model.initials }),
      h("span", {}, [
        h("strong", { text: model.name }),
        h("span", { class: "pf-meta", text: " · Dec 17, 2026 · " + readingMinutes(model.body) + " min read" }),
      ]),
    ]));
    const body = h("div", { class: "pf-body" });
    renderArticleInto(body, model.body, { paper: true, limit: compact ? 4 : null });
    el.append(body);
    if (model.cta) {
      el.append(h("div", { class: "pf-blog-cta" }, [
        h("strong", { text: model.cta }),
        h("span", { class: "pf-blog-cta-sub", text: "CTA block · preview" }),
      ]));
    }
    el.append(h("span", { class: "pf-note", text: model.previewLabel }));
    return finish(el);
  }
  return null;
}

function outcomeReady(ctx) {
  if (!ctx?.boardAvailable || !ctx.board) return false;
  if (ctx.board.approval || ctx.board.approvalReady === true) return true;
  const groups = deriveAssetGroups({ board: ctx.board, execution: ctx.execution });
  return groups.length > 0 && groups.every((group) => group.status === "passed" || group.status === "approved");
}

function renderOutcome(panel, ctx) {
  const groups = deriveAssetGroups({ board: ctx.board, execution: ctx.execution });
  const channels = groups.filter((group) => group.status !== "missing");
  if (!channels.length) {
    panel.append(h("p", { class: "muted", text: "No deliverables produced yet." }));
    return;
  }
  const passed = channels.filter((group) => group.status === "passed" || group.status === "approved").length;
  const product = ctx?.strategy?.profileSnapshot?.product ?? state.profile?.product ?? "Pilot";
  const sloppy = channels.filter((group) => auditDeliverableModel(platformPreviewModel(group, { product })).length > 0).length;

  const head = h("div", { class: "campaign-outcome-head" });
  head.append(h("p", {
    class: "small muted",
    text: `${passed} of ${channels.length} passed · package ${short(ctx.board?.packageRevision, 12)} · preview only, not published`,
  }));
  if (sloppy) {
    head.append(h("p", {
      class: "campaign-notice is-danger",
      text: `Quality check failed for ${sloppy} deliverable${sloppy === 1 ? "" : "s"}. Fix the copy before approval.`,
    }));
  }
  panel.append(head);

  const carousel = h("div", { class: "campaign-outcome-carousel" });
  const track = h("div", {
    class: "campaign-outcome-track", tabindex: "0", role: "region",
    "aria-label": "Deliverables carousel. Use the arrow keys or scroll.",
  });
  const slides = [];
  channels.forEach((group) => {
    const slide = h("div", { class: "campaign-outcome-slide", dataset: { channel: group.key } });
    const node = platformPreviewNode(group, ctx, { slideIndex: state.carouselIndex ?? 0 });
    if (node) slide.append(node);
    const row = h("div", { class: "campaign-outcome-slide-actions" });
    const primary = group.assets[0] ?? null;
    const copyBtn = h("button", { type: "button", class: "campaign-btn campaign-btn-small", text: "Copy text" });
    copyBtn.addEventListener("click", async () => {
      const text = assetPrimaryText(primary);
      try {
        await navigator.clipboard.writeText(text);
        copyBtn.textContent = "Copied";
        setTimeout(() => { copyBtn.textContent = "Copy text"; }, 1500);
      } catch {
        copyBtn.textContent = "Copy failed";
      }
    });
    row.append(copyBtn);
    for (const asset of group.assets) {
      const href = assetDownloadHref(asset);
      if (!href) continue;
      const label = asset.kind === "graphic" ? "Download image" : asset.kind === "carousel" ? "Download carousel" : "Download";
      row.append(h("a", { class: "campaign-btn campaign-btn-small", href, download: true, text: label }));
    }
    slide.append(row);
    slide.append(h("p", { class: "campaign-outcome-slide-label", text: `${group.label} · ${statusLabel(group.status)}` }));
    track.append(slide);
    slides.push(slide);
  });
  carousel.append(track);

  const nav = h("div", { class: "campaign-outcome-nav" });
  const prev = h("button", { type: "button", class: "campaign-outcome-arrow", "aria-label": "Previous deliverable", text: "‹" });
  const next = h("button", { type: "button", class: "campaign-outcome-arrow", "aria-label": "Next deliverable", text: "›" });
  const dots = h("span", { class: "campaign-outcome-dots" });
  let activeIndex = 0;
  const setActive = (index) => {
    activeIndex = (index + slides.length) % slides.length;
    slides.forEach((slide, i) => slide.classList.toggle("is-active", i === activeIndex));
    [...dots.children].forEach((dot, i) => dot.setAttribute("aria-current", i === activeIndex ? "true" : "false"));
  };
  const goTo = (index) => {
    const target = (index + slides.length) % slides.length;
    const slide = slides[target];
    track.scrollTo({ left: slide.offsetLeft - track.offsetLeft, behavior: "smooth" });
    setActive(target);
  };
  channels.forEach((group, index) => {
    const dot = h("button", { type: "button", class: "campaign-outcome-dot", "aria-label": `Show ${group.label}`, text: String(index + 1) });
    dot.addEventListener("click", () => goTo(index));
    dots.append(dot);
  });
  prev.addEventListener("click", () => goTo(activeIndex - 1));
  next.addEventListener("click", () => goTo(activeIndex + 1));
  track.addEventListener("scroll", () => {
    const first = slides[0];
    const step = (first?.offsetWidth ?? 1) + 16;
    const index = Math.max(0, Math.min(slides.length - 1, Math.round(track.scrollLeft / step)));
    if (index !== activeIndex) setActive(index);
  }, { passive: true });
  track.addEventListener("keydown", (event) => {
    if (event.key === "ArrowRight") { event.preventDefault(); goTo(activeIndex + 1); }
    if (event.key === "ArrowLeft") { event.preventDefault(); goTo(activeIndex - 1); }
  });
  nav.append(prev, dots, next);
  carousel.append(nav);
  setActive(0);
  panel.append(carousel);

  const actions = h("div", { class: "campaign-outcome-actions" });
  const reviewBtn = h("button", { type: "button", class: "campaign-btn", text: "Open in Review →" });
  reviewBtn.addEventListener("click", () => {
    const active = channels[activeIndex] ?? channels[0];
    openReviewDetail(active, active.assets[0] ?? null);
  });
  actions.append(reviewBtn);
  if (canFinalApprove(ctx.board) && !sloppy) {
    const approveBtn = h("button", {
      type: "button", class: "campaign-btn campaign-btn-primary", "data-campaign-write": "",
      disabled: state.busy || isReplay(), text: "Approve package",
    });
    approveBtn.addEventListener("click", () => void approvePackage());
    actions.append(approveBtn);
  } else if (canFinalApprove(ctx.board) && sloppy) {
    actions.append(h("span", { class: "small danger", text: "Approval blocked: quality check failed." }));
  }
  if (ctx.board?.approval) actions.append(pill("Approved", "approved"));
  const processBtn = h("button", { type: "button", class: "campaign-btn campaign-btn-small", text: "View the process →" });
  processBtn.addEventListener("click", () => { state.focusProcess = true; renderAll(); });
  actions.append(processBtn);
  panel.append(actions);
  panel.append(h("p", { class: "small muted", text: "Approval only. Publishing and spending remain separate." }));
  renderResultsSection(panel, ctx);
}

function readCountField(raw) {
  const text = String(raw ?? "").trim();
  if (!text) return { empty: true, invalid: false, value: null };
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < 0) return { empty: false, invalid: true, value: null };
  return { empty: false, invalid: false, value };
}

function toIsoFromLocalInput(value) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const parsed = new Date(text);
  if (!Number.isFinite(parsed.getTime())) return null;
  return parsed.toISOString();
}

function formatMeasuredCount(value) {
  return Number.isFinite(value) ? `${value} (measured)` : "not recorded";
}

function targetSummary(target) {
  if (!target || target.requests === null || target.requests === undefined) return null;
  const parts = [`${target.requests} requests`];
  if (target.booked !== null && target.booked !== undefined) parts.push(`${target.booked} booked`);
  if (target.days !== null && target.days !== undefined) parts.push(`${target.days} days`);
  return `Target: ${parts.join(" · ")}`;
}

function resultsVerdict(results) {
  const targetRequests = results?.target?.requests;
  const observations = Array.isArray(results?.observations) ? results.observations : [];
  const latest = observations.at(-1) ?? null;
  if (targetRequests === null || targetRequests === undefined) {
    return { text: "No target set yet", status: "wait" };
  }
  if (!latest || latest.requests === null || latest.requests === undefined) {
    return { text: "Target set · no measured requests yet", status: "wait" };
  }
  if (latest.requests === targetRequests) return { text: "Target hit", status: "ready" };
  if (latest.requests > targetRequests) return { text: "Above target", status: "ready" };
  return { text: "Below target", status: "partial" };
}

function buildTargetForm({ disabled }) {
  const form = h("form", { class: "campaign-results-card", "aria-label": "Campaign target" });
  form.append(h("h3", { text: "Target" }));
  form.append(h("p", { class: "small muted", text: "What number tells you this campaign worked?" }));
  const grid = h("div", { class: "campaign-form-grid" });
  grid.append(h("label", { class: "campaign-field" }, [
    "Requests (required)",
    h("input", { name: "requests", type: "number", min: "0", step: "1", inputmode: "numeric", required: true, disabled, placeholder: "8" }),
  ]));
  grid.append(h("label", { class: "campaign-field" }, [
    "Booked (optional)",
    h("input", { name: "booked", type: "number", min: "0", step: "1", inputmode: "numeric", disabled, placeholder: "2" }),
  ]));
  grid.append(h("label", { class: "campaign-field" }, [
    "Days (optional)",
    h("input", { name: "days", type: "number", min: "1", step: "1", inputmode: "numeric", disabled, placeholder: "7" }),
  ]));
  form.append(grid);
  const actions = h("div", { class: "campaign-form-actions" });
  actions.append(h("button", {
    type: "submit",
    class: "campaign-btn campaign-btn-primary campaign-btn-small",
    "data-campaign-write": "",
    disabled,
    text: "Save target",
  }));
  form.append(actions);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    submitCampaignTarget(form);
  });
  return form;
}

function buildReceiptForm({ disabled, approved }) {
  const form = h("form", { class: "campaign-results-card", "aria-label": "Publication receipt" });
  form.append(h("h3", { text: "Record receipt" }));
  form.append(h("p", { class: "small muted", text: "A receipt is the published post URL and time. Nothing is published from here." }));
  if (!approved) {
    form.append(h("p", { class: "small warn", text: "Approve the package first; the server rejects receipts until approval is recorded." }));
  }
  const grid = h("div", { class: "campaign-form-grid" });
  const channelField = h("label", { class: "campaign-field" }, ["Channel"]);
  const select = h("select", { name: "channel", required: true, disabled });
  for (const [value, label] of [["x", "X"], ["linkedin", "LinkedIn"], ["instagram", "Instagram"], ["blog", "Blog"]]) {
    select.append(h("option", { value, text: label }));
  }
  channelField.append(select);
  grid.append(channelField);
  grid.append(h("label", { class: "campaign-field" }, [
    "Published post URL",
    h("input", { name: "url", type: "url", required: true, disabled, placeholder: "https://x.com/you/status/..." }),
  ]));
  grid.append(h("label", { class: "campaign-field span-2" }, [
    "Published at",
    h("input", { name: "publishedAt", type: "datetime-local", required: true, disabled }),
  ]));
  form.append(grid);
  const actions = h("div", { class: "campaign-form-actions" });
  actions.append(h("button", {
    type: "submit",
    class: "campaign-btn campaign-btn-primary campaign-btn-small",
    "data-campaign-write": "",
    disabled,
    text: "Record receipt",
  }));
  form.append(actions);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    submitCampaignReceipt(form);
  });
  return form;
}

function buildObservationForm({ disabled }) {
  const form = h("form", { class: "campaign-results-card", "aria-label": "Measured observation" });
  form.append(h("h3", { text: "Record observation" }));
  form.append(h("p", { class: "small muted", text: "Enter only numbers you actually observed. Leave a field blank if it was not recorded." }));
  const grid = h("div", { class: "campaign-form-grid" });
  grid.append(h("label", { class: "campaign-field span-2" }, [
    "Observed at",
    h("input", { name: "asOf", type: "datetime-local", required: true, disabled }),
  ]));
  for (const [name, label, placeholder] of [
    ["impressions", "Impressions", "0"],
    ["clicks", "Clicks", "0"],
    ["requests", "Requests", "0"],
    ["booked", "Booked", "0"],
  ]) {
    grid.append(h("label", { class: "campaign-field" }, [
      label,
      h("input", { name, type: "number", min: "0", step: "1", inputmode: "numeric", disabled, placeholder }),
    ]));
  }
  form.append(grid);
  const actions = h("div", { class: "campaign-form-actions" });
  actions.append(h("button", {
    type: "submit",
    class: "campaign-btn campaign-btn-primary campaign-btn-small",
    "data-campaign-write": "",
    disabled,
    text: "Record observation",
  }));
  form.append(actions);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    submitCampaignObservation(form);
  });
  return form;
}

function renderResultsSection(panel, ctx) {
  const results = ctx.board?.results ?? { target: null, receipt: null, observations: [], updatedAt: null };
  const receipt = results.receipt ?? null;
  const target = results.target ?? null;
  const observations = Array.isArray(results.observations) ? results.observations : [];
  const disabled = state.busy || isReplay();

  const section = h("section", { class: "campaign-results", "aria-labelledby": "campaign-results-title" });
  const head = h("div", { class: "campaign-section-head" });
  head.append(h("h2", { id: "campaign-results-title", text: "Results" }));
  head.append(h("span", {
    class: "meta",
    text: receipt ? "Published · receipt recorded" : "Preview only · not published",
  }));
  section.append(head);

  if (!receipt) {
    section.append(h("p", { class: "small muted", "data-results-empty": "", text: "Not published yet · no measured data." }));
  } else {
    const published = h("p", { class: "campaign-results-published small" });
    published.append("Published · ");
    published.append(externalLink(receipt.url, receipt.url));
    published.append(` · ${fmtTime(receipt.publishedAt)}`);
    section.append(published);
  }

  const targetLine = targetSummary(target);
  if (targetLine) {
    section.append(h("p", { class: "campaign-results-target small", text: targetLine }));
  }

  if (!receipt) {
    const grid = h("div", { class: "campaign-results-grid" });
    grid.append(buildTargetForm({ disabled }));
    grid.append(buildReceiptForm({ disabled, approved: Boolean(ctx.board?.approval) }));
    section.append(grid);
  } else {
    if (!targetLine) section.append(buildTargetForm({ disabled }));
    const latest = observations.at(-1) ?? null;
    const stats = h("dl", { class: "campaign-results-stats" });
    for (const [key, label] of [["impressions", "Impressions"], ["clicks", "Clicks"], ["requests", "Requests"], ["booked", "Booked"]]) {
      stats.append(h("div", { class: "campaign-results-stat", dataset: { metric: key } }, [
        h("dt", { text: label }),
        h("dd", { text: formatMeasuredCount(latest?.[key]) }),
      ]));
    }
    section.append(stats);
    const verdict = resultsVerdict(results);
    const countLabel = observations.length === 1 ? "1 observation" : `${observations.length} observations`;
    const metaRow = h("div", { class: "campaign-results-verdict" });
    metaRow.append(pill(`Verdict: ${verdict.text}`, verdict.status));
    metaRow.append(h("span", {
      class: "small muted",
      text: latest ? `Latest observation ${fmtTime(latest.asOf)} · ${countLabel}` : `No observations recorded yet · ${countLabel}`,
    }));
    section.append(metaRow);
    section.append(buildObservationForm({ disabled }));
    if (observations.length) {
      const details = h("details", { class: "campaign-results-history" });
      details.append(h("summary", { text: `All observations (${observations.length})` }));
      for (const observation of observations) {
        details.append(h("p", {
          class: "small muted",
          text: `${fmtTime(observation.asOf)} · impressions ${formatMeasuredCount(observation.impressions)} · clicks ${formatMeasuredCount(observation.clicks)} · requests ${formatMeasuredCount(observation.requests)} · booked ${formatMeasuredCount(observation.booked)}`,
        }));
      }
      section.append(details);
    }
  }

  section.append(h("p", {
    class: "small muted campaign-results-note",
    text: "Measured numbers come only from what you record. Blank stays not recorded, never zero. Publishing and sending remain separate.",
  }));
  panel.append(section);
}

function submitCampaignTarget(form) {
  if (!guardWrite()) return;
  const requests = readCountField(form.elements.requests?.value);
  if (requests.empty || requests.invalid) {
    showToast("Enter the target number of requests as a whole number of zero or more.", true);
    return;
  }
  const booked = readCountField(form.elements.booked?.value);
  const days = readCountField(form.elements.days?.value);
  if (booked.invalid || days.invalid) {
    showToast("Target numbers must be whole numbers of zero or more.", true);
    return;
  }
  const payload = { type: "target", requests: requests.value };
  if (!booked.empty) payload.booked = booked.value;
  if (!days.empty) payload.days = days.value;
  void runWrite(
    () => api(`/api/strategies/${state.runId}/campaign-board/results`, "POST", payload),
    "Target saved.",
  );
}

function submitCampaignReceipt(form) {
  if (!guardWrite()) return;
  const channel = String(form.elements.channel?.value ?? "").trim().toLowerCase();
  if (!["x", "linkedin", "instagram", "blog"].includes(channel)) {
    showToast("Choose the channel you posted on.", true);
    return;
  }
  const url = String(form.elements.url?.value ?? "").trim();
  if (!url) {
    showToast("Enter the published post URL.", true);
    return;
  }
  const publishedAt = toIsoFromLocalInput(form.elements.publishedAt?.value);
  if (!publishedAt) {
    showToast("Enter when the post was published.", true);
    return;
  }
  void runWrite(
    () => api(`/api/strategies/${state.runId}/campaign-board/results`, "POST", { type: "receipt", channel, url, publishedAt }),
    "Publication receipt recorded.",
  );
}

function submitCampaignObservation(form) {
  if (!guardWrite()) return;
  const receipt = state.board?.data?.results?.receipt ?? null;
  const asOf = toIsoFromLocalInput(form.elements.asOf?.value);
  if (!asOf) {
    showToast("Enter the observation date and time.", true);
    return;
  }
  if (receipt?.publishedAt && Date.parse(asOf) < Date.parse(receipt.publishedAt)) {
    showToast("The observation time must be after the post time.", true);
    return;
  }
  const payload = { type: "observation", asOf };
  let any = false;
  for (const key of ["impressions", "clicks", "requests", "booked"]) {
    const parsed = readCountField(form.elements[key]?.value);
    if (parsed.invalid) {
      showToast("Measured numbers must be whole numbers of zero or more.", true);
      return;
    }
    if (!parsed.empty) {
      payload[key] = parsed.value;
      any = true;
    }
  }
  if (!any) {
    showToast("Enter at least one measured number.", true);
    return;
  }
  void runWrite(
    () => api(`/api/strategies/${state.runId}/campaign-board/results`, "POST", payload),
    "Observation recorded.",
  );
}

export function canReviewAsset({ board, asset, decision, reason, replay = false }) {
  if (replay) return { ok: false, message: "Replay is read-only. Return to live to review." };
  if (!board) return { ok: false, message: "The campaign board is not available on this server build." };
  if (!asset?.id || !asset?.contentHash) return { ok: false, message: "This asset has no exact current revision to review." };
  if (asset.stale === true || String(asset.reviewStatus ?? "").toLowerCase() === "stale") {
    return { ok: false, message: "This asset is stale. Re-produce the current assets before review." };
  }
  if (decision !== "pass" && decision !== "reject") return { ok: false, message: "Choose pass or reject." };
  const trimmed = String(reason ?? "").trim();
  if (trimmed.length < 20 || trimmed.length > 500) return { ok: false, message: "Provide a specific review reason of 20 to 500 characters." };
  return { ok: true, message: "" };
}

/* ==========================================================================
   Browser-side helpers (never executed in Node tests)
   ========================================================================== */

function h(tag, attrs = {}, children = []) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") el.className = value;
    else if (key === "text") el.textContent = String(value);
    else if (key === "dataset") Object.assign(el.dataset, value);
    else if (key === "on") {
      for (const [eventName, handler] of Object.entries(value)) el.addEventListener(eventName, handler);
    } else if (key === "disabled" || key === "hidden" || key === "checked" || key === "selected" || key === "required" || key === "open" || key === "download") {
      if (value) {
        if (key === "disabled" || key === "checked" || key === "selected" || key === "required" || key === "open") el[key] = true;
        else el.setAttribute(key, "");
      }
    } else if (value === true) el.setAttribute(key, "");
    else el.setAttribute(key, String(value));
  }
  const kids = Array.isArray(children) ? children : [children];
  for (const child of kids) {
    if (child === undefined || child === null || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

function svgEl(tag, attrs = {}, text = null) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    el.setAttribute(key, String(value));
  }
  if (text !== null && text !== undefined) el.textContent = String(text);
  return el;
}

function clear(el) {
  while (el?.firstChild) el.removeChild(el.firstChild);
  return el;
}

function fmtTime(value) {
  if (!value) return "Not recorded";
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return String(value);
  return parsed.toLocaleString([], { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function short(value, length = 10) {
  if (value === null || value === undefined || value === "") return "—";
  const text = String(value);
  return text.length > length ? `${text.slice(0, length)}…` : text;
}

function safeHttpUrl(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.href;
  } catch {
    return null;
  }
}

function externalLink(url, label = null, className = "campaign-link") {
  const href = safeHttpUrl(url);
  if (!href) return h("span", { class: "muted", text: label ?? String(url ?? "") });
  return h("a", {
    class: className,
    href,
    target: "_blank",
    rel: "noopener noreferrer",
    text: label ?? href,
  });
}

function statusLabel(status) {
  const map = {
    done: "Done", active: "Active", wait: "Waiting", blocked: "Blocked",
    missing: "Missing", incomplete: "Incomplete", passed: "Passed", rejected: "Rejected",
    partial: "Partial", draft: "Draft", approved: "Approved", ready: "Ready",
    pending: "Pending", complete: "Complete", running: "Running", stale: "Stale — re-produce",
  };
  return map[status] ?? String(status ?? "Waiting");
}

function pill(text, status = "") {
  return h("span", { class: `campaign-pill ${status ? `is-${status}` : ""}`.trim(), text });
}

function fmtBytes(bytes) {
  if (!Number.isFinite(bytes)) return "Unknown size";
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function sanitizeHexColor(value, fallback) {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
}

export function sanitizeSvg(svgText, doc = typeof document !== "undefined" ? document : null) {
  if (!doc || typeof svgText !== "string" || !svgText.trim()) return null;
  let parsed;
  try {
    const Parser = doc.defaultView?.DOMParser ?? (typeof DOMParser !== "undefined" ? DOMParser : null);
    if (!Parser) return null;
    parsed = new Parser().parseFromString(svgText, "image/svg+xml");
  } catch {
    return null;
  }
  if (!parsed || parsed.getElementsByTagName("parsererror").length) return null;
  const root = parsed.documentElement;
  if (!root || root.nodeName.toLowerCase() !== "svg") return null;
  const rebuild = (node) => {
    const tag = node.nodeName;
    if (!SVG_ALLOWED_TAGS.has(tag)) return null;
    const el = doc.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const attr of Array.from(node.attributes ?? [])) {
      if (isSafeSvgAttrValue(attr.name, attr.value)) el.setAttribute(attr.name, attr.value);
    }
    for (const child of Array.from(node.childNodes ?? [])) {
      if (child.nodeType === 3) {
        el.appendChild(doc.createTextNode(child.textContent ?? ""));
      } else if (child.nodeType === 1) {
        const built = rebuild(child);
        if (built) el.appendChild(built);
      }
    }
    return el;
  };
  return rebuild(root);
}

function renderSvgInto(container, svgText, label) {
  const svg = sanitizeSvg(svgText);
  if (!svg) {
    container.append(h("p", {
      class: "campaign-notice is-danger",
      text: "SVG preview unavailable: the stored markup failed the safe tag/attribute check. Download the exact file instead.",
    }));
    return false;
  }
  if (!svg.getAttribute("aria-label") && !svg.getAttribute("aria-labelledby")) {
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", label);
  }
  svg.setAttribute("focusable", "false");
  container.append(svg);
  return true;
}

function wrapPreviewLines(value, maxChars) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!text) return [];
  const words = text.split(" ");
  const lines = [];
  let line = "";
  for (const word of words) {
    if (!line) { line = word; continue; }
    if ((line + " " + word).length <= maxChars) line += ` ${word}`;
    else { lines.push(line); line = word; }
  }
  if (line) lines.push(line);
  return lines.slice(0, 4);
}

function renderCreativePreviewSvg(option) {
  const palette = option?.palette ?? {};
  const background = sanitizeHexColor(palette.background, "#1B2720");
  const foreground = sanitizeHexColor(palette.foreground, "#F5F2E7");
  const accent = sanitizeHexColor(palette.accent, "#F3A06E");
  const preview = option?.preview ?? {};
  const scale = option?.typography?.scale ?? {};
  const headlineSize = Math.max(24, Math.min(46, Number(scale.headline) || 36));
  const bodySize = Math.max(14, Math.min(22, Number(scale.body) || 16));
  const metaSize = Math.max(11, Math.min(15, Number(scale.meta) || 12));
  const svg = svgEl("svg", {
    viewBox: "0 0 1200 630",
    role: "img",
    "aria-label": `Template preview for ${option?.name ?? "creative direction"}`,
    preserveAspectRatio: "xMidYMid meet",
  });
  svg.append(svgEl("rect", { width: 1200, height: 630, fill: background }));
  svg.append(svgEl("rect", { x: 76, y: 112, width: 1048, height: 8, fill: accent }));
  svg.append(svgEl("text", { x: 76, y: 84, fill: foreground, "font-family": "sans-serif", "font-size": metaSize + 8, "font-weight": 700, "letter-spacing": 3 }, "GROWTH LAB"));
  const lines = wrapPreviewLines(preview.headline ?? option?.name ?? "Campaign direction", 26);
  lines.forEach((line, index) => {
    svg.append(svgEl("text", {
      x: 76, y: 220 + index * (headlineSize + 8), fill: foreground,
      "font-family": "sans-serif", "font-size": headlineSize, "font-weight": 700,
    }, line));
  });
  const audienceLines = wrapPreviewLines(preview.audienceLine ?? "", 44).slice(0, 2);
  audienceLines.forEach((line, index) => {
    svg.append(svgEl("text", {
      x: 76, y: 392 + index * (bodySize + 6), fill: foreground,
      "font-family": "sans-serif", "font-size": bodySize,
    }, line));
  });
  const offerLines = wrapPreviewLines(preview.offerLine ?? "", 54).slice(0, 2);
  offerLines.forEach((line, index) => {
    svg.append(svgEl("text", {
      x: 76, y: 470 + index * (metaSize + 8), fill: foreground,
      "font-family": "sans-serif", "font-size": metaSize + 2, opacity: 0.85,
    }, line));
  });
  svg.append(svgEl("text", {
    x: 76, y: 556, fill: accent,
    "font-family": "sans-serif", "font-size": bodySize + 2, "font-weight": 700,
  }, String(preview.cta ?? "Request access.").slice(0, 52)));
  svg.append(svgEl("text", {
    x: 1124, y: 590, fill: foreground, "text-anchor": "end",
    "font-family": "monospace", "font-size": metaSize, opacity: 0.7,
  }, "TEMPLATE PREVIEW · SAVED TOKENS"));
  return svg;
}

function appendInlineText(container, text) {
  const source = String(text ?? "");
  const pattern = /(\*\*[^*]+\*\*|<https?:\/\/[^>\s]+>|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g;
  let lastIndex = 0;
  let match;
  while ((match = pattern.exec(source)) !== null) {
    if (match.index > lastIndex) container.append(document.createTextNode(source.slice(lastIndex, match.index)));
    const token = match[0];
    if (token.startsWith("**")) {
      container.append(h("strong", { text: token.slice(2, -2) }));
    } else if (token.startsWith("<")) {
      const url = token.slice(1, -1);
      container.append(externalLink(url, url));
    } else {
      const parts = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(token);
      if (parts) container.append(externalLink(parts[2], parts[1]));
      else container.append(document.createTextNode(token));
    }
    lastIndex = match.index + token.length;
  }
  if (lastIndex < source.length) container.append(document.createTextNode(source.slice(lastIndex)));
}

function renderArticleInto(container, text, { paper = false, limit = null } = {}) {
  const blocks = parseArticleBlocks(text);
  const use = limit ? blocks.slice(0, limit) : blocks;
  const wrap = h("div", { class: `campaign-article${paper ? " is-paper" : ""}` });
  if (!use.length) {
    wrap.append(h("p", { class: "muted", text: "No readable article content stored." }));
    container.append(wrap);
    return wrap;
  }
  for (const block of use) {
    if (block.type === "h1" || block.type === "h2" || block.type === "h3") {
      wrap.append(h(block.type, { text: block.text }));
    } else if (block.type === "ul") {
      const ul = h("ul");
      for (const item of block.items) {
        const li = h("li");
        appendInlineText(li, item);
        ul.append(li);
      }
      wrap.append(ul);
    } else if (block.type === "quote") {
      const quote = h("blockquote");
      appendInlineText(quote, block.text);
      wrap.append(quote);
    } else {
      const p = h("p");
      appendInlineText(p, block.text);
      wrap.append(p);
    }
  }
  container.append(wrap);
  return wrap;
}

/* ==========================================================================
   Application state, data loading, replay and write guards
   ========================================================================== */

const STAGE_DEFS = Object.freeze([
  { id: "research", number: "1", rail: "Research", title: "Research Lab", subtitle: "Understand the product and market. Collect evidence before making an offer.", roomId: "research" },
  { id: "strategy", number: "2", rail: "Strategy", title: "Strategy Room", subtitle: "Diagnose the growth bottleneck, compare three approaches and select one exact revision.", roomId: "strategy" },
  { id: "voice", number: "3", rail: "Voice + creative", title: "Voice & Creative Studio", subtitle: "Calibrate a versioned voice profile from authorized founder context and choose one coherent style direction.", roomId: "voice" },
  { id: "production", number: "4", rail: "Production", title: "Production Floor", subtitle: "Real local production jobs for channel copy, Instagram graphic, carousel slides and the readable blog.", roomId: "production" },
  { id: "qa", number: "5", rail: "Editorial & QA", title: "Editorial & QA", subtitle: "Per-item review of exact revisions with reasons. Editing an asset invalidates its approval and the package approval.", roomId: "qa" },
  { id: "approval", number: "6", rail: "Approval", title: "Campaign Review Desk", subtitle: "Final exact package approval. Approval is separate from publication, handoff and spend.", roomId: "review" },
]);

const START_OBJECTIVES = Object.freeze([
  { value: "paying-customers", label: "Paying customers" },
  { value: "validate-demand", label: "Validate demand" },
  { value: "launch-product", label: "Launch product" },
  { value: "founder-authority", label: "Founder authority" },
]);

function freshReplay() {
  return { active: false, loading: false, events: [], latestSeq: 0, visibleSeq: 0, projection: null, error: null };
}

const state = {
  root: null,
  profile: null,
  canvasText: "",
  canvas: null,
  canvasUpdatedAt: null,
  canvasLoaded: false,
  canvasAvailable: true,
  strategies: [],
  runId: null,
  strategy: null,
  execution: null,
  executionAvailable: false,
  board: { available: false, status: null, data: null, error: null },
  events: [],
  replay: freshReplay(),
  mode: "command",
  stage: "research",
  swarmPlaying: false,
  swarmView: { zoom: 1, x: 0, y: 0 },
  swarmManual: false,
  swarmSlide: 0,
  swarmExpanded: null,
  swarmPlan: false,
  swarmPlanData: null,
  swarmArrange: "schedule",
  swarmPlanSlide: 0,
  detailAssetId: null,
  detailGroup: null,
  busy: false,
  loading: true,
  message: null,
  polling: null,
  lastLoadedAt: null,
};

let toastTimer = null;
let resizeTimer = null;

function byId(id) {
  return document.getElementById(id);
}

function isReplay() {
  return Boolean(state.replay.active);
}

function liveBoard() {
  return state.board?.available ? state.board.data : null;
}

function anchorRevision() {
  return state.strategy?.approval?.revision ?? state.strategy?.revision ?? null;
}

function currentContext() {
  if (isReplay()) {
    const projection = state.replay.projection ?? deriveReplayProjection([], 0, state.runId ?? "");
    return {
      replay: true,
      projection,
      strategy: null,
      execution: null,
      board: null,
      boardAvailable: false,
      events: projection.events,
    };
  }
  return {
    replay: false,
    projection: null,
    strategy: state.strategy,
    execution: state.execution,
    board: liveBoard(),
    boardAvailable: Boolean(state.board?.available),
    events: state.events,
  };
}

function showToast(text, isError = false) {
  state.message = { text, error: Boolean(isError) };
  renderToast();
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    state.message = null;
    renderToast();
  }, 7000);
}

function renderToast() {
  const toast = byId("campaign-toast");
  if (!toast) return;
  if (!state.message?.text) {
    toast.hidden = true;
    toast.textContent = "";
    toast.classList.remove("is-error");
    return;
  }
  toast.hidden = false;
  toast.textContent = state.message.text;
  toast.classList.toggle("is-error", Boolean(state.message.error));
}

function guardWrite() {
  if (isReplay()) {
    showToast("Replay is read-only. Return to live to make changes.", true);
    return false;
  }
  return true;
}

async function api(path, method = "GET", payload) {
  const options = { method, headers: { accept: "application/json" } };
  if (payload !== undefined) {
    options.headers["content-type"] = "application/json";
    options.body = JSON.stringify(payload);
  }
  const response = await fetch(path, options);
  const contentType = response.headers.get("content-type") ?? "";
  let data = null;
  if (contentType.includes("application/json")) data = await response.json().catch(() => null);
  else data = await response.text().catch(() => "");
  if (!response.ok) {
    const message = data && typeof data === "object" && data.error ? data.error : `Request failed (${response.status}).`;
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }
  return data;
}

async function fetchOptional(path) {
  try {
    const data = await api(path);
    return { available: true, status: 200, data, error: null };
  } catch (error) {
    return { available: false, status: error.status ?? null, data: null, error: error.message };
  }
}

async function fetchAllEvents(runId, mode) {
  let events = [];
  let cursor = null;
  let latestSeq = 0;
  let readOnly = false;
  for (let page = 0; page < 20; page += 1) {
    const params = new URLSearchParams({ limit: "100" });
    if (mode === "replay") params.set("mode", "replay");
    if (cursor) params.set("cursor", cursor);
    const data = await api(`/api/strategies/${runId}/events?${params.toString()}`);
    readOnly = Boolean(data.readOnly);
    latestSeq = data.latestSeq ?? latestSeq;
    events = events.concat(Array.isArray(data.events) ? data.events : []);
    if (!data.hasMore || !data.nextCursor) break;
    cursor = data.nextCursor;
  }
  events.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  return { events, latestSeq, readOnly };
}

function stopPolling() {
  if (state.polling) {
    clearTimeout(state.polling);
    state.polling = null;
  }
}

function schedulePolling() {
  stopPolling();
  if (isReplay() || !state.runId || state.strategy?.status !== "running") return;
  state.polling = setTimeout(async () => {
    state.polling = null;
    if (isReplay() || !state.runId) return;
    try {
      await refreshCurrentRun({ silent: true });
      renderAll();
    } catch {
      // Polling is best-effort read-only observation; keep the last good state.
    }
    schedulePolling();
  }, 2000);
}

async function loadWorkspace() {
  try {
    const data = await api("/api/workspace");
    state.profile = data?.profile ?? null;
  } catch {
    state.profile = null;
  }
  await loadFounderCanvas();
}

async function loadFounderCanvas() {
  try {
    const data = await api("/api/canvas");
    state.canvasText = typeof data?.text === "string" ? data.text : "";
    state.canvas = data?.canvas ?? null;
    state.canvasUpdatedAt = data?.updatedAt ?? null;
    state.canvasAvailable = true;
  } catch {
    state.canvasAvailable = false;
    state.canvasText = "";
    state.canvas = null;
    state.canvasUpdatedAt = null;
  } finally {
    state.canvasLoaded = true;
  }
}

async function loadStrategies() {
  try {
    const data = await api("/api/strategies");
    state.strategies = Array.isArray(data) ? data : [];
  } catch {
    state.strategies = [];
  }
}

async function refreshCurrentRun({ silent = false } = {}) {
  const runId = state.runId;
  if (!runId) return;
  const [strategy, execution, board, eventPage] = await Promise.all([
    api(`/api/strategies/${runId}`),
    fetchOptional(`/api/strategies/${runId}/execution`),
    fetchOptional(`/api/strategies/${runId}/campaign-board`),
    fetchAllEvents(runId, "live").catch(() => ({ events: [], latestSeq: 0 })),
  ]);
  if (state.runId !== runId) return;
  state.strategy = strategy;
  state.executionAvailable = execution.available;
  state.execution = execution.available ? execution.data : null;
  state.board = { available: board.available, status: board.status, data: board.data, error: board.error };
  let events = eventPage.events;
  if (!events.length && Array.isArray(strategy?.events)) {
    events = strategy.events.map((event, index) => normalizeEvent(event, index));
  }
  state.events = events;
  state.lastLoadedAt = new Date().toISOString();
  if (!silent) schedulePolling();
  else schedulePolling();
}

async function loadRun(id) {
  if (!id) {
    state.runId = null;
    state.strategy = null;
    state.execution = null;
    state.board = { available: false, status: null, data: null, error: null };
    state.events = [];
    state.replay = freshReplay();
    state.detailAssetId = null;
    state.detailGroup = null;
    state.loading = false;
    stopPolling();
    renderAll();
    return;
  }
  state.loading = true;
  state.runId = id;
  state.swarmSlide = 0;
  state.swarmExpanded = null;
  pauseSwarmRun();
  state.replay = freshReplay();
  state.detailAssetId = null;
  state.detailGroup = null;
  stopPolling();
  const target = `/campaign?run=${encodeURIComponent(id)}`;
  if (`${location.pathname}${location.search}` !== target) {
    history.replaceState(null, "", target);
  }
  renderAll();
  try {
    await refreshCurrentRun({ silent: true });
    state.loading = false;
    renderAll();
  } catch (error) {
    state.loading = false;
    state.strategy = null;
    state.execution = null;
    state.board = { available: false, status: error.status ?? null, data: null, error: error.message };
    state.events = [];
    showToast(error.message || "The run could not be loaded.", true);
    renderAll();
  }
}

async function selectRun(id) {
  if (!id) return;
  if (isReplay()) state.replay = freshReplay();
  state.stage = "research";
  state.mode = "command";
  await loadRun(id);
}

async function enterReplay() {
  if (!state.runId) {
    showToast("Select a campaign run before replaying recorded events.", true);
    return;
  }
  stopPolling();
  state.replay.loading = true;
  renderAll();
  try {
    const page = await fetchAllEvents(state.runId, "replay");
    const latestSeq = page.latestSeq || page.events.reduce((max, event) => Math.max(max, event.seq ?? 0), 0);
    const visibleSeq = latestSeq > 0 ? 1 : 0;
    state.replay = {
      active: true,
      loading: false,
      events: page.events,
      latestSeq,
      visibleSeq,
      projection: deriveReplayProjection(page.events, visibleSeq, state.runId),
      error: null,
    };
    state.detailAssetId = null;
    state.detailGroup = null;
    renderAll();
    showToast("Replay is read-only. Use Previous/Next or Return to live.");
  } catch (error) {
    state.replay.loading = false;
    showToast(error.message || "Replay could not be loaded.", true);
    renderAll();
  }
}

async function exitReplay() {
  if (!isReplay()) return;
  pauseSwarmRun();
  state.swarmManual = false;
  state.swarmView = { zoom: 1, x: 0, y: 0 };
  state.replay = freshReplay();
  state.detailAssetId = null;
  state.detailGroup = null;
  await refreshCurrentRun({ silent: true });
  renderAll();
  showToast("Returned to live. Current artifacts and actions are available.");
}

function setReplaySeq(seq) {
  if (!isReplay()) return;
  const latest = state.replay.latestSeq || 0;
  const clamped = Math.max(latest > 0 ? 1 : 0, Math.min(Number(seq) || 0, latest));
  state.replay.visibleSeq = clamped;
  state.replay.projection = deriveReplayProjection(state.replay.events, clamped, state.runId);
  renderAll();
}

async function runWrite(action, successMessage, { refreshList = false, customRefresh = null } = {}) {
  if (!guardWrite()) return null;
  if (state.busy) return null;
  state.busy = true;
  renderAll();
  try {
    const result = await action();
    if (refreshList) await loadStrategies();
    if (customRefresh) await customRefresh(result);
    else await refreshCurrentRun({ silent: true });
    state.busy = false;
    if (successMessage) showToast(typeof successMessage === "function" ? successMessage(result) : successMessage);
    renderAll();
    return result;
  } catch (error) {
    state.busy = false;
    showToast(error.message || "The request failed.", true);
    renderAll();
    return null;
  }
}

async function startStrategyFromForm(form) {
  if (!guardWrite()) return;
  if (state.busy) return;
  let payload;
  try {
    payload = buildStartStrategyPayload({
      objective: form.elements.objective?.value,
      note: form.elements.note?.value,
      offer: form.elements.offer?.value,
      cta: form.elements.cta?.value,
      sources: form.elements.sources?.value,
    });
  } catch (error) {
    showToast(error.message, true);
    return;
  }
  state.busy = true;
  renderAll();
  try {
    const created = await api("/api/strategies", "POST", payload);
    await loadStrategies();
    state.runId = created.id;
    state.mode = "command";
    state.stage = "research";
    state.detailAssetId = null;
    state.detailGroup = null;
    state.replay = freshReplay();
    history.replaceState(null, "", `/campaign?run=${encodeURIComponent(created.id)}`);
    await refreshCurrentRun({ silent: true });
    state.busy = false;
    showToast(`Strategy run ${short(created.id)} started. Polling is read-only; no duplicate work is started.`);
    renderAll();
  } catch (error) {
    state.busy = false;
    showToast(error.message || "The strategy could not be started.", true);
    renderAll();
  }
}

async function challengeStrategy() {
  const revision = anchorRevision();
  if (!revision) return showToast("The strategy revision is not available yet.", true);
  await runWrite(
    () => api(`/api/strategies/${state.runId}/execution/challenge`, "POST", { revision }),
    "Independent challenge recorded without rewriting approval or history.",
  );
}

async function selectConcept(conceptId) {
  const revision = state.strategy?.revision;
  if (!revision) return showToast("The strategy revision is not available yet.", true);
  await runWrite(
    () => api(`/api/strategies/${state.runId}/select`, "POST", { revision, conceptId }),
    "Strategy selected for this revision.",
  );
}

async function approveStrategyRevision() {
  const revision = state.strategy?.revision;
  if (!revision) return showToast("The strategy revision is not available yet.", true);
  await runWrite(
    () => api(`/api/strategies/${state.runId}/approve`, "POST", { revision }),
    "Strategy approved; linked campaign created. Classic review remains the authority for drafts.",
    { refreshList: true },
  );
}

async function saveVoice({ guidance, example, authorized }) {
  if (!state.board?.available) {
    showToast("The campaign-board voice endpoint is unavailable on this server build.", true);
    return;
  }
  const payload = { guidance: String(guidance ?? "").trim() };
  const trimmedExample = String(example ?? "").trim();
  if (trimmedExample) {
    if (!authorized) {
      showToast("Confirm you are authorized to use this founder example.", true);
      return;
    }
    payload.example = trimmedExample;
    payload.authorized = true;
  }
  await runWrite(
    () => api(`/api/strategies/${state.runId}/campaign-board/voice`, "POST", payload),
    "Voice profile saved as a new version.",
  );
}

async function generateCreative(preset) {
  const revision = anchorRevision();
  if (!revision) return showToast("Approve the strategy first.", true);
  const payload = { revision };
  if (preset) payload.preset = preset;
  await runWrite(
    () => api(`/api/strategies/${state.runId}/execution/creative-options`, "POST", payload),
    "Three distinct creative directions ready as template previews.",
  );
}

async function rerollCreative(feedback, preset) {
  const revision = anchorRevision();
  if (!revision) return showToast("Approve the strategy first.", true);
  const trimmed = String(feedback ?? "").trim();
  if (!trimmed) {
    showToast("Describe the feedback before rerolling.", true);
    return;
  }
  const payload = { revision, feedback: trimmed };
  if (preset) payload.preset = preset;
  await runWrite(
    () => api(`/api/strategies/${state.runId}/execution/creative-options/reroll`, "POST", payload),
    "Three new creative directions ready; prior generations remain immutable.",
  );
}

async function selectCreative(option, generation) {
  const revision = anchorRevision();
  if (!revision || !generation || !option) return;
  await runWrite(
    () => api(`/api/strategies/${state.runId}/execution/creative-select`, "POST", {
      revision,
      generationId: generation.id ?? generation.generationId,
      optionId: option.id,
      creativeRevision: generation.revision,
    }),
    "Creative direction selected and bound to the approved strategy revision.",
  );
}

async function produceAssets() {
  const revision = anchorRevision();
  const creativeRevision = state.execution?.creative?.selected?.creativeRevision;
  if (!revision) return showToast("Approve the strategy first.", true);
  if (!creativeRevision) return showToast("Select a creative direction before producing assets.", true);
  await runWrite(
    async () => {
      const payload = { revision, creativeRevision };
      if (state.board?.available) {
        try {
          return await api(`/api/strategies/${state.runId}/campaign-board/produce`, "POST", payload);
        } catch (error) {
          if (error.status !== 404) throw error;
        }
      }
      const result = await api(`/api/strategies/${state.runId}/execution/produce`, "POST", payload);
      result.__fallback = true;
      return result;
    },
    (result) => result?.__fallback
      ? "Existing execution package produced. Campaign-board production (Instagram caption + carousel) is unavailable on this server build."
      : "Campaign assets produced. Review exact revisions in Review.",
  );
}

async function saveAssetEdit(asset, text) {
  if (!asset) return;
  const value = String(text ?? "");
  if (!value.trim()) {
    showToast("Enter the revised asset text before saving.", true);
    return;
  }
  await runWrite(
    async () => {
      if (state.board?.available && asset.source === "campaign-board") {
        return api(`/api/strategies/${state.runId}/campaign-board/edit`, "POST", {
          packageRevision: state.board.data.packageRevision,
          artifactId: asset.id,
          contentHash: asset.contentHash,
          content: value,
        });
      }
      const pkg = state.execution?.package;
      if (!pkg) throw new Error("No execution package is available to edit.");
      if (asset.kind === "article") {
        return api(`/api/strategies/${state.runId}/execution/article`, "POST", {
          revision: anchorRevision(),
          packageRevision: pkg.revision,
          content: value,
        });
      }
      if ((asset.kind === "social-x" || asset.kind === "social-linkedin") && asset.variantId) {
        return api(`/api/variants/${asset.variantId}`, "PATCH", {
          revision: asset.revision,
          hook: value,
        });
      }
      throw new Error("Editing this asset requires the campaign-board endpoint (unavailable on this server build).");
    },
    "Asset revised. Its previous approval and the package approval are invalidated.",
  );
}

async function reviewAsset(asset, decision, reason) {
  const board = state.board?.available ? state.board.data : null;
  const check = canReviewAsset({ board, asset, decision, reason, replay: isReplay() });
  if (!check.ok) {
    showToast(check.message, true);
    return;
  }
  await runWrite(
    () => api(`/api/strategies/${state.runId}/campaign-board/review`, "POST", {
      packageRevision: board.packageRevision,
      artifactId: asset.id,
      contentHash: asset.contentHash,
      decision,
      reason: String(reason).trim(),
    }),
    decision === "pass" ? "Exact revision passed review." : "Exact revision rejected; only this asset returns to its owner.",
  );
}

async function reviewExecutionPackage(decision, reason) {
  const pkg = state.execution?.package;
  if (!pkg) return showToast("No execution package is available to review.", true);
  const trimmed = String(reason ?? "").trim();
  if (trimmed.length < 20 || trimmed.length > 500) {
    showToast("Provide a specific review reason of 20 to 500 characters.", true);
    return;
  }
  await runWrite(
    () => api(`/api/strategies/${state.runId}/execution/review`, "POST", {
      revision: anchorRevision(),
      packageRevision: pkg.revision,
      decision,
      reason: trimmed,
    }),
    decision === "pass" ? "Current execution package passed review (existing package-level review)." : "Current execution package rejected; revise affected outputs and re-review.",
  );
}

async function approvePackage() {
  const board = state.board?.available ? state.board.data : null;
  if (!canFinalApprove(board)) {
    showToast("Final approval is only available when the backend reports the exact package ready and unapproved.", true);
    return;
  }
  await runWrite(
    () => api(`/api/strategies/${state.runId}/campaign-board/approve`, "POST", {
      packageRevision: board.packageRevision,
      confirm: true,
    }),
    "Exact campaign package approved. Publishing, handoff and spending remain separate.",
    { refreshList: true },
  );
}

/* ==========================================================================
   Persistent chrome + Command mode
   ========================================================================== */

function internalLink(href, label, className = "campaign-link") {
  return h("a", { class: className, href, text: label });
}

function setMode(mode) {
  if (!CAMPAIGN_VIEWS.includes(mode)) return;
  state.mode = mode;
  if (mode !== "review") {
    state.detailAssetId = null;
    state.detailGroup = null;
  }
  renderAll();
}

function goToStage(stageId, { preferReview = false } = {}) {
  if (!STAGE_DEFS.some((stage) => stage.id === stageId)) return;
  state.stage = stageId;
  if (stageId === "approval") state.mode = preferReview || state.mode === "review" ? "review" : "focus";
  else state.mode = "focus";
  state.detailAssetId = null;
  state.detailGroup = null;
  renderAll();
}

function renderHeader() {
  const ctx = currentContext();
  const status = deriveCampaignStatus({
    replay: ctx.replay,
    strategy: ctx.strategy,
    board: ctx.board,
    execution: ctx.execution,
    replayProjection: ctx.projection,
  });
  const badge = byId("campaign-status-badge");
  if (badge) {
    badge.textContent = status;
    badge.dataset.status = status;
  }
  const replayStatus = byId("campaign-replay-status");
  const replayToggle = byId("campaign-replay-toggle");
  const returnLive = byId("campaign-return-live");
  const replayBar = byId("campaign-replay-bar");
  if (ctx.replay) {
    const rp = ctx.projection;
    replayStatus.hidden = false;
    replayStatus.textContent = `REPLAY · read-only · event ${rp.visibleSeq} of ${rp.latestSeq}`;
    replayToggle.hidden = true;
    returnLive.hidden = false;
    replayBar.hidden = false;
    const range = byId("campaign-replay-range");
    range.max = String(Math.max(1, rp.latestSeq));
    range.value = String(Math.max(1, rp.visibleSeq));
    range.disabled = rp.latestSeq <= 1;
    byId("campaign-replay-count").textContent = `Event ${rp.visibleSeq} of ${rp.latestSeq}`;
    byId("campaign-replay-prev").disabled = rp.visibleSeq <= 1;
    byId("campaign-replay-next").disabled = rp.visibleSeq >= rp.latestSeq;
  } else {
    replayStatus.hidden = true;
    replayStatus.textContent = "";
    replayToggle.hidden = !state.runId;
    replayToggle.disabled = !state.runId || state.replay.loading;
    replayToggle.textContent = state.replay.loading ? "Loading replay…" : "Replay history";
    returnLive.hidden = true;
    replayBar.hidden = true;
  }
  for (const mode of CAMPAIGN_VIEWS) {
    const tab = byId(`campaign-tab-${mode}`);
    const panel = byId(`campaign-panel-${mode}`);
    if (!tab || !panel) continue;
    const selected = state.mode === mode;
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
    panel.hidden = !selected;
  }
}

function renderRunbar() {
  const el = byId("campaign-runbar");
  if (!el) return;
  clear(el);
  const options = [...state.strategies];
  if (state.runId && !options.some((item) => item.id === state.runId)) {
    options.unshift({
      id: state.runId,
      status: state.strategy?.status ?? "unknown",
      objective: state.strategy?.objective,
      createdAt: state.strategy?.createdAt,
    });
  }
  const label = h("label", {}, ["Campaign run"]);
  const select = h("select", { "aria-label": "Select campaign run" });
  if (!options.length) {
    select.append(h("option", { value: "", text: "No runs yet" }));
    select.disabled = true;
  } else {
    if (!state.runId) select.append(h("option", { value: "", text: "Select a run…" }));
    for (const run of options) {
      const objectiveLabel = run.objective?.label ?? run.objective ?? "Run";
      const created = run.createdAt ? fmtTime(run.createdAt) : "time not recorded";
      select.append(h("option", {
        value: run.id,
        selected: run.id === state.runId,
        text: `${short(run.id, 8)} · ${objectiveLabel} · ${run.status ?? "unknown"} · ${created}`,
      }));
    }
    select.addEventListener("change", () => {
      if (select.value) void selectRun(select.value);
    });
  }
  label.append(select);
  el.append(label);

  const meta = h("span", { class: "campaign-run-meta" });
  if (state.runId) {
    meta.append(h("span", {}, ["Run ", h("code", { text: state.runId })]));
    if (isReplay()) {
      meta.append(h("span", { text: `Replay · event ${state.replay.visibleSeq} of ${state.replay.latestSeq}` }));
    } else if (state.strategy) {
      meta.append(h("span", { text: `Status ${state.strategy.status}${state.strategy.tentative ? " (tentative)" : ""}` }));
      meta.append(h("span", { text: `Updated ${fmtTime(state.strategy.updatedAt)}` }));
      if (state.strategy.revision) meta.append(h("span", {}, ["Revision ", h("code", { text: short(state.strategy.revision, 12) })]));
      if (state.strategy.approval?.campaignId) meta.append(h("span", {}, ["Campaign ", h("code", { text: short(state.strategy.approval.campaignId, 8) })]));
    }
  } else {
    meta.append(h("span", { text: "No run selected" }));
  }
  el.append(meta);
  el.append(h("span", { class: "spacer" }));
  const refresh = h("button", {
    type: "button",
    class: "campaign-btn campaign-btn-small",
    text: "Refresh run",
    disabled: !state.runId || state.busy || isReplay(),
  });
  refresh.addEventListener("click", async () => {
    if (!state.runId) return;
    await refreshCurrentRun({ silent: true });
    renderAll();
    showToast("Reloaded read-only run data.");
  });
  el.append(refresh);
  el.append(internalLink("/factory", "Classic Growth Factory →"));
  const reviewHref = state.strategy?.approval?.reviewUrl ?? "/#review";
  el.append(internalLink(reviewHref, "Classic review queue →"));
}

function renderRoleRail() {
  const el = byId("campaign-role-rail");
  if (!el) return;
  clear(el);
  const ctx = currentContext();
  const roles = deriveRoleRail({
    strategy: ctx.strategy,
    execution: ctx.execution,
    board: ctx.board,
    replayProjection: ctx.projection,
    replay: ctx.replay,
  });
  for (const role of roles) {
    const stageTitle = STAGE_DEFS.find((stage) => stage.id === role.stage)?.title ?? role.stage;
    const button = h("button", {
      type: "button",
      class: `campaign-role ${role.familyClass}${role.status === "active" ? " is-active" : ""}${role.status === "blocked" ? " is-blocked" : ""}`,
      dataset: { role: role.id },
      "aria-label": `${role.name}, ${role.family}, ${role.status}. Inspect ${stageTitle}.`,
    }, [
      h("span", { class: "campaign-role-avatar", "aria-hidden": "true", text: role.initial }),
      h("span", { class: "campaign-role-text" }, [
        h("strong", { class: "campaign-role-name", text: role.name }),
        h("span", { text: `${role.family} · ${role.status}` }),
        h("span", { text: role.detail }),
      ]),
    ]);
    button.addEventListener("click", () => goToStage(role.stage));
    el.append(button);
  }
}

function renderStartPanel() {
  const el = byId("campaign-start");
  if (!el) return;
  clear(el);
  if (isReplay()) {
    el.append(h("div", { class: "campaign-notice is-warn" }, [
      h("strong", { text: "Replay is read-only. " }),
      "Return to live to start or change a campaign run.",
    ]));
    return;
  }
  const running = state.strategies.some((run) => run.status === "running");
  const profile = state.profile;
  const details = h("details", { open: !state.runId });
  details.append(h("summary", { text: state.runId ? "Start a new strategy run" : "Start a strategy run" }));
  const body = h("div", { class: "campaign-start-body" });
  if (profile?.confirmed || profile?.confirmedAt) {
    body.append(h("p", {
      class: "muted small",
      text: `Uses your existing confirmed profile (${profile.product ?? "product"}) and the existing /api/strategies endpoint. Deterministic and offline; no model calls, spend or duplicate pipeline.`,
    }));
    if (running) {
      body.append(h("div", { class: "campaign-notice is-warn", text: "One active research run is allowed at a time. Wait for it to finish or cancel it in the classic flow." }));
    }
    const form = h("form", { id: "campaign-start-form" });
    const grid = h("div", { class: "campaign-form-grid" });
    const objectiveField = h("label", { class: "campaign-field" }, ["Commercial objective"]);
    const select = h("select", { name: "objective", required: true });
    for (const objective of START_OBJECTIVES) select.append(h("option", { value: objective.value, text: objective.label }));
    objectiveField.append(select);
    grid.append(objectiveField);
    grid.append(h("label", { class: "campaign-field" }, [
      "Call to action",
      h("input", { name: "cta", required: true, maxlength: 48, placeholder: "Request beta access." }),
    ]));
    grid.append(h("label", { class: "campaign-field span-2" }, [
      "Founder note",
      h("textarea", { name: "note", required: true, maxlength: 3500, rows: 4, placeholder: "What did you notice while building or talking to customers?" }),
    ]));
    grid.append(h("label", { class: "campaign-field" }, [
      "Offer (optional)",
      h("input", { name: "offer", maxlength: 240, placeholder: "What are you offering, and at what stage?" }),
    ]));
    grid.append(h("label", { class: "campaign-field" }, [
      "Explicit public source URLs (one per line, up to 5)",
      h("textarea", { name: "sources", rows: 3, placeholder: "https://docs.fireworks.ai/nexus/quickstart" }),
    ]));
    form.append(grid);
    form.append(h("p", { class: "muted small", text: "Only explicit allowlisted public HTTPS URLs are fetched server-side. The browser never fetches them. No search, cookies, secrets or spend." }));
    const actions = h("div", { class: "campaign-form-actions" });
    actions.append(h("button", {
      type: "submit",
      class: "campaign-btn campaign-btn-primary",
      "data-campaign-write": "",
      disabled: state.busy || running,
      text: state.busy ? "Starting…" : "Start strategy",
    }));
    actions.append(internalLink("/factory#start", "Open classic Growth Factory start →"));
    form.append(actions);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void startStrategyFromForm(form);
    });
    body.append(form);
  } else {
    body.append(h("div", { class: "campaign-notice is-warn" }, [
      h("strong", { text: "No confirmed profile saved yet. " }),
      "Save a confirmed profile in the classic workspace before starting a run here, or use the classic start flow.",
    ]));
    const actions = h("div", { class: "campaign-form-actions" });
    actions.append(h("a", { class: "campaign-btn campaign-btn-primary", href: "/#profile", text: "Confirm profile in classic workspace" }));
    actions.append(internalLink("/factory#start", "Open classic Growth Factory start →"));
    body.append(actions);
  }
  details.append(body);
  el.append(details);
}

function drawRoomConnectors() {
  const roomsEl = byId("campaign-rooms");
  if (!roomsEl) return;
  const existing = roomsEl.querySelector(".campaign-flow-svg");
  if (existing) existing.remove();
  if (typeof window === "undefined" || window.matchMedia?.("(max-width: 1023px)").matches) return;
  const cards = Array.from(roomsEl.querySelectorAll(".campaign-room"));
  if (cards.length < 6) return;
  const wrapRect = roomsEl.getBoundingClientRect();
  if (wrapRect.width < 10) return;
  const rects = cards.map((card) => card.getBoundingClientRect());
  const sameRow = Math.abs(rects[0].top - rects[1].top) < 4 && Math.abs(rects[1].top - rects[2].top) < 4;
  if (!sameRow) return;
  const svg = svgEl("svg", {
    class: "campaign-flow-svg",
    "aria-hidden": "true",
    viewBox: `0 0 ${Math.round(wrapRect.width)} ${Math.round(wrapRect.height)}`,
    width: Math.round(wrapRect.width),
    height: Math.round(wrapRect.height),
  });
  const rel = (rect) => ({
    left: rect.left - wrapRect.left,
    right: rect.right - wrapRect.left,
    top: rect.top - wrapRect.top,
    bottom: rect.bottom - wrapRect.top,
    midY: rect.top - wrapRect.top + rect.height / 2,
    midX: rect.left - wrapRect.left + rect.width / 2,
  });
  const r = rects.map(rel);
  const addArrow = (d, endX, endY, direction) => {
    svg.append(svgEl("path", { d }));
    const s = 5;
    if (direction === "right") svg.append(svgEl("path", { d: `M${endX - s} ${endY - s} L${endX} ${endY} L${endX - s} ${endY + s}` }));
    if (direction === "down") svg.append(svgEl("path", { d: `M${endX - s} ${endY - s} L${endX} ${endY} L${endX + s} ${endY - s}` }));
  };
  const gap = 10;
  addArrow(`M${r[0].right + 2} ${r[0].midY} H${r[1].left - gap}`, r[1].left - gap, r[0].midY, "right");
  addArrow(`M${r[1].right + 2} ${r[1].midY} H${r[2].left - gap}`, r[2].left - gap, r[1].midY, "right");
  const rowGapMid = (r[2].bottom + r[3].top) / 2;
  addArrow(`M${r[2].midX} ${r[2].bottom + 2} V${rowGapMid} H${r[3].midX} V${r[3].top - gap}`, r[3].midX, r[3].top - gap, "down");
  addArrow(`M${r[3].right + 2} ${r[3].midY} H${r[4].left - gap}`, r[4].left - gap, r[3].midY, "right");
  addArrow(`M${r[4].right + 2} ${r[4].midY} H${r[5].left - gap}`, r[5].left - gap, r[4].midY, "right");
  roomsEl.append(svg);
}

function renderRooms() {
  const el = byId("campaign-rooms");
  if (!el) return;
  clear(el);
  const ctx = currentContext();
  const rooms = deriveRoomStates({
    strategy: ctx.strategy,
    execution: ctx.execution,
    board: ctx.board,
    replayProjection: ctx.projection,
    replay: ctx.replay,
  });
  const meta = byId("campaign-rooms-meta");
  if (meta) {
    meta.textContent = ctx.replay
      ? `Replay · observed state at event ${ctx.projection.visibleSeq} of ${ctx.projection.latestSeq}`
      : "Six grouped role workspaces · one run";
  }
  for (const room of rooms) {
    const article = h("article", {
      class: `campaign-room${room.status === "active" ? " is-active" : ""}${room.status === "blocked" ? " is-blocked" : ""}`,
      dataset: { room: room.id, status: room.status },
    });
    const open = h("button", {
      type: "button",
      class: "campaign-room-open",
      "aria-label": `${room.title}, ${statusLabel(room.status)}. ${room.outputLabel}: ${room.outputDetail}. Open ${room.stage === "approval" ? "Review" : "Focus"}.`,
    });
    open.addEventListener("click", () => goToStage(room.stage, { preferReview: room.stage === "approval" }));
    article.append(open);
    const inner = h("div", { class: "campaign-room-inner" });
    inner.append(h("div", { class: "campaign-room-head" }, [
      h("div", { class: "campaign-room-title" }, [
        h("span", { class: "campaign-room-number", text: room.number }),
        h("h3", { text: room.title }),
      ]),
      pill(statusLabel(room.status), room.status),
    ]));
    const roles = h("div", { class: "campaign-room-roles" });
    for (const role of room.roles) {
      roles.append(h("div", { class: "campaign-room-role" }, [
        h("span", { class: `dot role-${role.family}` }),
        h("div", {}, [
          h("strong", { text: role.name }),
          h("span", { text: role.detail }),
        ]),
      ]));
    }
    inner.append(roles);
    inner.append(h("div", { class: "campaign-room-output" }, [
      h("strong", { text: room.outputLabel }),
      h("small", { text: room.outputDetail }),
    ]));
    article.append(inner);
    el.append(article);
  }
  drawRoomConnectors();
}

function renderDeliverableStrip() {
  const el = byId("campaign-deliverable-strip");
  if (!el) return;
  const meta = byId("campaign-deliverables-meta");
  clear(el);
  const ctx = currentContext();
  if (ctx.replay) {
    if (meta) meta.textContent = "Hidden during replay — Return to live to inspect current artifacts";
    for (const def of ASSET_GROUP_DEFS) {
      el.append(h("div", { class: "campaign-deliverable" }, [
        h("div", { class: "campaign-deliverable-head" }, [h("strong", { text: def.label }), pill("Replay", "partial")]),
        h("div", { class: "campaign-deliverable-preview" }, [
          h("p", { class: "muted small", text: "Live-tail artifact content is hidden in replay. Only recorded events up to the cursor are shown." }),
        ]),
        h("div", { class: "campaign-deliverable-foot" }, [h("span", { text: "Read-only" })]),
      ]));
    }
    return;
  }
  const groups = deriveAssetGroups({ board: ctx.board, execution: ctx.execution });
  if (meta) {
    const present = groups.filter((group) => group.status !== "missing").length;
    const passed = groups.filter((group) => group.status === "passed" || group.status === "approved").length;
    meta.textContent = `${present} of 5 channel deliverables present · ${passed} reviewed${ctx.boardAvailable ? "" : " · campaign-board unavailable"}`;
  }
  for (const group of groups) {
    const primary = group.assets[0] ?? null;
    const card = h("button", { type: "button", class: "campaign-deliverable", dataset: { group: group.key } });
    card.append(h("div", { class: "campaign-deliverable-head" }, [
      h("strong", { text: group.label }),
      pill(statusLabel(group.status), group.status),
    ]));
    const nativeNode = group.status === "missing" ? null : platformPreviewNode(group, ctx, { slideIndex: state.carouselIndex ?? 0, compact: true });
    const preview = h("div", { class: `campaign-deliverable-preview${nativeNode ? " has-native" : ""}` });
    if (group.status === "missing") {
      preview.append(h("p", { class: "muted small", text: group.summary }));
    } else if (nativeNode) {
      preview.append(nativeNode);
    } else {
      preview.append(h("p", { text: assetPrimaryText(primary) }));
    }
    card.append(preview);
    card.append(h("div", { class: "campaign-deliverable-foot" }, [
      h("span", { text: primary ? `v${primary.revision ?? "1"} · ${short(primary.contentHash, 8)}` : "Not produced" }),
      h("span", { text: group.status === "missing" ? "Open production →" : "Open in Review →" }),
    ]));
    card.addEventListener("click", () => {
      if (group.status === "missing" || !primary) {
        goToStage("production");
      } else {
        openReviewDetail(group, primary);
      }
    });
    el.append(card);
  }
}

function firstChars(value, max = 60) {
  const clean = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return "";
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

function ensureFounderCanvasSection() {
  let section = byId("campaign-founder-canvas-section");
  if (section) return section;
  const commandPanel = byId("campaign-panel-command");
  if (!commandPanel) return null;
  section = h("section", {
    id: "campaign-founder-canvas-section",
    "aria-labelledby": "campaign-founder-canvas-title",
  });
  section.append(h("div", { class: "campaign-section-head" }, [
    h("h2", { id: "campaign-founder-canvas-title", text: "Founder Canvas" }),
    h("span", { class: "meta", id: "campaign-founder-canvas-meta", text: "Nine founder-only GTM answers" }),
  ]));
  section.append(h("div", { id: "campaign-founder-canvas", class: "campaign-canvas" }));
  const deliverablesTitle = byId("campaign-deliverables-title");
  const deliverablesSection = deliverablesTitle?.closest("section") ?? null;
  if (deliverablesSection?.parentNode === commandPanel) commandPanel.insertBefore(section, deliverablesSection);
  else commandPanel.append(section);
  return section;
}

function renderFounderCanvas() {
  const section = ensureFounderCanvasSection();
  const el = byId("campaign-founder-canvas");
  if (!section || !el) return;
  const meta = byId("campaign-founder-canvas-meta");
  const active = typeof document !== "undefined" ? document.activeElement : null;
  const hadFocus = active?.id === "campaign-canvas-text";
  const selStart = hadFocus ? active.selectionStart : null;
  const selEnd = hadFocus ? active.selectionEnd : null;

  clear(el);
  if (meta) {
    if (!state.canvasLoaded) meta.textContent = "Loading";
    else if (!state.canvasAvailable) meta.textContent = "Unavailable on this build";
    else if (state.canvas) {
      const missingCount = Array.isArray(state.canvas.missing) ? state.canvas.missing.length : 0;
      meta.textContent = `${state.canvas.wordCount ?? 0} words · ${missingCount ? `${missingCount} missing` : "all 9 blocks present"}`;
    } else meta.textContent = "Nine founder-only GTM answers";
  }

  if (!state.canvasLoaded) {
    el.append(h("p", { class: "muted small", text: "Loading Founder Canvas…" }));
    return;
  }
  if (!state.canvasAvailable) {
    el.append(h("div", { class: "campaign-notice is-warn" }, [
      h("strong", { text: "Founder Canvas unavailable. " }),
      "This server build does not expose /api/canvas.",
    ]));
    return;
  }

  const panel = h("div", { class: "campaign-canvas-panel" });
  const field = h("div", { class: "campaign-field" });
  field.append(h("label", { for: "campaign-canvas-text", text: "Founder GTM Canvas" }));
  const textarea = h("textarea", {
    id: "campaign-canvas-text",
    name: "canvas",
    rows: 10,
    maxlength: 20000,
    disabled: state.busy || isReplay(),
    placeholder: "Paste the nine Founder GTM Canvas blocks. Use headings like 'The belief', 'The buyer', ... 'The experiment'.",
  });
  textarea.value = state.canvasText ?? "";
  textarea.addEventListener("input", () => {
    state.canvasText = textarea.value;
  });
  field.append(textarea);
  field.append(h("span", { class: "hint", text: "Nine blocks: The belief, The buyer, The alternative, The proof, The wedge, The offer, Voice & boundaries, Channels & cadence, The experiment." }));
  panel.append(field);

  const actions = h("div", { class: "campaign-form-actions" });
  const saveBtn = h("button", {
    type: "button",
    class: "campaign-btn campaign-btn-primary",
    "data-campaign-write": "",
    disabled: state.busy || isReplay(),
    text: state.busy ? "Saving…" : "Save canvas",
  });
  saveBtn.addEventListener("click", () => submitFounderCanvas(textarea.value));
  actions.append(saveBtn);
  panel.append(actions);

  const canvas = state.canvas;
  if (canvas) {
    const blocks = Array.isArray(canvas.blocks) ? canvas.blocks : [];
    const missingKeys = Array.isArray(canvas.missing) ? canvas.missing : [];
    const missingTitles = missingKeys.map((key) => blocks.find((block) => block.key === key)?.title ?? key);
    const statusRow = h("div", { class: "campaign-canvas-status" });
    statusRow.append(h("span", {
      class: "small",
      text: `Saved · ${canvas.wordCount ?? 0} words · ${blocks.length} blocks · missing: ${missingTitles.length ? missingTitles.join(", ") : "none"}`,
    }));
    statusRow.append(pill(canvas.ready ? "Ready" : "Not ready", canvas.ready ? "ready" : "partial"));
    panel.append(statusRow);
    if ((canvas.warnings ?? []).length) {
      panel.append(h("div", { class: "campaign-notice is-warn" }, [
        h("strong", { text: "Canvas notes: " }),
        (canvas.warnings ?? []).join(" "),
      ]));
    }
    const list = h("ul", { class: "campaign-canvas-blocks" });
    for (const block of blocks) {
      const present = Boolean(block.present);
      const item = h("li", { class: `campaign-canvas-block${present ? "" : " is-missing"}`, dataset: { block: block.key } });
      item.append(h("div", { class: "campaign-canvas-block-head" }, [
        h("strong", { text: block.title ?? block.key }),
        pill(present ? "present" : "missing", present ? "ready" : "missing"),
      ]));
      item.append(h("p", {
        class: `campaign-canvas-block-text${present ? "" : " muted"}`,
        text: present ? firstChars(block.text, 60) : "Not filled yet.",
      }));
      list.append(item);
    }
    panel.append(list);
  } else {
    panel.append(h("p", { class: "small muted", text: "No Founder Canvas saved yet. Paste the nine blocks and save to see coverage." }));
  }

  el.append(panel);
  if (hadFocus) {
    textarea.focus();
    if (selStart !== null && selEnd !== null) textarea.setSelectionRange(selStart, selEnd);
  }
}

async function submitFounderCanvas(rawText) {
  if (!guardWrite()) return;
  if (state.busy) return;
  const text = String(rawText ?? "");
  if (!text.trim()) {
    showToast("Paste the Founder GTM Canvas text before saving.", true);
    return;
  }
  await runWrite(
    () => api("/api/canvas", "POST", { text }),
    (result) => {
      const canvas = result?.canvas ?? null;
      const blocks = canvas?.blocks ?? [];
      const missing = (canvas?.missing ?? []).map((key) => blocks.find((block) => block.key === key)?.title ?? key);
      return `Founder Canvas saved · ${canvas?.wordCount ?? 0} words · ${blocks.length} blocks · missing: ${missing.length ? missing.join(", ") : "none"}`;
    },
    {
      customRefresh: async (result) => {
        state.canvasText = typeof result?.text === "string" ? result.text : text;
        state.canvas = result?.canvas ?? null;
        state.canvasUpdatedAt = result?.updatedAt ?? null;
        state.canvasAvailable = true;
      },
    },
  );
}

function activeWorkSummary(ctx) {
  const items = [];
  if (ctx.replay) {
    const rp = ctx.projection;
    for (const [key, value] of Object.entries(rp.stages ?? {})) {
      if (value.state === "running") items.push(`stage ${key}`);
    }
    for (const [key, value] of Object.entries(rp.boardStages ?? {})) {
      if (value.state === "running") items.push(`campaign stage ${key}`);
    }
    for (const task of rp.tasks ?? []) {
      if (task.status === "running") items.push(`task ${task.role ?? "unknown"} (${task.kind ?? "job"})`);
    }
    return { items, lastEvent: rp.lastEvent ?? null };
  }
  for (const stage of ctx.strategy?.stages ?? []) {
    if (stage.state === "running") items.push(`stage ${stage.title ?? stage.key}`);
  }
  for (const stage of ctx.board?.stages ?? []) {
    if (stage.state === "running") items.push(`campaign stage ${stage.title ?? stage.key}`);
  }
  const runningTasks = new Map();
  for (const event of ctx.events ?? []) {
    const p = event.payload ?? {};
    if (event.type === "task.started" && p.taskId) runningTasks.set(p.taskId, { role: p.role, kind: p.kind });
    if ((event.type === "task.completed" || event.type === "task.failed") && p.taskId) runningTasks.delete(p.taskId);
  }
  for (const task of runningTasks.values()) items.push(`task ${task.role ?? "unknown"} (${task.kind ?? "job"})`);
  return { items, lastEvent: ctx.events?.at(-1) ?? null };
}

function renderActiveWork() {
  const el = byId("campaign-active-work");
  if (!el) return;
  clear(el);
  const ctx = currentContext();
  const { items, lastEvent } = activeWorkSummary(ctx);
  el.append(h("strong", { text: "Active work" }));
  if (items.length) {
    for (const item of items) el.append(pill(item, "active"));
    el.append(h("span", { text: "Observed running state from persisted records. No simulated activity." }));
  } else {
    el.append(pill("No active work observed", "wait"));
    if (lastEvent) el.append(h("span", { text: `Last recorded event: ${lastEvent.type} at ${fmtTime(lastEvent.timestamp)}` }));
    else el.append(h("span", { text: "No persisted events for this run yet." }));
  }
}

function renderCommand() {
  const ctx = currentContext();
  const eyebrow = byId("campaign-command-eyebrow");
  const title = byId("campaign-command-title");
  const sub = byId("campaign-command-sub");
  if (ctx.replay) {
    eyebrow.textContent = "Replay · read-only";
    title.textContent = "Recorded campaign history.";
    sub.textContent = `Run ${state.runId} · event ${ctx.projection.visibleSeq} of ${ctx.projection.latestSeq}. Only observed event metadata up to the cursor is shown; live-tail artifacts are hidden until Return to live.`;
  } else if (ctx.strategy) {
    const objective = ctx.strategy.objective?.label ?? "Campaign";
    eyebrow.textContent = `Pilot self-launch · ${state.profile?.product ?? ctx.strategy.profileSnapshot?.product ?? "Campaign"}`;
    title.textContent = "One campaign. One coordinated team.";
    sub.textContent = `Run ${short(state.runId, 8)} · ${objective} · ${ctx.strategy.status}${ctx.strategy.tentative ? " (tentative)" : ""} · created ${fmtTime(ctx.strategy.createdAt)} · updated ${fmtTime(ctx.strategy.updatedAt)}. Every status below comes from persisted events and stored artifacts.`;
  } else {
    eyebrow.textContent = "Pilot self-launch";
    title.textContent = "One campaign. One coordinated team.";
    sub.textContent = "No campaign run selected yet. Start a strategy below or open the classic Growth Factory. Nothing here auto-runs, publishes or spends.";
  }
  renderActiveWork();
  renderStartPanel();
  renderRooms();
  renderFounderCanvas();
  renderDeliverableStrip();
}

/* ==========================================================================
   Focus mode: stage rail, stage panels and expandable inspector
   ========================================================================== */

function metaList(items) {
  const dl = h("dl", { class: "campaign-meta-grid" });
  for (const item of items) {
    if (!item) continue;
    const dd = h("dd");
    if (item.value instanceof Node) dd.append(item.value);
    else dd.textContent = item.value === null || item.value === undefined || item.value === "" ? "—" : String(item.value);
    dl.append(h("div", { class: "campaign-meta-item" }, [h("dt", { text: item.label }), dd]));
  }
  return dl;
}

function sourceCard(item) {
  const status = item.status ?? "requested";
  const card = h("div", { class: `campaign-source-card${status === "blocked" ? " is-blocked" : status === "skipped" ? " is-skipped" : ""}` });
  card.append(h("div", { class: "campaign-row-between" }, [
    h("strong", { text: item.title || item.host || item.url || "Source" }),
    pill(status.toUpperCase(), status === "fetched" ? "passed" : status === "blocked" ? "blocked" : "wait"),
  ]));
  const meta = h("div", { class: "source-meta" });
  meta.append(h("span", {}, ["Host ", h("code", { text: item.host || "unknown" })]));
  meta.append(externalLink(item.url, item.url));
  if (item.fetchedAt || item.at) meta.append(h("span", { text: `Recorded ${fmtTime(item.fetchedAt ?? item.at)}` }));
  card.append(meta);
  if (status === "fetched" && item.excerpt) {
    card.append(h("div", { class: "small muted", text: "Source-verified excerpt (untrusted text)" }));
    card.append(h("blockquote", { text: item.excerpt }));
  }
  if (status === "blocked" || status === "skipped") {
    card.append(h("p", { class: "small danger", text: item.reason || item.message || "No reason recorded." }));
  }
  if (item.receipt) {
    card.append(h("div", { class: "source-meta" }, [
      h("span", { text: `HTTP ${item.receipt.httpStatus ?? "?"}` }),
      h("span", { text: fmtBytes(item.receipt.bytes) }),
      h("span", {}, ["Hash ", h("code", { text: short(item.receipt.contentHash, 12) })]),
      h("span", { text: `Fetched ${fmtTime(item.receipt.fetchedAt)}` }),
    ]));
  }
  if (item.label || item.evidenceClass) {
    card.append(h("div", { class: "small muted", text: item.label ?? item.evidenceClass }));
  }
  return card;
}

function eventCard(event) {
  const p = event.payload ?? {};
  const lines = [];
  if (p.message) lines.push(p.message);
  if (p.stage) lines.push(`stage: ${p.stage}`);
  if (p.role) lines.push(`role: ${p.role}`);
  if (p.kind) lines.push(`kind: ${p.kind}`);
  if (p.taskId) lines.push(`task: ${short(p.taskId, 14)}`);
  if (p.url) lines.push(`url: ${p.url}`);
  if (p.status !== undefined && event.type !== "task.started") lines.push(`status: ${p.status}`);
  if ((event.type === "task.started" || event.type === "task.completed") && p.modelId === null) lines.push("model: unknown (null)");
  if (p.version) lines.push(`version: ${p.version}`);
  if (p.contentHash) lines.push(`hash: ${short(p.contentHash, 14)}`);
  if (p.decision) lines.push(`decision: ${p.decision}`);
  if (p.reason) lines.push(`reason: ${p.reason}`);
  if (p.code) lines.push(`code: ${p.code}`);
  const card = h("div", { class: "campaign-source-card" });
  card.append(h("div", { class: "campaign-row-between" }, [
    h("strong", { text: `${event.seq}. ${event.type}` }),
    h("span", { class: "small muted", text: fmtTime(event.timestamp) }),
  ]));
  if (lines.length) card.append(h("div", { class: "small muted", text: lines.join(" · ") }));
  return card;
}

function replayEventsForStage(projection, stageId) {
  return projection.events.filter((event) => {
    const p = event.payload ?? {};
    if (stageId === "research") {
      return (p.stage && RESEARCH_STAGES.includes(p.stage)) || event.type.startsWith("source.") || event.type === "evidence.added" || event.type === "strategy.created";
    }
    if (stageId === "strategy") {
      return (p.stage && [...STRATEGY_STAGES, ...APPROVAL_STAGES].includes(p.stage))
        || ["strategy.challenged", "concept.selected", "assumption.revised", "strategy.approved", "strategy.completed", "strategy.blocked", "strategy.interrupted", "strategy.cancelled", "opportunity.created", "opportunity.updated", "strategy.ready"].includes(event.type);
    }
    if (stageId === "voice") {
      return p.stage === "founder-voice" || p.stage === "voice" || ["creative.options_ready", "creative.selected", "campaign.voice_recorded"].includes(event.type);
    }
    if (stageId === "production") {
      return p.stage === "production" || ["task.started", "task.completed", "task.failed", "artifact.ready", "artifact.revised", "campaign.produced"].includes(event.type);
    }
    if (stageId === "qa") {
      return p.stage === "editorial" || ["review.completed", "execution.stale", "artifact.ready", "artifact.revised", "campaign.artifact_reviewed"].includes(event.type);
    }
    if (stageId === "approval") {
      return p.stage === "approval" || ["strategy.approved", "execution.ready", "campaign.ready", "campaign.approved", "execution.stale", "launch.handoff", "release.observed", "payment.recorded"].includes(event.type);
    }
    return true;
  });
}

function renderStageRail(container, { reviewMode = false } = {}) {
  if (!container) return;
  clear(container);
  container.append(h("h2", { text: "Campaign workflow" }));
  const ctx = currentContext();
  if (!reviewMode && outcomeReady(ctx) && !ctx.replay) {
    const back = h("button", { type: "button", class: "campaign-stage-btn is-current", text: "← Back to outcome" });
    back.addEventListener("click", () => { state.focusProcess = false; renderAll(); });
    container.append(back);
  }
  const rooms = deriveRoomStates({
    strategy: ctx.strategy,
    execution: ctx.execution,
    board: ctx.board,
    replayProjection: ctx.projection,
    replay: ctx.replay,
  });
  const roomByStage = new Map(rooms.map((room) => [room.stage, room]));
  for (const stage of STAGE_DEFS) {
    const room = roomByStage.get(stage.id);
    const status = room?.status ?? "wait";
    const isCurrent = reviewMode ? stage.id === "approval" : state.stage === stage.id;
    const button = h("button", {
      type: "button",
      class: `campaign-stage-btn is-${status}${isCurrent ? " is-current" : ""}`,
      dataset: { stage: stage.id },
      "aria-current": isCurrent ? "step" : undefined,
    }, [
      h("span", { class: "campaign-stage-num", "aria-hidden": "true", text: stage.number }),
      h("span", { class: "campaign-stage-text" }, [
        h("strong", { text: stage.rail }),
        h("span", { text: `${statusLabel(status)}${reviewMode && stage.id === "approval" ? " · Review" : ""}` }),
      ]),
    ]);
    button.addEventListener("click", () => {
      if (reviewMode && stage.id === "approval") {
        state.mode = "review";
        state.stage = "approval";
        state.detailAssetId = null;
        renderAll();
      } else {
        goToStage(stage.id);
      }
    });
    container.append(button);
  }
  const foot = h("div", { class: "rail-foot" });
  const back = h("button", { type: "button", class: "campaign-btn campaign-btn-small", text: reviewMode ? "Back to Command" : "Command canvas" });
  back.addEventListener("click", () => setMode("command"));
  foot.append(back);
  container.append(foot);
}

function assetDownloadHref(asset, slideOrdinal = null) {
  if (!asset) return null;
  if (asset.source === "campaign-board") {
    if (slideOrdinal) {
      const slide = (asset.slideDownloads ?? []).find((entry) => Number(entry.ordinal) === Number(slideOrdinal));
      if (slide?.downloadUrl) return slide.downloadUrl;
      return `/api/strategies/${state.runId}/campaign-board/artifacts/${asset.id}/slides/${slideOrdinal}/download`;
    }
    if (asset.downloadUrl) return asset.downloadUrl;
    return `/api/strategies/${state.runId}/campaign-board/artifacts/${asset.id}/download`;
  }
  if (asset.source === "execution-package") {
    return `/api/strategies/${state.runId}/execution/artifacts/${asset.id}/download`;
  }
  return null;
}

function renderArtifactBody(group, asset) {
  const body = h("div", { class: `campaign-artifact-body${group.key === "blog" ? " is-paper" : ""}` });
  if (!asset) {
    body.append(h("p", { class: "muted small", text: `${group.label} is missing. ${group.issues?.join(" ") ?? "Produce the asset before review."}` }));
    return body;
  }
  if (group.key === "x" || group.key === "linkedin") {
    const content = asset.content ?? {};
    const product = state.profile?.product ?? state.strategy?.profileSnapshot?.product ?? "Pilot";
    const initials = String(product).split(/\s+/).map((word) => word[0]).join("").slice(0, 2).toUpperCase() || "GL";
    body.append(h("div", { class: "author-line" }, [
      h("span", { class: "author-avatar", "aria-hidden": "true", text: initials }),
      h("span", {}, [h("strong", { text: product }), " · founder post"]),
    ]));
    body.append(h("div", { class: "preview-text", text: assetPrimaryText(asset) }));
    if (typeof content === "object" && content.cta) body.append(h("div", { class: "cta-line", text: content.cta }));
    body.append(h("div", { class: "small muted", text: `${group.platform} · platform-aware preview, no platform branding` }));
    return body;
  }
  if (group.key === "instagram") {
    const graphic = group.assets.find((entry) => entry.kind === "graphic");
    const ig = group.assets.find((entry) => entry.kind === "social-ig");
    if (graphic) {
      const media = h("div", { class: "campaign-artifact-media" });
      renderSvgInto(media, typeof graphic.content === "string" ? graphic.content : graphic.content?.svg, "Instagram graphic");
      body.append(media);
    } else {
      body.append(h("p", { class: "danger small", text: "Instagram graphic is missing." }));
    }
    if (ig) body.append(h("div", { class: "preview-text", text: assetPrimaryText(ig) }));
    else body.append(h("p", { class: "danger small", text: "Instagram caption is missing." }));
    return body;
  }
  if (group.key === "carousel") {
    const content = asset.content ?? {};
    const slides = Array.isArray(content.slides) ? content.slides : [];
    if (slides.length) {
      const grid = h("div", { class: "campaign-slide-grid" });
      slides.forEach((slide, index) => {
        const figure = h("figure", { class: "campaign-slide-thumb" });
        const media = h("div", { class: "campaign-artifact-media" });
        renderSvgInto(media, slide.svg, slide.title ?? `Carousel slide ${index + 1}`);
        figure.append(media);
        figure.append(h("figcaption", { text: `${index + 1}. ${slide.title ?? "Slide"}` }));
        grid.append(figure);
      });
      body.append(grid);
    } else {
      body.append(h("p", { class: "danger small", text: `Carousel slides missing (${group.issues?.join(" ") ?? "needs 4–6 rendered slides"}).` }));
    }
    if (content.caption) body.append(h("div", { class: "preview-text", text: content.caption }));
    return body;
  }
  if (group.key === "blog") {
    renderArticleInto(body, assetPrimaryText(asset), { paper: true, limit: 4 });
    return body;
  }
  return body;
}

function renderGroupCard(group) {
  const primary = group.assets[0] ?? null;
  const card = h("article", {
    class: `campaign-artifact${group.status === "missing" ? " is-missing" : ""}`,
    dataset: { group: group.key, artifactId: primary?.id ?? "" },
  });
  card.append(h("div", { class: "campaign-artifact-head" }, [
    h("h3", { text: group.label }),
    pill(statusLabel(group.status), group.status),
  ]));
  card.append(h("div", { class: "campaign-artifact-sub", text: `${group.platform} · ${group.summary}` }));
  card.append(renderArtifactBody(group, primary));
  if (primary) {
    card.append(h("div", { class: "campaign-artifact-sub" }, [
      `Exact revision ${primary.revision ?? "—"} · hash ${short(primary.contentHash, 12)}`,
      group.slideCount ? ` · ${group.slideCount} slides` : "",
    ]));
  }
  const foot = h("div", { class: "campaign-artifact-foot" });
  const actions = h("div", { class: "campaign-artifact-actions" });
  const href = assetDownloadHref(primary);
  if (href) {
    actions.append(h("a", { class: "campaign-btn campaign-btn-small campaign-btn-secondary", href, download: true, text: "Download exact" }));
  }
  const detailButton = h("button", { type: "button", class: "campaign-btn campaign-btn-small", text: primary ? "Open details" : "Inspect missing" });
  detailButton.addEventListener("click", (event) => {
    event.stopPropagation();
    if (primary) {
      openReviewDetail(group, primary);
    } else {
      goToStage("production");
    }
  });
  actions.append(detailButton);
  foot.append(actions);
  card.append(foot);
  card.addEventListener("click", (event) => {
    if (event.target.closest("a,button,input,textarea,select,label")) return;
    if (primary) {
      openReviewDetail(group, primary);
    }
  });
  return card;
}

function stagePillFor(rooms, roomId) {
  const room = rooms.find((entry) => entry.id === roomId);
  return pill(statusLabel(room?.status ?? "wait"), room?.status ?? "wait");
}

function voiceForm(voice, boardAvailable) {
  const form = h("form", { class: "campaign-stack" });
  const guidance = h("textarea", { name: "guidance", required: true, maxlength: 500, rows: 3, placeholder: "Tone, structure and boundaries for writing tasks (max 500 characters)." });
  guidance.value = voice?.guidance ?? state.profile?.voice ?? "";
  const example = h("textarea", { name: "example", maxlength: 2000, rows: 3, placeholder: "Optional authorized founder writing example (owner-only)." });
  example.value = voice?.example ?? "";
  const authorized = h("input", { type: "checkbox", name: "authorized", checked: Boolean(voice?.authorized || voice?.example) });
  const grid = h("div", { class: "campaign-form-grid" });
  grid.append(h("label", { class: "campaign-field span-2" }, ["Voice guidance (versioned calibration rules)", guidance]));
  grid.append(h("label", { class: "campaign-field span-2" }, ["Founder example (optional, owner-only)", example]));
  grid.append(h("label", { class: "campaign-check span-2" }, [authorized, "I confirm I am authorized to use this founder example."]));
  form.append(grid);
  const actions = h("div", { class: "campaign-form-actions" });
  actions.append(h("button", {
    type: "submit",
    class: "campaign-btn campaign-btn-primary",
    "data-campaign-write": "",
    disabled: !boardAvailable || state.busy || isReplay(),
    text: "Save voice version",
  }));
  if (!boardAvailable) actions.append(h("span", { class: "muted small", text: "campaign-board endpoint unavailable on this build." }));
  form.append(actions);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void saveVoice({ guidance: guidance.value, example: example.value, authorized: authorized.checked });
  });
  return form;
}

function renderInspectorDetails(inspector, title, sections, footerText) {
  clear(inspector);
  inspector.append(h("h2", { text: title }));
  for (const section of sections) {
    if (!section) continue;
    const details = h("details", { open: section.open !== false });
    details.append(h("summary", { text: section.title }));
    const body = h("div", { class: "detail-body" });
    if (section.content instanceof Node) body.append(section.content);
    else if (typeof section.content === "string") body.append(h("p", { text: section.content }));
    else if (Array.isArray(section.content)) {
      for (const entry of section.content) {
        if (entry === null || entry === undefined) continue;
        if (entry instanceof Node) body.append(entry);
        else body.append(h("p", { text: String(entry) }));
      }
    }
    details.append(body);
    inspector.append(details);
  }
  if (footerText) inspector.append(h("div", { class: "inspector-foot", text: footerText }));
}

function renderReplayFocus(panel, inspector, stageDef) {
  const rp = state.replay.projection;
  panel.append(h("div", { class: "campaign-notice is-warn" }, [
    h("strong", { text: "Replay is read-only. " }),
    `Showing observed event metadata up to event ${rp.visibleSeq} of ${rp.latestSeq}. Live-tail artifacts, forms and actions are hidden. Return to live to inspect current assets.`,
  ]));
  const card = h("div", { class: "campaign-card" });
  card.append(h("div", { class: "campaign-panel-head" }, [
    h("div", {}, [h("h2", { text: `${stageDef.title} · replay` }), h("p", { text: stageDef.subtitle })]),
    pill(`Event ${rp.visibleSeq}/${rp.latestSeq}`, "partial"),
  ]));
  const events = replayEventsForStage(rp, stageDef.id);
  if (!events.length) card.append(h("p", { class: "muted", text: "No recorded events for this stage at the current cursor." }));
  else {
    const list = h("div", { class: "campaign-stack" });
    for (const event of events) list.append(eventCard(event));
    card.append(list);
  }
  panel.append(card);
  renderInspectorDetails(inspector, "Replay inspector", [
    {
      title: "Recorded events at cursor",
      content: rp.events.length
        ? rp.events.map((event) => eventCard(event))
        : [h("p", { class: "muted", text: "No events at this cursor." })],
    },
    {
      title: "Replay boundary",
      content: "Replay reads persisted events only. Live-tail artifacts and current mutations are hidden until Return to live.",
    },
  ], "Read-only replay. Every mutation control is disabled.");
}

function renderNoRun(panel, inspector) {
  const empty = h("div", { class: "campaign-empty" }, [
    h("h2", { text: "No campaign run selected" }),
    h("p", { text: "Choose an existing run in Command or start a strategy using your confirmed profile. Nothing auto-runs here." }),
  ]);
  const actions = h("div", { class: "campaign-form-actions" });
  const command = h("button", { type: "button", class: "campaign-btn campaign-btn-primary", text: "Go to Command" });
  command.addEventListener("click", () => setMode("command"));
  actions.append(command);
  actions.append(internalLink("/factory", "Open classic Growth Factory →"));
  empty.append(actions);
  panel.append(empty);
  renderInspectorDetails(inspector, "Inspector", [
    { title: "No run", content: "Select or start a run to inspect its evidence, decisions and artifacts." },
  ], "Private owner workspace.");
}

function renderResearchFocus(panel, inspector, ctx) {
  const strategy = ctx.strategy;
  const rooms = deriveRoomStates({ strategy, execution: ctx.execution, board: ctx.board, replayProjection: null, replay: false });
  const sources = strategy.sources?.items ?? [];
  const challenge = ctx.execution?.challenge ?? null;
  const pain = strategy.artifacts?.customerPain ?? null;
  const positioning = strategy.artifacts?.competitivePositioning ?? null;
  const product = strategy.artifacts?.productIntelligence ?? null;
  const stage = strategy.stages?.find((entry) => entry.key === "source-support");

  const head = h("div", { class: "campaign-panel-head" }, [
    h("div", {}, [
      h("h2", { text: "Research workspace" }),
      h("p", { text: "Understand the product and market. Founder context and retrieved evidence stay separate." }),
    ]),
    stagePillFor(rooms, "research"),
  ]);
  panel.append(head);

  const grid = h("div", { class: "campaign-two-col" });
  const productCard = h("div", { class: "campaign-card" });
  productCard.append(h("div", { class: "campaign-card-head" }, [
    h("h3", { text: "Product understanding" }),
    pill("Founder-provided", "draft"),
  ]));
  productCard.append(h("p", { class: "muted small", text: "Founder context and confirmed claim — not market evidence." }));
  productCard.append(metaList([
    { label: "Product", value: strategy.profileSnapshot?.product },
    { label: "Audience", value: strategy.profileSnapshot?.audience },
    { label: "Voice", value: strategy.profileSnapshot?.voice },
    { label: "Confirmed claim", value: strategy.profileSnapshot?.source?.claim },
    { label: "Claim source", value: strategy.profileSnapshot?.source?.url ? externalLink(strategy.profileSnapshot.source.url) : null },
    { label: "Founder note", value: strategy.founderInputs?.note },
    { label: "Offer input", value: strategy.founderInputs?.offer || "None provided" },
    { label: "Call to action", value: strategy.founderInputs?.cta },
    { label: "Snapshot", value: fmtTime(strategy.profileSnapshot?.confirmedAt) },
  ]));
  if (product?.openQuestions?.length) {
    productCard.append(h("h4", { class: "muted small", text: "Open questions" }));
    const list = h("ul", { class: "small muted" });
    for (const question of product.openQuestions) list.append(h("li", { text: question }));
    productCard.append(list);
  }
  grid.append(productCard);

  const marketCard = h("div", { class: "campaign-card" });
  marketCard.append(h("div", { class: "campaign-card-head" }, [
    h("h3", { text: "Market & audience" }),
    pill(`${strategy.sources?.fetched ?? 0}/${strategy.sources?.total ?? 0} retrieved`, strategy.sources?.blocked ? "blocked" : (strategy.sources?.fetched ? "passed" : "wait")),
  ]));
  marketCard.append(h("p", { class: "muted small", text: "Retrieved public sources are untrusted excerpts; blocked and skipped sources are listed explicitly." }));
  if (!sources.length) {
    marketCard.append(h("div", { class: "campaign-notice", text: "No external source URLs were requested; market and competitor statements remain hypotheses." }));
  } else {
    const list = h("div", { class: "campaign-stack" });
    for (const item of sources) list.append(sourceCard(item));
    marketCard.append(list);
  }
  if (stage?.message) marketCard.append(h("p", { class: "small muted", text: `Stage message: ${stage.message}` }));
  grid.append(marketCard);
  panel.append(grid);

  const brief = h("div", { class: "campaign-card" });
  brief.append(h("div", { class: "campaign-card-head" }, [
    h("h3", { text: "Evidence brief" }),
    pill(challenge ? "Challenge recorded" : "Evidence classes kept separate", challenge ? "passed" : "draft"),
  ]));
  const briefGrid = h("div", { class: "campaign-two-col" });
  const observed = h("div", {});
  observed.append(h("h4", { text: "Observed evidence (source-verified excerpts, untrusted)" }));
  const fetched = sources.filter((item) => item.status === "fetched");
  if (fetched.length) {
    const ul = h("ul", { class: "small" });
    for (const item of fetched) ul.append(h("li", {}, [externalLink(item.url, item.host || item.url), ` — ${item.excerpt || "No excerpt stored."} (${fmtTime(item.fetchedAt)})`]));
    observed.append(ul);
  } else observed.append(h("p", { class: "small muted", text: "No retrieved source evidence. Market claims remain hypotheses." }));
  const hypotheses = h("div", {});
  hypotheses.append(h("h4", { text: "Hypotheses (not verified)" }));
  const hypList = h("ul", { class: "small" });
  for (const item of pain?.painHypotheses ?? []) hypList.append(h("li", { text: item.statement }));
  for (const item of positioning?.alternatives ?? []) hypList.append(h("li", { text: `${item.label} — ${item.note}` }));
  if (!hypList.childNodes.length) hypList.append(h("li", { text: "No hypotheses stored." }));
  hypotheses.append(hypList);
  briefGrid.append(observed, hypotheses);
  brief.append(briefGrid);
  const gaps = h("div", { class: "campaign-notice" });
  const gapItems = [];
  if (strategy.sources?.blocked) gapItems.push(`${strategy.sources.blocked} source(s) blocked.`);
  if (strategy.sources?.skipped) gapItems.push(`${strategy.sources.skipped} source(s) skipped (not on allowlist).`);
  if (challenge?.missingBuyerEvidence) gapItems.push("Buyer demand is not proven by retrieved sources.");
  if (pain?.limitation) gapItems.push(pain.limitation);
  if (positioning?.limitation) gapItems.push(positioning.limitation);
  gaps.append(h("strong", { text: "Unresolved gaps: " }), gapItems.length ? gapItems.join(" ") : "No gaps recorded.");
  brief.append(gaps);
  panel.append(brief);

  const handoff = h("div", { class: "campaign-row-between" });
  handoff.append(h("p", { class: "muted small", text: "Research hands off to Strategy automatically when eligible; no extra founder gate." }));
  const next = h("button", { type: "button", class: "campaign-btn", text: "Inspect Strategy stage →" });
  next.addEventListener("click", () => goToStage("strategy"));
  handoff.append(next);
  panel.append(handoff);

  renderInspectorDetails(inspector, "Evidence brief", [
    {
      title: "Market evidence",
      content: fetched.length
        ? fetched.map((item) => h("p", {}, [h("strong", { text: item.host }), ` — ${item.title || "Retrieved source"} · ${fmtTime(item.fetchedAt)}`]))
        : "No retrieved market evidence.",
    },
    {
      title: "Product context",
      content: `${strategy.profileSnapshot?.product ?? "Product"} · ${strategy.profileSnapshot?.audience ?? "Audience"} — founder-provided, separate from market validation.`,
    },
    {
      title: "Limitations & gaps",
      content: gapItems.length ? gapItems : "No limitations recorded.",
    },
    {
      title: "Source links",
      content: sources.length ? sources.map((item) => sourceCard(item)) : "No sources requested.",
    },
  ], "Evidence brief hands off to Strategy Room automatically when eligible.");
}

function renderStrategyFocus(panel, inspector, ctx) {
  const strategy = ctx.strategy;
  const execution = ctx.execution;
  const rooms = deriveRoomStates({ strategy, execution, board: ctx.board, replayProjection: null, replay: false });
  const concepts = strategy.artifacts?.concepts ?? [];
  const challenge = execution?.challenge ?? null;
  const challengeByConcept = new Map((challenge?.concepts ?? []).map((entry) => [entry.conceptId, entry]));
  const selectedId = strategy.selection?.conceptId ?? null;
  const approved = Boolean(strategy.approval);
  const running = strategy.status === "running";
  const canSelect = !approved && strategy.usable && !running && !state.busy && !isReplay();
  const canChallenge = strategy.usable && !running && !state.busy && !isReplay();
  const canApprove = !approved && strategy.usable && !running && Boolean(selectedId) && !state.busy && !isReplay();
  const anchor = anchorRevision();

  panel.append(h("div", { class: "campaign-panel-head" }, [
    h("div", {}, [
      h("h2", { text: "Choose the commercial direction" }),
      h("p", { text: `Three hypotheses, one common objective: ${strategy.objective?.label ?? "campaign objective"}.` }),
    ]),
    stagePillFor(rooms, "strategy"),
  ]));

  if (!concepts.length) {
    panel.append(h("div", { class: "campaign-notice is-warn", text: running ? "The research run is still producing strategy options." : "No strategy concepts are stored for this run yet." }));
  } else {
    const grid = h("div", { class: "campaign-option-grid" });
    for (const concept of concepts) {
      const enriched = challengeByConcept.get(concept.id) ?? {};
      const selected = concept.id === selectedId;
      const card = h("article", { class: `campaign-option-card${selected ? " is-selected" : ""}` });
      const titleRow = h("div", { class: "campaign-row-between" }, [
        h("h3", { text: concept.title }),
        selected ? pill(strategy.selection?.selectionSource === "founder" ? "Selected by founder" : "Selected", "passed") : null,
      ]);
      card.append(titleRow);
      if (concept.angle) card.append(h("p", { class: "rationale", text: concept.angle }));
      card.append(metaList([
        { label: "Hook", value: concept.hook },
        { label: "Buyer", value: enriched.buyer ?? strategy.profileSnapshot?.audience },
        { label: "Pain", value: enriched.pain ?? concept.hypothesis?.statement },
        { label: "Offer", value: enriched.offer ?? concept.offer },
        { label: "Hypothesis", value: enriched.hypothesis ?? concept.hypothesis?.statement },
        { label: "Timing", value: enriched.timing },
        { label: "CTA", value: enriched.cta ?? concept.cta },
        { label: "Primary metric", value: enriched.primaryMetric ?? strategy.artifacts?.measurementPlan?.primaryMetric },
        { label: "Controlled variable", value: enriched.controlledVariable ?? strategy.artifacts?.measurementPlan?.variable },
        { label: "Evidence class", value: concept.label ?? concept.evidenceClass },
      ]));
      if (concept.differentiation) card.append(h("p", { class: "rationale", text: concept.differentiation }));
      const refs = concept.sourceRefs ?? [];
      if (refs.length) {
        const refRow = h("div", { class: "small muted" });
        refRow.append("Source refs: ");
        refs.forEach((url, index) => {
          if (index) refRow.append(", ");
          refRow.append(externalLink(url, url));
        });
        card.append(refRow);
      }
      const actions = h("div", { class: "option-actions" });
      const selectBtn = h("button", {
        type: "button",
        class: `campaign-btn ${selected ? "" : "campaign-btn-primary"}`,
        "data-campaign-write": "",
        disabled: !canSelect || selected,
        text: selected ? "Selected" : "Select strategy",
      });
      selectBtn.addEventListener("click", () => void selectConcept(concept.id));
      actions.append(selectBtn);
      card.append(actions);
      grid.append(card);
    }
    panel.append(grid);
  }

  const challengeCard = h("div", { class: "campaign-card" });
  challengeCard.append(h("div", { class: "campaign-card-head" }, [
    h("h3", { text: "Challenge check" }),
    pill(challenge ? "Independent challenge recorded" : "Not yet challenged", challenge ? "passed" : "draft"),
  ]));
  if (challenge) {
    challengeCard.append(metaList([
      { label: "Independent", value: challenge.independent === true ? "Yes (deterministic criteria)" : String(challenge.independent ?? "Unknown") },
      { label: "Sources observed", value: `${challenge.sourceCoverage?.observed?.fetched ?? 0} fetched of ${challenge.sourceCoverage?.observed?.total ?? 0} requested` },
      { label: "Offer evidence", value: challenge.offerEvidence?.status ?? "Unknown" },
      { label: "Missing buyer evidence", value: challenge.missingBuyerEvidence ? "Yes — buyer demand is not proven" : "No" },
      { label: "Limitation", value: challenge.offerEvidence?.limitation ?? challenge.sourceCoverage?.limitation ?? "None recorded" },
    ]));
    if (challenge.limitations?.length) {
      const ul = h("ul", { class: "small muted" });
      for (const limitation of challenge.limitations) ul.append(h("li", { text: limitation }));
      challengeCard.append(ul);
    }
    challengeCard.append(h("p", { class: "small muted", text: "Recorded challenge is append-only and does not rewrite strategy approval or history." }));
  } else {
    challengeCard.append(h("p", { class: "muted small", text: "Run the independent criteria check to surface evidence weaknesses before founder selection." }));
    const runBtn = h("button", {
      type: "button",
      class: "campaign-btn",
      "data-campaign-write": "",
      disabled: !canChallenge,
      text: "Run independent challenge",
    });
    runBtn.addEventListener("click", () => void challengeStrategy());
    challengeCard.append(runBtn);
  }
  panel.append(challengeCard);

  const approvalCard = h("div", { class: `campaign-card${approved ? "" : ""}` });
  approvalCard.append(h("div", { class: "campaign-card-head" }, [
    h("h3", { text: "Founder strategy decision" }),
    pill(approved ? "Approved" : selectedId ? "Selection pending approval" : "Awaiting selection", approved ? "passed" : "draft"),
  ]));
  if (approved) {
    approvalCard.append(metaList([
      { label: "Approved at", value: fmtTime(strategy.approval.approvedAt) },
      { label: "Exact revision", value: h("code", { text: strategy.approval.revision }) },
      { label: "Linked campaign", value: h("code", { text: strategy.approval.campaignId }) },
      { label: "Review queue", value: internalLink(strategy.approval.reviewUrl ?? "/#review", "Open classic review queue →") },
    ]));
    approvalCard.append(h("p", { class: "small muted", text: "Existing linked campaign and review queue remain the authority for channel drafts, export and handoff." }));
  } else {
    approvalCard.append(h("p", { class: "muted small", text: `Approval is bound to the exact strategy revision ${short(strategy.revision, 16)} and creates the existing linked campaign. It does not publish or spend.` }));
    if (!strategy.usable && !running) approvalCard.append(h("div", { class: "campaign-notice is-warn", text: "This strategy is not usable yet." }));
    if (running) approvalCard.append(h("div", { class: "campaign-notice", text: "Wait for the research run to finish before selecting or approving." }));
    const approveBtn = h("button", {
      type: "button",
      class: "campaign-btn campaign-btn-primary",
      "data-campaign-write": "",
      disabled: !canApprove,
      text: "Approve exact strategy revision",
    });
    approveBtn.addEventListener("click", () => void approveStrategyRevision());
    approvalCard.append(approveBtn);
  }
  panel.append(approvalCard);

  const measurement = strategy.artifacts?.measurementPlan ?? null;
  renderInspectorDetails(inspector, "Decision criteria", [
    {
      title: "Audience fit",
      content: challenge?.concepts?.[0]?.buyer ?? strategy.profileSnapshot?.audience ?? strategy.profileSnapshot?.audience ?? "Audience not recorded.",
    },
    {
      title: "Commercial signal",
      content: challenge?.missingBuyerEvidence
        ? "Buyer demand is not proven by retrieved sources; qualified conversations remain the primary signal."
        : `Primary metric: ${measurement?.primaryMetric ?? "Not recorded"}.`,
    },
    {
      title: "Test design",
      content: measurement
        ? `Variable: ${measurement.variable ?? "hook"} · fixed: ${(measurement.fixedFactors ?? []).join(", ")} · window: ${measurement.windowHours ?? "?"}h · ${measurement.comparisonRule ?? ""}`
        : "No measurement plan stored.",
    },
    {
      title: "Challenge limitations",
      content: challenge?.limitations?.length ? challenge.limitations : "No independent challenge recorded yet.",
    },
  ], "Founder chooses one strategy. Selection becomes a versioned brief. No extra ceremony.");
}

function renderVoiceFocus(panel, inspector, ctx) {
  const strategy = ctx.strategy;
  const execution = ctx.execution;
  const board = ctx.board;
  const boardAvailable = ctx.boardAvailable;
  const rooms = deriveRoomStates({ strategy, execution, board, replayProjection: null, replay: false });
  const voice = board?.voice ?? null;
  const anchor = anchorRevision();
  const approved = Boolean(strategy.approval);
  const generations = execution?.creative?.generations ?? [];
  const latest = generations.at(-1) ?? null;
  const selected = execution?.creative?.selected ?? null;
  const profileVoice = state.profile?.voice ?? strategy.profileSnapshot?.voice ?? "Not recorded";

  panel.append(h("div", { class: "campaign-panel-head" }, [
    h("div", {}, [
      h("h2", { text: "Author voice calibration" }),
      h("p", { text: "Versioned voice from authorized founder guidance — separate from market evidence. No model fine-tuning." }),
    ]),
    stagePillFor(rooms, "voice"),
  ]));

  const voiceCard = h("div", { class: "campaign-card" });
  voiceCard.append(h("div", { class: "campaign-card-head" }, [
    h("h3", { text: "Voice profile" }),
    pill(voice ? `Voice profile v${voice.revision ?? voice.version ?? 1}` : "Limited context", voice ? "passed" : "partial"),
  ]));
  if (voice) {
    voiceCard.append(metaList([
      { label: "Version / revision", value: `v${voice.version ?? 1} · ${voice.revision ?? "—"}` },
      { label: "Guidance", value: voice.guidance ?? "No guidance stored." },
      { label: "Founder example", value: voice.example ?? "None stored (owner-only optional)." },
      { label: "Example provided", value: voice.exampleProvided ? "Yes (authorized)" : "No" },
      { label: "Limited context", value: voice.limitedContext ? "Yes" : "No" },
      { label: "Prior versions", value: `${(voice.history ?? []).length} archived` },
      { label: "Updated", value: fmtTime(voice.updatedAt ?? voice.createdAt) },
    ]));
  } else {
    voiceCard.append(h("div", { class: "campaign-notice is-warn" }, [
      h("strong", { text: "Limited context: " }),
      `no calibrated voice profile is saved yet. Confirmed profile voice guidance: “${profileVoice}”. This is founder-provided context, not market evidence or a calibrated voice profile.`,
    ]));
  }
  if (!boardAvailable) {
    voiceCard.append(h("div", { class: "campaign-notice is-danger", text: "Voice profile endpoint unavailable on this server build (campaign-board not registered). Showing classic founder-voice context only." }));
    const founderVoice = strategy.artifacts?.founderVoice;
    if (founderVoice?.variations?.length) {
      const ul = h("ul", { class: "small muted" });
      for (const variation of founderVoice.variations.slice(0, 3)) {
        ul.append(h("li", { text: `${variation.channel} ${variation.label}: ${variation.hook} — ${variation.note}` }));
      }
      voiceCard.append(h("h4", { class: "muted small", text: "Classic founder-voice variations (limited context)" }));
      voiceCard.append(ul);
    }
  } else {
    const details = h("details", { open: false });
    details.append(h("summary", { text: "Edit or save a new voice version" }));
    details.append(voiceForm(voice, boardAvailable));
    voiceCard.append(details);
  }
  panel.append(voiceCard);

  const creativeCard = h("div", { class: "campaign-card" });
  creativeCard.append(h("div", { class: "campaign-card-head" }, [
    h("h3", { text: "Three directions, one campaign" }),
    pill(selected ? "Style selected" : latest ? "Directions ready" : "Not generated", selected ? "passed" : latest ? "active" : "wait"),
  ]));
  if (!approved) {
    creativeCard.append(h("div", { class: "campaign-notice is-warn", text: "Approve the exact strategy revision before generating creative directions." }));
  } else {
    if (!latest) {
      const row = h("div", { class: "campaign-inline-form" });
      const presetField = h("label", { class: "campaign-field" }, ["Palette preset"]);
      const preset = h("select", {});
      for (const value of ["editorial", "signal", "field"]) preset.append(h("option", { value, text: value }));
      presetField.append(preset);
      row.append(presetField);
      const genBtn = h("button", {
        type: "button",
        class: "campaign-btn campaign-btn-primary",
        "data-campaign-write": "",
        disabled: state.busy || isReplay() || !strategy.approval,
        text: "Generate 3 design directions",
      });
      genBtn.addEventListener("click", () => void generateCreative(preset.value));
      row.append(genBtn);
      creativeCard.append(row);
    } else {
      creativeCard.append(h("p", { class: "small muted", text: `Generation ${short(latest.id ?? latest.generationId, 12)} · revision ${short(latest.revision, 12)}${latest.feedback ? ` · feedback: ${latest.feedback}` : ""} · template previews rendered from saved tokens.` }));
      const grid = h("div", { class: "campaign-option-grid" });
      for (const option of latest.options ?? []) {
        const isSelected = selected?.optionId === option.id;
        const card = h("article", { class: `campaign-option-card${isSelected ? " is-selected" : ""}` });
        card.append(h("div", { class: "campaign-row-between" }, [
          h("h3", { text: option.name }),
          isSelected ? pill("Selected", "passed") : pill(option.templateKey ?? "Template", "draft"),
        ]));
        const preview = h("div", { class: "campaign-creative-preview" });
        preview.append(renderCreativePreviewSvg(option));
        card.append(preview);
        card.append(h("div", { class: "small muted", text: "Template preview — rendered from saved tokens, not a final export." }));
        const swatches = h("div", { class: "campaign-swatches" });
        for (const [key, value] of Object.entries(option.palette ?? {})) {
          const color = sanitizeHexColor(value, "#1B2720");
          const swatchIcon = svgEl("svg", { width: 18, height: 18, viewBox: "0 0 18 18", "aria-hidden": "true" });
          swatchIcon.append(svgEl("rect", { width: 18, height: 18, rx: 3, fill: color, stroke: "#405448", "stroke-width": 1 }));
          swatches.append(h("span", { class: "campaign-swatch", title: `${key}: ${value}` }, [swatchIcon, `${key} ${value}`]));
        }
        card.append(swatches);
        card.append(metaList([
          { label: "Typography", value: `${option.typography?.family ?? "Unknown"} (${option.typography?.scale?.headline ?? "?"}/${option.typography?.scale?.body ?? "?"}/${option.typography?.scale?.meta ?? "?"})` },
          { label: "Layout", value: option.layout ?? "—" },
          { label: "Motif", value: option.motif ?? "—" },
          { label: "Contrast", value: option.contrast ? `FG/BG ${option.contrast.foregroundOnBackground?.ratio ?? "?"}:1 (${option.contrast.foregroundOnBackground?.passes ? "pass" : "fail"}) · Accent/BG ${option.contrast.accentOnBackground?.ratio ?? "?"}:1 (${option.contrast.accentOnBackground?.passes ? "pass" : "fail"})` : "Not measured" },
        ]));
        if (option.rationale) card.append(h("p", { class: "rationale", text: option.rationale }));
        const actions = h("div", { class: "option-actions" });
        const selectBtn = h("button", {
          type: "button",
          class: `campaign-btn ${isSelected ? "" : "campaign-btn-primary"}`,
          "data-campaign-write": "",
          disabled: state.busy || isReplay() || isSelected,
          text: isSelected ? "Selected" : "Select style",
        });
        selectBtn.addEventListener("click", () => void selectCreative(option, latest));
        actions.append(selectBtn);
        card.append(actions);
        grid.append(card);
      }
      creativeCard.append(grid);

      const rerollRow = h("div", { class: "campaign-inline-form" });
      const feedbackField = h("label", { class: "campaign-field" }, ["Feedback for reroll (required)"]);
      const feedback = h("input", { maxlength: 500, placeholder: "Make the founder route warmer and more direct." });
      feedbackField.append(feedback);
      const presetField = h("label", { class: "campaign-field" }, ["Preset"]);
      const preset = h("select", {});
      for (const value of ["editorial", "signal", "field"]) preset.append(h("option", { value, text: value }));
      presetField.append(preset);
      const rerollBtn = h("button", {
        type: "button",
        class: "campaign-btn",
        "data-campaign-write": "",
        disabled: state.busy || isReplay(),
        text: "Reroll 3 directions",
      });
      rerollBtn.addEventListener("click", () => void rerollCreative(feedback.value, preset.value));
      rerollRow.append(feedbackField, presetField, rerollBtn);
      creativeCard.append(rerollRow);
      creativeCard.append(h("p", { class: "small muted", text: "Reroll creates three new option IDs; prior generations stay immutable. Changing style invalidates dependent media review, not unrelated research." }));
    }
  }
  panel.append(creativeCard);

  const selectedOption = selected ? (latest?.options ?? []).find((option) => option.id === selected.optionId) : null;
  renderInspectorDetails(inspector, "Voice & creative profile", [
    {
      title: "Voice profile",
      content: [
        `Version: ${voice ? String(voice.revision ?? "saved") : "limited context (none saved)"}`,
        `Source inputs: confirmed profile voice, founder guidance${voice?.example ? ", authorized founder example" : ""}.`,
        "Feedback loop: approved edits update the profile version, not model training.",
        "Voice context is separate from market evidence.",
      ],
    },
    {
      title: "Creative direction",
      content: selectedOption
        ? [
          h("p", {}, [h("strong", { text: selectedOption.name }), ` · ${selectedOption.layout}`]),
          h("p", { text: selectedOption.rationale ?? "" }),
          h("p", { text: `Palette: ${Object.entries(selectedOption.palette ?? {}).map(([k, v]) => `${k} ${v}`).join(" · ")}` }),
        ]
        : "No style direction selected yet.",
    },
    {
      title: "Output",
      content: "One versioned style kit for all creative and layout tasks. Template-rendered artwork is labeled; no external media or licensed fonts are added.",
    },
  ], "Approved profile accompanies all writing tasks. Research context informs messaging but is not evidence of founder voice.");
}

function renderProductionFocus(panel, inspector, ctx) {
  const strategy = ctx.strategy;
  const execution = ctx.execution;
  const board = ctx.board;
  const boardAvailable = ctx.boardAvailable;
  const rooms = deriveRoomStates({ strategy, execution, board, replayProjection: null, replay: false });
  const groups = deriveAssetGroups({ board, execution });
  const selected = execution?.creative?.selected ?? null;
  const voice = board?.voice ?? null;
  const approved = Boolean(strategy.approval);
  const canProduce = approved && Boolean(selected?.creativeRevision) && !state.busy && !isReplay();
  const tasks = Array.isArray(board?.tasks)
    ? board.tasks
    : (board?.package?.tasks?.length ? board.package.tasks : (execution?.package?.tasks ?? []));

  panel.append(h("div", { class: "campaign-panel-head" }, [
    h("div", {}, [
      h("h2", { text: "Active production" }),
      h("p", { text: "Real local deterministic jobs produce versioned artifacts. Model identity is unknown (null); timestamps and outputs are recorded." }),
    ]),
    stagePillFor(rooms, "production"),
  ]));

  const inputs = h("div", { class: "campaign-three-col" });
  inputs.append(h("div", { class: "campaign-card" }, [
    h("h3", { text: "Strategy brief" }),
    h("p", { class: "small muted", text: approved ? `Approved revision ${short(strategy.approval.revision, 14)} · concept ${strategy.selection?.conceptId ?? "—"}` : "Not approved yet." }),
  ]));
  inputs.append(h("div", { class: "campaign-card" }, [
    h("h3", { text: "Voice profile" }),
    h("p", { class: "small muted", text: voice ? `Version ${String(voice.revision ?? "saved")}${voice.limitedContext ? " (limited context)" : ""}` : "Limited context — no calibrated voice profile saved." }),
  ]));
  inputs.append(h("div", { class: "campaign-card" }, [
    h("h3", { text: "Style kit" }),
    h("p", { class: "small muted", text: selected ? `Creative revision ${short(selected.creativeRevision, 14)} · option ${short(selected.optionId, 14)}` : "No style selected." }),
  ]));
  panel.append(inputs);

  const produceCard = h("div", { class: "campaign-card" });
  produceCard.append(h("div", { class: "campaign-card-head" }, [
    h("h3", { text: "Produce campaign assets" }),
    pill(boardAvailable ? "Campaign board" : "Classic execution fallback", boardAvailable ? "passed" : "partial"),
  ]));
  produceCard.append(h("p", { class: "muted small", text: boardAvailable
    ? "Produces X, LinkedIn, Instagram caption + graphic, 4–6 slide carousel and blog as versioned artifacts via the campaign-board endpoint."
    : "campaign-board is unavailable on this server build; production uses the existing execution endpoint (X, LinkedIn, graphic, article, landing). Instagram caption and carousel remain explicitly missing." }));
  const produceRow = h("div", { class: "campaign-form-actions" });
  const produceBtn = h("button", {
    type: "button",
    class: "campaign-btn campaign-btn-primary",
    "data-campaign-write": "",
    disabled: !canProduce,
    text: state.busy ? "Producing…" : "Produce campaign assets",
  });
  produceBtn.addEventListener("click", () => void produceAssets());
  produceRow.append(produceBtn);
  if (!approved) produceRow.append(h("span", { class: "muted small", text: "Approve the strategy first." }));
  else if (!selected) produceRow.append(h("span", { class: "muted small", text: "Select a creative direction first." }));
  produceCard.append(produceRow);
  panel.append(produceCard);

  const tasksCard = h("div", { class: "campaign-card" });
  tasksCard.append(h("div", { class: "campaign-card-head" }, [
    h("h3", { text: "Task receipts" }),
    pill(`${tasks.length} recorded`, tasks.length ? "passed" : "wait"),
  ]));
  if (!tasks.length) {
    tasksCard.append(h("p", { class: "muted small", text: "No production tasks recorded yet. Reads never auto-run work." }));
  } else {
    const wrap = h("div", { class: "campaign-table-wrap" });
    const table = h("table", { class: "campaign-table" });
    table.append(h("caption", { class: "sr-only", text: "Production task receipts from persisted run data" }));
    const thead = h("thead");
    const headRow = h("tr");
    for (const label of ["Task / role", "Kind", "Status", "Started", "Completed", "Model", "Harness / provider", "Outputs"]) headRow.append(h("th", { scope: "col", text: label }));
    thead.append(headRow);
    table.append(thead);
    const tbody = h("tbody");
    for (const task of tasks) {
      const row = h("tr");
      row.append(h("td", {}, [h("strong", { text: task.role ?? "unknown" }), h("div", { class: "mono muted", text: short(task.taskId, 14) })]));
      row.append(h("td", { text: task.kind ?? "—" }));
      row.append(h("td", {}, [pill(statusLabel(task.status ?? "completed"), task.status === "failed" ? "blocked" : "passed")]));
      row.append(h("td", { text: fmtTime(task.startedAt) }));
      row.append(h("td", { text: fmtTime(task.completedAt) }));
      row.append(h("td", { text: task.modelId === null || task.modelId === undefined ? "unknown (null)" : `${task.modelFamily ?? ""} ${task.modelId}`.trim() }));
      row.append(h("td", { text: [task.harness, task.provider].filter(Boolean).join(" / ") || "—" }));
      row.append(h("td", { class: "mono", text: (task.outputRefs ?? []).map((ref) => short(ref, 18)).join(", ") || "—" }));
      tbody.append(row);
    }
    table.append(tbody);
    wrap.append(table);
    tasksCard.append(wrap);
  }
  panel.append(tasksCard);

  const artifactsHead = h("div", { class: "campaign-card-head" }, [
    h("h3", { text: "Emerging artifacts" }),
    pill(`${groups.filter((group) => group.status !== "missing").length} of 5 present`, groups.some((group) => group.status === "missing") ? "partial" : "passed"),
  ]);
  panel.append(artifactsHead);
  const grid = h("div", { class: "campaign-review-desk" });
  for (const group of groups) grid.append(renderGroupCard(group));
  panel.append(grid);

  const gaps = execution?.gaps ?? [];
  if (gaps.length || !boardAvailable) {
    const gapCard = h("div", { class: "campaign-card" });
    gapCard.append(h("h3", { text: "Honest gaps" }));
    const ul = h("ul", { class: "small muted" });
    if (!boardAvailable) ul.append(h("li", { text: `Campaign-board endpoint unavailable (${state.board?.status ?? "not registered"}): ${state.board?.error ?? "per-item review and Instagram/carousel production are unavailable."}` }));
    for (const gap of gaps) ul.append(h("li", { text: gap }));
    gapCard.append(ul);
    panel.append(gapCard);
  }

  const landing = execution?.package?.artifacts?.find((artifact) => artifact.kind === "landing");
  const supporting = landing ? [
    h("p", {}, [h("strong", { text: landing.content?.headline ?? "Landing preview" })]),
    h("p", { text: landing.content?.audience ?? "" }),
    h("p", { text: landing.content?.promise ?? "" }),
    h("p", { class: "mono", text: `Action: ${landing.content?.action?.type ?? "—"} → ${landing.content?.action?.endpoint ?? "—"} · consent required: ${landing.content?.action?.consentRequired ? "yes" : "no"}` }),
  ] : "No supporting landing preview stored.";

  renderInspectorDetails(inspector, "Active coordination", [
    {
      title: "Operations lead",
      content: "Assigns dependencies and checks the required deliverables. Local jobs run deterministically; no invented concurrent agents.",
    },
    {
      title: "Creative director",
      content: "Checks style and content alignment on the same approved brief.",
    },
    {
      title: "Next handoff",
      content: "Editor + independent reviewer inspect exact revisions in Editorial & QA.",
    },
    {
      title: "Supporting landing preview",
      content: supporting,
    },
  ], "Outputs appear only when actually produced. No fake agent activity or model identity.");
}

function renderQaFocus(panel, inspector, ctx) {
  const strategy = ctx.strategy;
  const execution = ctx.execution;
  const board = ctx.board;
  const boardAvailable = ctx.boardAvailable;
  const rooms = deriveRoomStates({ strategy, execution, board, replayProjection: null, replay: false });
  const groups = deriveAssetGroups({ board, execution });
  const pkg = execution?.package ?? null;
  const counts = { passed: 0, rejected: 0, pending: 0, missing: 0 };
  for (const group of groups) {
    if (group.status === "missing" || group.status === "incomplete") { counts.missing += 1; continue; }
    for (const asset of group.assets) {
      const decision = reviewDecisionOf(asset.review);
      if (decision === "pass") counts.passed += 1;
      else if (decision === "reject") counts.rejected += 1;
      else counts.pending += 1;
    }
  }

  panel.append(h("div", { class: "campaign-panel-head" }, [
    h("div", {}, [
      h("h2", { text: "Review evidence and revisions" }),
      h("p", { text: "Separate editor and reviewer roles. Reject only the affected asset with a reason, then re-review its exact revision." }),
    ]),
    stagePillFor(rooms, "qa"),
  ]));
  panel.append(h("div", { class: "campaign-row" }, [
    pill(`${counts.passed} passed`, counts.passed ? "passed" : "draft"),
    pill(`${counts.pending} pending`, counts.pending ? "active" : "draft"),
    pill(`${counts.rejected} rejected`, counts.rejected ? "rejected" : "draft"),
    pill(`${counts.missing} missing/incomplete`, counts.missing ? "missing" : "draft"),
    boardAvailable ? pill("Per-item board review", "passed") : pill("Board endpoint unavailable", "blocked"),
  ]));

  if (pkg?.staleReasons?.length) {
    const notice = h("div", { class: "campaign-notice is-danger" });
    notice.append(h("strong", { text: "Package returned to review: " }));
    notice.append(pkg.staleReasons.map((reason) => reason.message ?? reason.code ?? "stale").join(" "));
    panel.append(notice);
  }

  if (boardAvailable) {
    const list = h("div", { class: "campaign-stack" });
    for (const group of groups) {
      if (group.status === "missing" || group.status === "incomplete") {
        const row = h("div", { class: "campaign-card" });
        row.append(h("div", { class: "campaign-card-head" }, [
          h("h3", { text: group.label }),
          pill(statusLabel(group.status), group.status),
        ]));
        row.append(h("p", { class: "muted small", text: `${group.summary}${group.issues?.length ? ` ${group.issues.join(" ")}` : ""} Produce the current asset before it can pass.` }));
        list.append(row);
        continue;
      }
      for (const asset of group.assets) {
        const decision = assetReviewDecision(asset);
        const staleAsset = decision === "stale";
        const label = group.key === "instagram"
          ? `${group.label} ${asset.kind === "graphic" ? "graphic" : "caption"}`
          : group.label;
        const row = h("div", { class: "campaign-card" });
        row.append(h("div", { class: "campaign-card-head" }, [
          h("div", {}, [
            h("h3", { text: label }),
            h("div", { class: "small muted" }, [`Revision ${asset.revision ?? "—"} · hash ${short(asset.contentHash, 14)} · ${asset.source}`]),
          ]),
          pill(staleAsset ? "Stale" : decision === "pass" ? "Passed" : decision === "reject" ? "Rejected" : "Pending", staleAsset ? "stale" : decision === "pass" ? "passed" : decision === "reject" ? "rejected" : "draft"),
        ]));
        if (staleAsset) {
          row.append(h("p", { class: "campaign-notice is-danger", text: `Stale asset: ${(asset.staleReasons ?? []).map((reason) => reason.message ?? reason.code).join(" ") || "re-produce current assets before review."}` }));
        }
        if (asset.review) {
          row.append(h("p", { class: "campaign-review-reason", text: `Recorded review: ${asset.review.decision ?? asset.review.status ?? "recorded"}${asset.review.reason ? ` — ${asset.review.reason}` : ""}${asset.review.reviewedAt ? ` (${fmtTime(asset.review.reviewedAt)})` : ""}` }));
        }
        const reviewRow = h("div", { class: "campaign-review-row" });
        const reasonInput = h("input", { type: "text", maxlength: 500, placeholder: "Specific review reason (20–500 characters)", "aria-label": `Review reason for ${label}` });
        const reasonField = h("label", { class: "campaign-field" }, ["Review reason", reasonInput]);
        const passBtn = h("button", {
          type: "button",
          class: "campaign-btn campaign-btn-primary",
          "data-campaign-write": "",
          disabled: state.busy || isReplay() || decision === "pass" || staleAsset,
          text: decision === "pass" ? "Passed" : staleAsset ? "Stale" : "Pass exact revision",
        });
        passBtn.addEventListener("click", () => void reviewAsset(asset, "pass", reasonInput.value));
        const rejectBtn = h("button", {
          type: "button",
          class: "campaign-btn campaign-btn-danger",
          "data-campaign-write": "",
          disabled: state.busy || isReplay() || decision === "reject" || staleAsset,
          text: decision === "reject" ? "Rejected" : "Reject",
        });
        rejectBtn.addEventListener("click", () => void reviewAsset(asset, "reject", reasonInput.value));
        reviewRow.append(reasonField, passBtn, rejectBtn);
        row.append(reviewRow);
        list.append(row);
      }
    }
    panel.append(list);
  } else {
    const fallback = h("div", { class: "campaign-card" });
    fallback.append(h("div", { class: "campaign-card-head" }, [
      h("h3", { text: "Classic execution package review (fallback)" }),
      pill("Package-level", "partial"),
    ]));
    fallback.append(h("div", { class: "campaign-notice is-warn", text: "Per-item review requires the campaign-board endpoint, which is unavailable on this server build. The existing execution review is package-level and remains the authority." }));
    if (!pkg) {
      fallback.append(h("p", { class: "muted", text: "No execution package has been produced yet." }));
    } else {
      fallback.append(metaList([
        { label: "Package revision", value: h("code", { text: pkg.revision }) },
        { label: "Ready", value: pkg.ready ? "Yes" : "No" },
        { label: "Review decision", value: pkg.review ? `${pkg.review.decision} — ${pkg.review.reason ?? ""} (${fmtTime(pkg.review.reviewedAt)})` : "None recorded" },
        { label: "Stale", value: pkg.stale ? (pkg.staleReasons ?? []).map((r) => r.message ?? r.code).join(" ") : "No" },
      ]));
      const reviewRow = h("div", { class: "campaign-review-row" });
      const reasonInput = h("input", { type: "text", maxlength: 500, placeholder: "Specific review reason (20–500 characters)", "aria-label": "Execution package review reason" });
      const reasonField = h("label", { class: "campaign-field" }, ["Package review reason", reasonInput]);
      const rejectBtn = h("button", { type: "button", class: "campaign-btn campaign-btn-danger", "data-campaign-write": "", disabled: state.busy || isReplay(), text: "Record package rejection" });
      rejectBtn.addEventListener("click", () => void reviewExecutionPackage("reject", reasonInput.value));
      const passBtn = h("button", { type: "button", class: "campaign-btn campaign-btn-primary", "data-campaign-write": "", disabled: state.busy || isReplay() || !pkg.ready, text: "Record package pass" });
      passBtn.addEventListener("click", () => void reviewExecutionPackage("pass", reasonInput.value));
      reviewRow.append(reasonField, rejectBtn, passBtn);
      fallback.append(reviewRow);
    }
    panel.append(fallback);
  }

  const revisionEvents = ctx.events.filter((event) => ["artifact.revised", "review.completed", "execution.stale"].includes(event.type)).slice(-8).reverse();
  renderInspectorDetails(inspector, "Review rules", [
    {
      title: "Editor",
      content: "Voice, clarity and channel adaptation. Edits create a new exact revision.",
    },
    {
      title: "Reviewer",
      content: "Claims, evidence, rights, accessibility and CTA. A pass is bound to the current content hash.",
    },
    {
      title: "Revision scope",
      content: "Return only failed files to their owner. Recheck exact revisions; editing invalidates the package approval.",
    },
    {
      title: "Recent revision events",
      content: revisionEvents.length ? revisionEvents.map((event) => eventCard(event)) : "No revision or review events recorded yet.",
    },
  ], "No approval until the required artifact set passes review.");
}

function approvalManifestNode(approval) {
  if (!approval || typeof approval !== "object") return h("p", { class: "muted small", text: "No approval manifest recorded." });
  const wrap = h("div", { class: "campaign-stack" });
  const items = [];
  for (const key of ["id", "revision", "packageRevision", "strategyRevision", "creativeRevision", "voiceRevision", "contentHash", "confirmedBy", "approvedBy"]) {
    if (approval[key] !== undefined && approval[key] !== null) items.push({ label: key, value: String(approval[key]) });
  }
  if (approval.approvedAt) items.push({ label: "approvedAt", value: fmtTime(approval.approvedAt) });
  if (approval.publicationAuthorized !== undefined) {
    items.push({ label: "publicationAuthorized", value: approval.publicationAuthorized ? "Yes" : "No — approval is not publication" });
  }
  const artifacts = approval.artifacts ?? approval.manifest?.artifacts;
  if (Array.isArray(artifacts)) {
    items.push({ label: "Manifest artifacts", value: `${artifacts.length} exact revision${artifacts.length === 1 ? "" : "s"}` });
  }
  if (!items.length) items.push({ label: "Manifest", value: JSON.stringify(approval).slice(0, 500) });
  wrap.append(metaList(items));
  if (Array.isArray(artifacts) && artifacts.length) {
    const ul = h("ul", { class: "small muted" });
    for (const ref of artifacts) {
      ul.append(h("li", { text: `${ref.kind ?? "artifact"} · ${short(ref.id ?? ref.artifactId, 12)} · rev ${short(ref.revision, 12)} · hash ${short(ref.contentHash, 12)}` }));
    }
    wrap.append(ul);
  }
  return wrap;
}

function renderHandoffSection(execution, strategy) {
  const container = h("div", { class: "campaign-stack" });
  const handoff = execution?.handoff ?? null;
  if (handoff) {
    container.append(h("div", { class: "campaign-card" }, [
      h("div", { class: "campaign-card-head" }, [
        h("h3", { text: "Manual handoff" }),
        pill(handoff.sent ? "Sent" : "Not sent", handoff.sent ? "blocked" : "partial"),
      ]),
      metaList([
        { label: "Delivery", value: handoff.delivery ?? "manual-composer" },
        { label: "Sent", value: handoff.sent ? "Yes" : "No — Pilot did not send or publish" },
        { label: "Authorized at", value: fmtTime(handoff.authorizedAt) },
        { label: "Package revision", value: h("code", { text: handoff.packageRevision ?? "—" }) },
        { label: "X variant", value: `${short(handoff.xVariantId, 12)} · revision ${short(handoff.xRevision, 12)}` },
        { label: "Receipt", value: handoff.receipt ? `Recorded ${fmtTime(handoff.receipt.publishedAt ?? handoff.receipt.recordedAt)}` : "Missing — no publication receipt recorded" },
        { label: "Composer link", value: handoff.composerUrl ? externalLink(handoff.composerUrl, "Existing manual X composer link (owner action only)") : null },
      ]),
    ]));
  } else {
    container.append(h("div", { class: "campaign-notice", text: "No manual handoff recorded. Handoff is separate from approval and is never automatic." }));
  }
  const release = execution?.release ?? null;
  container.append(h("div", { class: "campaign-card" }, [
    h("h3", { text: "Product release event" }),
    release
      ? metaList([
        { label: "Commit", value: h("code", { text: release.commit ?? "—" }) },
        { label: "Released at", value: fmtTime(release.releasedAt) },
        { label: "Confirmed by", value: release.confirmedBy ?? "owner" },
        { label: "Read-only", value: release.readOnly ? "Yes" : "No" },
        { label: "Repository access", value: release.repoAccess ? "Yes" : "No" },
      ])
      : h("p", { class: "muted small", text: "No owner-confirmed product release event recorded." }),
  ]));
  const learning = execution?.learning ?? null;
  container.append(h("div", { class: "campaign-card" }, [
    h("h3", { text: "Measured outcomes & next test" }),
    learning
      ? [
        h("p", { class: "small muted", text: learning.missing ? "Measured outcomes are missing (not zero). No result is invented." : "Outcomes come from existing owner-recorded observations and receipts." }),
        learning.nextTest ? h("p", { class: "small", text: `Next test: ${learning.nextTest}` }) : null,
      ]
      : h("p", { class: "muted small", text: "No learning projection available." }),
  ]));
  const receipts = strategy?.publicationReceipts ?? [];
  container.append(h("div", { class: "campaign-card" }, [
    h("h3", { text: "Publication receipts" }),
    receipts.length
      ? metaList(receipts.map((receipt, index) => ({ label: `Receipt ${index + 1}`, value: `${receipt.channel ?? "channel"} · ${receipt.revision ? short(receipt.revision, 12) : "revision"} · ${receipt.url ?? receipt.publishedAt ?? "recorded"}` })))
      : h("p", { class: "muted small", text: "No publication receipts recorded (none, not zero)." }),
  ]));
  return container;
}

function renderApprovalFocus(panel, inspector, ctx) {
  const strategy = ctx.strategy;
  const execution = ctx.execution;
  const board = ctx.board;
  const boardAvailable = ctx.boardAvailable;
  const rooms = deriveRoomStates({ strategy, execution, board, replayProjection: null, replay: false });
  const groups = deriveAssetGroups({ board, execution });
  const present = groups.filter((group) => group.status !== "missing" && group.status !== "incomplete").length;
  const passedGroups = groups.filter((group) => group.status === "passed" || group.status === "approved").length;
  const ready = canFinalApprove(board);

  panel.append(h("div", { class: "campaign-panel-head" }, [
    h("div", {}, [
      h("h2", { text: "Campaign package approval" }),
      h("p", { text: "Final approval is exact-revision bound, separate from per-item review and never implies publication or spend." }),
    ]),
    stagePillFor(rooms, "review"),
  ]));

  const pkgCard = h("div", { class: `campaign-card${ready ? " is-active" : ""}` });
  const approvalStateLabel = board?.approval ? "Approved" : board?.approvalReady ? "Ready to approve" : board?.ready ? "Ready" : boardAvailable ? "Not ready" : "Board unavailable";
  const approvalStateClass = board?.approval ? "approved" : board?.approvalReady || board?.ready ? "ready" : "wait";
  pkgCard.append(h("div", { class: "campaign-card-head" }, [
    h("h3", { text: "Exact package" }),
    pill(approvalStateLabel, approvalStateClass),
  ]));
  if (boardAvailable) {
    pkgCard.append(metaList([
      { label: "Package revision", value: h("code", { text: board.packageRevision ?? "—" }) },
      { label: "Deliverables present", value: `${present} of 5 channel deliverables` },
      { label: "Reviewed groups", value: `${passedGroups} of 5 passed/approved` },
      { label: "All six assets passed", value: board.allPassed ? "Yes" : "No" },
      { label: "Ready for approval (precondition)", value: board.approvalReady ? "Yes — backend green" : "No — pending review, rejection, stale input or missing assets" },
      { label: "Approved & current", value: board.ready ? "Yes" : "No" },
      { label: "Missing kinds", value: (board.missingKinds ?? []).length ? (board.missingKinds ?? []).join(", ") : "None" },
      { label: "Stale reasons", value: (board.staleReasons ?? []).length ? (board.staleReasons ?? []).map((reason) => reason.message ?? reason.code).join(" ") : "None" },
      { label: "Approval history", value: `${(board.approvalHistory ?? []).length} prior manifest(s)` },
    ]));
    if (board.approval) {
      pkgCard.append(h("h4", { text: "Approval manifest" }));
      pkgCard.append(approvalManifestNode(board.approval));
    } else {
      pkgCard.append(h("p", { class: "muted small", text: "Final approval is only available when the backend reports ready and every required asset passes at its current content hash." }));
    }
    const approveBtn = h("button", {
      type: "button",
      class: "campaign-btn campaign-btn-primary",
      "data-campaign-write": "",
      disabled: !ready || state.busy || isReplay(),
      text: board.approval ? "Package approved" : ready ? "Approve exact package" : "Backend not green",
    });
    approveBtn.addEventListener("click", () => void approvePackage());
    pkgCard.append(approveBtn);
    pkgCard.append(h("p", { class: "small muted", text: "Approval only. Publishing, handoff, scheduling and spending remain separate. No post is sent." }));
  } else {
    pkgCard.append(h("div", { class: "campaign-notice is-warn", text: "Final exact package approval requires the campaign-board endpoint, which is unavailable on this server build. Use the classic review queue for existing execution package review and manual handoff." }));
    if (execution?.package) {
      pkgCard.append(metaList([
        { label: "Execution package", value: h("code", { text: execution.package.revision ?? "—" }) },
        { label: "Ready", value: execution.package.ready ? "Yes" : "No" },
        { label: "Review", value: execution.package.review ? `${execution.package.review.decision} — ${execution.package.review.reason ?? execution.package.review.reason ?? ""}` : "None recorded" },
      ]));
    }
    pkgCard.append(internalLink(strategy.approval?.reviewUrl ?? "/factory", "Open classic review queue →"));
  }
  panel.append(pkgCard);

  panel.append(renderHandoffSection(execution, strategy));

  const note = h("div", { class: "campaign-notice" }, [
    h("strong", { text: "Boundary: " }),
    "Stored evidence, missing data and blocked states are labeled. Approval is not publication; no real send, spend or deployment happens here.",
  ]);
  panel.append(note);

  renderInspectorDetails(inspector, "Campaign receipt", [
    {
      title: "Research",
      content: `${strategy.sources?.fetched ?? 0} of ${strategy.sources?.total ?? 0} sources retrieved${strategy.sources?.blocked ? ` · ${strategy.sources.blocked} blocked` : ""}. Evidence brief and limitations attached.`,
    },
    {
      title: "Strategy",
      content: strategy.approval ? `Approved revision ${short(strategy.approval.revision, 16)} · campaign ${short(strategy.approval.campaignId, 10)}` : "Strategy not approved yet.",
    },
    {
      title: "Creative",
      content: execution?.creative?.selected ? `Style selected · creative revision ${short(execution.creative.selected.creativeRevision, 14)}` : "No creative selection recorded.",
    },
    {
      title: "Quality",
      content: `${passedGroups} of 5 channel deliverables passed or approved.`,
    },
    {
      title: "Handoff & receipts",
      content: execution?.handoff ? `Manual handoff: ${execution.handoff.delivery ?? "manual-composer"} · sent: ${execution.handoff.sent ? "yes" : "no"} · receipt: ${execution.handoff.receipt ? "recorded" : "missing"}` : "No handoff recorded.",
    },
  ], "Approval only. Publishing and spending remain separate.");
}

function renderFocus() {
  const ctx = currentContext();
  const stageDef = STAGE_DEFS.find((stage) => stage.id === state.stage) ?? STAGE_DEFS[0];
  const eyebrow = byId("campaign-focus-eyebrow");
  const title = byId("campaign-focus-title");
  const sub = byId("campaign-focus-subtitle");
  const panel = byId("campaign-stage-panel");
  const inspector = byId("campaign-inspector");
  const layout = document.querySelector(".campaign-focus-layout");
  const showOutcome = !ctx.replay && Boolean(ctx.strategy) && outcomeReady(ctx) && !state.focusProcess;
  layout?.classList.toggle("is-outcome", showOutcome);
  if (showOutcome) {
    eyebrow.textContent = "Outcome · Focus";
    title.textContent = "Your campaign, as it will appear";
    sub.textContent = "The finished package, rendered as the post it will become. Preview only — nothing is published.";
    clear(panel);
    clear(inspector);
    return renderOutcome(panel, ctx);
  }
  eyebrow.textContent = ctx.replay ? "Replay · read-only · Focus" : "Active work · Focus";
  title.textContent = stageDef.title;
  sub.textContent = stageDef.subtitle;
  renderStageRail(byId("campaign-stage-rail"));
  clear(panel);
  clear(inspector);
  if (ctx.replay) return renderReplayFocus(panel, inspector, stageDef);
  if (!ctx.strategy) return renderNoRun(panel, inspector);
  switch (stageDef.id) {
    case "research": return renderResearchFocus(panel, inspector, ctx);
    case "strategy": return renderStrategyFocus(panel, inspector, ctx);
    case "voice": return renderVoiceFocus(panel, inspector, ctx);
    case "production": return renderProductionFocus(panel, inspector, ctx);
    case "qa": return renderQaFocus(panel, inspector, ctx);
    case "approval": return renderApprovalFocus(panel, inspector, ctx);
    default: return renderResearchFocus(panel, inspector, ctx);
  }
}

/* ==========================================================================
   Review mode: native platform-aware cards, detail, edit, download, review
   ========================================================================== */

function findGroupForAsset(groups, assetId) {
  for (const group of groups) {
    const asset = group.assets.find((entry) => entry.id === assetId);
    if (asset) return { group, asset };
  }
  return null;
}

function openReviewDetail(group, asset) {
  state.mode = "review";
  state.stage = "approval";
  state.detailGroup = group?.key ?? null;
  state.detailAssetId = asset?.id ?? null;
  renderAll();
}

function renderPackageCard(groups, ctx) {
  const board = ctx.board;
  const boardAvailable = ctx.boardAvailable;
  const ready = canFinalApprove(board);
  const approved = Boolean(board?.approval);
  const passedGroups = groups.filter((group) => group.status === "passed" || group.status === "approved").length;
  const presentGroups = groups.filter((group) => group.status !== "missing" && group.status !== "incomplete").length;
  const card = h("div", { class: `campaign-package-card${approved ? " is-approved" : ready ? " is-ready" : ""}` });
  const packagePill = approved ? "Approved" : ready ? "Ready to approve" : boardAvailable ? "Not ready" : "Unavailable";
  card.append(h("div", { class: "campaign-row-between" }, [
    h("h3", { text: "Campaign package" }),
    pill(packagePill, approved ? "approved" : ready ? "ready" : "wait"),
  ]));
  card.append(h("p", {
    class: "muted small",
    text: approved
      ? "One approved strategy. Five channel deliverables."
      : `${presentGroups} of 5 deliverables present · ${passedGroups} reviewed. Final approval requires the backend to report all six assets passed and no stale inputs.`,
  }));
  if (boardAvailable) {
    card.append(h("p", { class: "package-rev", text: `Package revision: ${board.packageRevision ?? "—"}` }));
    if ((board.staleReasons ?? []).length) {
      card.append(h("p", { class: "small danger", text: `Stale: ${(board.staleReasons ?? []).map((reason) => reason.message ?? reason.code).join(" ")}` }));
    }
    if ((board.missingKinds ?? []).length) {
      card.append(h("p", { class: "small muted", text: `Missing: ${(board.missingKinds ?? []).join(", ")}` }));
    }
    if (approved) card.append(approvalManifestNode(board.approval));
    const approveBtn = h("button", {
      type: "button",
      class: "campaign-btn campaign-btn-primary",
      "data-campaign-write": "",
      disabled: !ready || state.busy || isReplay(),
      text: approved ? "Package approved" : ready ? "Approve package" : "Backend not green",
    });
    approveBtn.addEventListener("click", () => void approvePackage());
    card.append(approveBtn);
    card.append(h("p", { class: "small muted", text: "Approval only. Publishing and spending remain separate." }));
  } else {
    card.append(h("p", { class: "small muted", text: "Final package approval requires the campaign-board endpoint, which is unavailable on this build." }));
    card.append(internalLink("/factory", "Open classic review queue →"));
  }
  const qaBtn = h("button", { type: "button", class: "campaign-btn campaign-btn-small", text: "Open Editorial & QA" });
  qaBtn.addEventListener("click", () => goToStage("qa"));
  card.append(qaBtn);
  return card;
}

function renderReviewDesk(el, groups, ctx) {
  const boardAvailable = ctx.boardAvailable;
  const board = ctx.board;
  const head = h("div", { class: "campaign-panel-head" }, [
    h("div", {}, [
      h("h2", { text: "Five channel-ready deliverables" }),
      h("p", { text: "Original platform-aware previews. Open a card for full text, rendered graphic/slides, exact downloads, edits and per-item review." }),
    ]),
    h("div", { class: "campaign-row" }, [
      pill(boardAvailable ? (board.approval ? "Approved" : board.approvalReady ? "Ready to review" : "Review in progress") : "Campaign board unavailable", boardAvailable ? (board.approval ? "approved" : board.approvalReady ? "ready" : "active") : "blocked"),
    ]),
  ]);
  el.append(head);
  if (!boardAvailable) {
    el.append(h("div", { class: "campaign-notice is-warn" }, [
      h("strong", { text: "Campaign-board endpoint unavailable. " }),
      `Per-item review, Instagram caption and carousel are unavailable on this server build (${state.board?.status ?? "not registered"}). Existing execution artifacts are shown below; use Focus → Editorial & QA for package-level execution review.`,
    ]));
  }
  const desk = h("div", { class: "campaign-review-desk" });
  for (const group of groups) desk.append(renderGroupCard(group));
  desk.append(renderPackageCard(groups, ctx));
  el.append(desk);
  const foot = h("div", { class: "campaign-row-between" });
  foot.append(h("p", { class: "muted small", text: "Review decisions are bound to the exact revision and content hash shown on each card. Editing an item invalidates that item and package approval." }));
  const qaBtn = h("button", { type: "button", class: "campaign-btn", text: "Open Editorial & QA" });
  qaBtn.addEventListener("click", () => goToStage("qa"));
  foot.append(qaBtn);
  el.append(foot);
}

function renderFullPreview(group, asset) {
  const host = h("div", { class: "campaign-detail-preview" });
  if (!asset) {
    host.append(h("div", { class: "campaign-notice is-danger", text: `${group.label} is missing or incomplete. ${group.summary}${group.issues?.length ? ` ${group.issues.join(" ")}` : ""}` }));
    return host;
  }
  if (group.key === "x" || group.key === "linkedin") {
    const body = h("div", { class: "campaign-artifact-body" });
    const product = state.profile?.product ?? state.strategy?.profileSnapshot?.product ?? "Pilot";
    const initials = String(product).split(/\s+/).map((word) => word[0]).join("").slice(0, 2).toUpperCase() || "GL";
    body.append(h("div", { class: "author-line" }, [
      h("span", { class: "author-avatar", "aria-hidden": "true", text: initials }),
      h("span", {}, [h("strong", { text: product }), " · founder post"]),
    ]));
    const content = asset.content ?? {};
    if (typeof content === "object" && content.hook) {
      body.append(h("p", { class: "detail-full-text", text: content.hook }));
      if (content.body) body.append(h("p", { class: "detail-full-text", text: content.body }));
      if (content.cta) body.append(h("div", { class: "cta-line", text: content.cta }));
    } else {
      body.append(h("p", { class: "detail-full-text", text: assetPrimaryText(asset) }));
    }
    body.append(h("div", { class: "small muted", text: `${group.platform} · platform-aware preview, no platform branding or impersonation` }));
    host.append(body);
    return host;
  }
  if (group.key === "instagram") {
    const graphic = group.assets.find((entry) => entry.kind === "graphic");
    const ig = group.assets.find((entry) => entry.kind === "social-ig");
    if (graphic) {
      const media = h("div", { class: "campaign-artifact-media" });
      renderSvgInto(media, typeof graphic.content === "string" ? graphic.content : graphic.content?.svg, "Instagram graphic (original template)");
      host.append(media);
    } else host.append(h("div", { class: "campaign-notice is-danger", text: "Instagram graphic is missing." }));
    if (ig) {
      const caption = h("div", { class: "campaign-artifact-body" });
      caption.append(h("div", { class: "small muted", text: "Instagram caption" }));
      caption.append(h("p", { class: "detail-full-text", text: assetPrimaryText(ig) }));
      host.append(caption);
    } else host.append(h("div", { class: "campaign-notice is-danger", text: "Instagram caption is missing." }));
    return host;
  }
  if (group.key === "carousel") {
    const content = asset.content ?? {};
    const slides = Array.isArray(content.slides) ? content.slides : [];
    if (!slides.length) host.append(h("div", { class: "campaign-notice is-danger", text: `Carousel slides missing (${group.issues?.join(" ") ?? "needs 4–6 rendered slides"}).` }));
    else {
      const grid = h("div", { class: "campaign-slide-detail" });
      slides.forEach((slide, index) => {
        const figure = h("figure", {});
        const media = h("div", { class: "campaign-artifact-media" });
        renderSvgInto(media, slide.svg, slide.title ?? `Carousel slide ${index + 1}`);
        figure.append(media);
        const caption = h("figcaption", {}, [
          h("span", { text: `${index + 1}. ${slide.title ?? "Slide"} · ${short(slide.contentHash, 10)}` }),
        ]);
        const slideHref = assetDownloadHref(asset, index + 1);
        if (slideHref) caption.append(h("a", { class: "campaign-link", href: slideHref, download: true, text: "Download slide" }));
        figure.append(caption);
        grid.append(figure);
      });
      host.append(grid);
    }
    if (content.caption) {
      const caption = h("div", { class: "campaign-artifact-body" });
      caption.append(h("div", { class: "small muted", text: "Carousel caption" }));
      caption.append(h("p", { class: "detail-full-text", text: content.caption }));
      host.append(caption);
    }
    return host;
  }
  if (group.key === "blog") {
    const paper = h("div", { class: "campaign-artifact-body is-paper" });
    renderArticleInto(paper, assetPrimaryText(asset), { paper: true });
    host.append(paper);
    return host;
  }
  return host;
}

function renderAssetEditor(asset, ctx) {
  const isBoardAsset = asset.source === "campaign-board";
  let mode = null;
  let maxLength = 20000;
  if (isBoardAsset) {
    if (asset.editable === false || asset.kind === "graphic") mode = null;
    else if (asset.kind === "social-x" || asset.kind === "social-linkedin") { mode = "hook"; maxLength = 125; }
    else if (asset.kind === "social-ig" || asset.kind === "carousel") { mode = "caption"; maxLength = 2200; }
    else if (asset.kind === "article") { mode = "article"; maxLength = 20000; }
  } else if (asset.kind === "article") {
    mode = "article";
    maxLength = 20000;
  } else if ((asset.kind === "social-x" || asset.kind === "social-linkedin") && asset.variantId) {
    mode = "hook";
    maxLength = 125;
  }
  if (!mode) {
    return h("div", { class: "campaign-notice" }, [
      h("strong", { text: "Editing not available here. " }),
      asset.kind === "graphic"
        ? "The original template SVG is immutable in this view; download the exact file or change the creative style to regenerate."
        : "This server build has no edit route for this artifact. Download the exact file; use the classic workspace where supported.",
    ]);
  }
  const wrapper = h("div", { class: "campaign-editor" });
  const currentText = mode === "hook"
    ? (asset.content?.hook ?? assetPrimaryText(asset))
    : mode === "caption"
      ? (asset.content?.caption ?? "")
      : assetPrimaryText(asset);
  const label = mode === "hook"
    ? "Edit opening hook (1–125 characters; existing draft edit authority, body and CTA stay bound)"
    : mode === "caption"
      ? "Edit caption (1–2200 characters; slides/graphic keep their exact bytes and hashes)"
      : "Edit exact article text (Markdown; creates a new revision and invalidates this asset and package approval)";
  wrapper.append(h("label", { class: "campaign-field" }, [label]));
  const field = h(mode === "hook" ? "input" : "textarea", {
    maxlength: maxLength,
    "aria-label": `Edit ${asset.kind} text`,
  });
  if (mode === "hook") field.type = "text";
  else field.rows = mode === "article" ? 12 : 6;
  field.value = currentText;
  const counter = h("span", { class: "small muted", text: `${currentText.length} / ${maxLength} characters` });
  field.addEventListener("input", () => { counter.textContent = `${field.value.length} / ${maxLength} characters`; });
  wrapper.append(field);
  const actions = h("div", { class: "campaign-form-actions" });
  const save = h("button", {
    type: "button",
    class: "campaign-btn campaign-btn-primary",
    "data-campaign-write": "",
    disabled: state.busy || isReplay() || !asset.contentHash,
    text: state.busy ? "Saving…" : "Save as new revision",
  });
  save.addEventListener("click", () => void saveAssetEdit(asset, field.value));
  actions.append(save, counter);
  wrapper.append(actions);
  wrapper.append(h("p", { class: "small muted", text: `Current content hash: ${asset.contentHash ?? "—"}. Editing creates a new exact revision and requires re-review.` }));
  return wrapper;
}

function renderReviewDetail(el, groups, group, asset) {
  const ctx = currentContext();
  const boardAvailable = ctx.boardAvailable;
  const board = ctx.board;
  const head = h("div", { class: "campaign-detail-head" });
  const left = h("div", {});
  const back = h("button", { type: "button", class: "campaign-btn campaign-btn-small", text: "← Back to desk" });
  back.addEventListener("click", () => { state.detailAssetId = null; state.detailGroup = null; renderAll(); });
  left.append(back);
  left.append(h("h2", { text: `${group.label} · ${group.platform}` }));
  left.append(h("p", { class: "small muted", text: asset ? `Exact revision ${asset.revision ?? "—"} · content hash ${asset.contentHash ?? "—"} · source ${asset.source}` : group.summary }));
  head.append(left);
  head.append(pill(statusLabel(group.status), group.status));
  el.append(head);

  const tabs = h("div", { class: "campaign-detail-tabs", role: "group", "aria-label": "Switch deliverable" });
  for (const entry of groups) {
    const tab = h("button", { type: "button", "aria-pressed": String(entry.key === group.key), text: entry.label });
    tab.addEventListener("click", () => openReviewDetail(entry, entry.assets[0] ?? null));
    tabs.append(tab);
  }
  el.append(tabs);

  const detail = h("div", { class: "campaign-detail" });
  const grid = h("div", { class: "campaign-detail-grid" });
  grid.append(renderFullPreview(group, asset));

  const info = h("div", { class: "campaign-detail-info" });
  if (!asset) {
    info.append(h("div", { class: "campaign-notice is-danger", text: `${group.label} is missing or incomplete. ${group.issues?.join(" ") ?? ""}` }));
    const prodBtn = h("button", { type: "button", class: "campaign-btn campaign-btn-primary", text: "Open Production Floor" });
    prodBtn.addEventListener("click", () => goToStage("production"));
    info.append(prodBtn);
  } else {
    const decision = reviewDecisionOf(asset.review);
    const sectionDetails = h("div", { class: "detail-section" });
    sectionDetails.append(h("h4", { text: "Asset details" }));
    const dl = h("dl");
    const add = (label, value) => {
      const dd = h("dd");
      if (value instanceof Node) dd.append(value);
      else dd.textContent = value === null || value === undefined || value === "" ? "—" : String(value);
      dl.append(h("dt", { text: label }), dd);
    };
    add("Asset ID", asset.id);
    add("Kind", asset.kind);
    add("Source", asset.source);
    add("Revision", asset.revision ?? "—");
    add("Content hash", asset.contentHash ?? "—");
    add("Media type", asset.mediaType ?? "—");
    add("Rights", asset.rightsStatus ?? "Not recorded");
    add("Created", fmtTime(asset.createdAt));
    add("Review", asset.review ? `${decision ?? "recorded"}${asset.review.reason ? ` — ${asset.review.reason}` : ""}${asset.review.reviewedAt ? ` (${fmtTime(asset.review.reviewedAt)})` : ""}` : "Pending review");
    if (asset.sourceRefs?.length) {
      const refs = h("span");
      asset.sourceRefs.forEach((url, index) => { if (index) refs.append(", "); refs.append(externalLink(url, url)); });
      add("Source refs", refs);
    } else add("Source refs", "None");
    const lineage = asset.lineage ?? {};
    if (Object.keys(lineage).length) {
      add("Strategy revision", lineage.strategyRevision ?? "—");
      add("Concept", lineage.conceptId ?? "—");
      add("Creative revision", lineage.creativeRevision ?? "—");
      add("Creative option", lineage.creativeOptionId ?? "—");
      add("Campaign", lineage.campaignId ?? "—");
    }
    add("Render method", asset.kind === "graphic" || asset.kind === "carousel" ? "Original template-rendered SVG" : "Stored exact artifact");
    sectionDetails.append(dl);
    info.append(sectionDetails);

    const downloadSection = h("div", { class: "detail-section" });
    downloadSection.append(h("h4", { text: "Exact download" }));
    const dlRow = h("div", { class: "campaign-artifact-actions" });
    for (const entry of group.assets) {
      const href = assetDownloadHref(entry);
      if (href) {
        const label = group.assets.length > 1
          ? `Download ${entry.kind === "graphic" ? "graphic" : "caption"} exact`
          : "Download exact artifact";
        dlRow.append(h("a", { class: "campaign-btn campaign-btn-secondary", href, download: true, text: label }));
      }
    }
    if (asset.kind === "carousel" && asset.source === "campaign-board" && asset.content?.slides?.length) {
      asset.content.slides.forEach((slide, index) => {
        const slideHref = assetDownloadHref(asset, index + 1);
        if (slideHref) dlRow.append(h("a", { class: "campaign-btn campaign-btn-small campaign-btn-secondary", href: slideHref, download: true, text: `Slide ${index + 1}` }));
      });
    }
    downloadSection.append(dlRow);
    info.append(downloadSection);

    const editSection = h("div", { class: "detail-section" });
    editSection.append(h("h4", { text: "Edit exact text" }));
    editSection.append(renderAssetEditor(asset, ctx));
    info.append(editSection);

    const reviewSection = h("div", { class: "detail-section" });
    reviewSection.append(h("h4", { text: "Per-item review" }));
    if (boardAvailable) {
      for (const entry of group.assets) {
        const entryDecision = assetReviewDecision(entry);
        const entryStale = entryDecision === "stale";
        const entryLabel = group.assets.length > 1
          ? `${group.label} ${entry.kind === "graphic" ? "graphic" : "caption"}`
          : group.label;
        const reasonInput = h("input", { type: "text", maxlength: 500, placeholder: "Specific reason (20–500 characters)", "aria-label": `Review reason for ${entryLabel}` });
        const reasonField = h("label", { class: "campaign-field" }, [`Review reason for ${entryLabel}`, reasonInput]);
        const passBtn = h("button", {
          type: "button",
          class: "campaign-btn campaign-btn-primary",
          "data-campaign-write": "",
          disabled: state.busy || isReplay() || entryDecision === "pass" || entryStale || !entry.contentHash,
          text: entryDecision === "pass" ? "Passed" : entryStale ? "Stale" : "Pass exact revision",
        });
        passBtn.addEventListener("click", () => void reviewAsset(entry, "pass", reasonInput.value));
        const rejectBtn = h("button", {
          type: "button",
          class: "campaign-btn campaign-btn-danger",
          "data-campaign-write": "",
          disabled: state.busy || isReplay() || entryDecision === "reject" || entryStale || !entry.contentHash,
          text: entryDecision === "reject" ? "Rejected" : "Reject",
        });
        rejectBtn.addEventListener("click", () => void reviewAsset(entry, "reject", reasonInput.value));
        const row = h("div", { class: "campaign-review-row" });
        row.append(reasonField, passBtn, rejectBtn);
        reviewSection.append(row);
        if (entryStale) reviewSection.append(h("p", { class: "small danger", text: `${entryLabel} is stale: ${(entry.staleReasons ?? []).map((reason) => reason.message ?? reason.code).join(" ") || "re-produce before review."}` }));
        reviewSection.append(h("p", { class: "small muted", text: `${entryLabel} · revision ${entry.revision ?? "—"} · decision binds to package revision ${short(board?.packageRevision, 14)} and content hash ${short(entry.contentHash, 14)}.` }));
      }
    } else {
      reviewSection.append(h("p", { class: "small muted", text: "Per-item review requires the campaign-board endpoint (unavailable on this build). Use Focus → Editorial & QA for the existing package-level execution review." }));
    }
    info.append(reviewSection);

    const history = ctx.events.filter((event) => {
      const p = event.payload ?? {};
      return (event.type === "artifact.revised" || event.type === "review.completed") && p.artifactId === asset.id;
    }).slice(-6).reverse();
    if (history.length) {
      const historySection = h("div", { class: "detail-section" });
      historySection.append(h("h4", { text: "Recorded revision / review events" }));
      for (const event of history) historySection.append(eventCard(event));
      info.append(historySection);
    }
  }
  grid.append(info);
  detail.append(grid);
  el.append(detail);
}

function renderReplayReview(el, projection) {
  el.append(h("div", { class: "campaign-notice is-warn" }, [
    h("strong", { text: "Replay is read-only. " }),
    `Current live-tail artifact contents are hidden. Showing recorded artifact and review events up to event ${projection.visibleSeq} of ${projection.latestSeq}. Return to live to inspect current assets.`,
  ]));
  const events = projection.events.filter((event) => [
    "artifact.ready", "artifact.revised", "review.completed", "execution.ready", "campaign.ready", "execution.stale",
    "campaign.produced", "campaign.artifact_reviewed", "campaign.approved", "campaign.voice_recorded",
  ].includes(event.type));
  if (!events.length) {
    el.append(h("div", { class: "campaign-empty", text: "No artifact or review events recorded at this cursor." }));
    return;
  }
  const grid = h("div", { class: "campaign-review-desk" });
  for (const event of events) {
    const p = event.payload ?? {};
    const card = h("article", { class: "campaign-artifact", dataset: { eventType: event.type } });
    card.append(h("div", { class: "campaign-artifact-head" }, [
      h("h3", { text: p.kind ? String(p.kind) : event.type }),
      pill("Replay", "partial"),
    ]));
    card.append(h("div", { class: "campaign-artifact-sub", text: `${event.type} · seq ${event.seq} · ${fmtTime(event.timestamp)}` }));
    const body = h("div", { class: "campaign-artifact-body" });
    body.append(h("p", { class: "small muted", text: p.message ?? "Recorded event metadata." }));
    body.append(h("p", { class: "small muted", text: `Version ${p.version ?? "—"} · hash ${p.contentHash ? short(p.contentHash, 16) : "—"} · decision ${p.decision ?? "—"} · kind ${p.kind ?? "—"}` }));
    if (event.type === "campaign.approved") {
      body.append(h("p", { class: "small muted", text: `Approval ${p.approvalRevision ? short(p.approvalRevision, 14) : "—"} · package ${p.packageRevision ? short(p.packageRevision, 14) : "—"} · publication authorized: ${p.publicationAuthorized ? "yes" : "no"}` }));
    }
    if (event.type === "campaign.produced") {
      body.append(h("p", { class: "small muted", text: `Package ${p.packageRevision ? short(p.packageRevision, 14) : "—"} · artifacts ${(p.artifactRefs ?? []).length} · generated ${(p.generatedArtifactIds ?? []).length} · reused ${(p.reusedArtifactIds ?? []).length}` }));
    }
    body.append(h("p", { class: "small muted", text: "Artifact content is hidden in replay until Return to live." }));
    card.append(body);
    grid.append(card);
  }
  el.append(grid);
}

function renderReview() {
  renderStageRail(byId("campaign-review-rail"), { reviewMode: true });
  const el = byId("campaign-review");
  if (!el) return;
  clear(el);
  const ctx = currentContext();
  const title = byId("campaign-review-title");
  const subtitle = byId("campaign-review-subtitle");
  if (ctx.replay) {
    title.textContent = "Campaign Review Desk · replay";
    subtitle.textContent = `Read-only replay at event ${ctx.projection.visibleSeq} of ${ctx.projection.latestSeq}. Live-tail artifact contents are hidden.`;
    renderReplayReview(el, ctx.projection);
    return;
  }
  title.textContent = "Campaign Review Desk";
  subtitle.textContent = "Inspect the five channel-ready deliverables, open full details, edit or download exact artifacts, and record per-item review decisions. Final package approval is separate from publication and only available when the backend reports the package ready.";
  if (!ctx.strategy) {
    el.append(h("div", { class: "campaign-empty" }, [
      h("h2", { text: "No campaign run selected" }),
      h("p", { text: "Select a run in Command to inspect its deliverables." }),
    ]));
    return;
  }
  const groups = deriveAssetGroups({ board: ctx.board, execution: ctx.execution });
  if (state.detailAssetId || state.detailGroup) {
    let found = state.detailAssetId ? findGroupForAsset(groups, state.detailAssetId) : null;
    if (!found && state.detailGroup) {
      const group = groups.find((entry) => entry.key === state.detailGroup);
      if (group) found = { group, asset: group.assets[0] ?? null };
    }
    if (found) {
      renderReviewDetail(el, groups, found.group, found.asset);
      return;
    }
    state.detailAssetId = null;
    state.detailGroup = null;
  }
  renderReviewDesk(el, groups, ctx);
}

/* ==========================================================================
   Render orchestration, event wiring and boot
   ========================================================================== */

function swarmVisitChip(visit) {
  const mark = visit.state === "passed" || visit.state === "done" ? " ✓"
    : visit.state === "rejected" ? " ✕"
      : visit.state === "pending" ? " …"
        : "";
  return h("span", {
    class: `swarm-visit is-${visit.state}`,
    dataset: { agent: visit.agent, state: visit.state },
    title: visit.detail || `${visit.name}: ${visit.state}`,
  }, [h("i", { class: "swarm-visit-dot", "aria-hidden": "true" }), `${visit.name}${mark}`]);
}

const SWARM_POST_IDS = new Set(["x", "linkedin", "ig", "carousel", "blog"]);

function pfIcon(kind) {
  const svg = svgEl("svg", { viewBox: "0 0 24 24", width: "14", height: "14", "aria-hidden": "true", focusable: "false", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round" });
  const paths = {
    heart: "M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z",
    comment: "M21 12a8 8 0 0 1-8 8H5l-2 2V12a8 8 0 0 1 8-8h2a8 8 0 0 1 8 8z",
    repost: "M4 9V7a3 3 0 0 1 3-3h10l-3-3m3 11v2a3 3 0 0 1-3 3H4l3 3",
    send: "M22 2 11 13M22 2l-7 20-4-9-9-4 20-7z",
    bookmark: "M6 3h12v18l-6-4-6 4V3z",
  };
  svg.append(svgEl("path", { d: paths[kind] ?? paths.heart }));
  return svg;
}

function pfRing(charCount, limit = 280) {
  const frac = Math.max(0, Math.min(1, charCount / limit));
  const circumference = 44;
  const svg = svgEl("svg", { class: "pf-ring", viewBox: "0 0 20 20", width: "18", height: "18", "aria-hidden": "true", focusable: "false" });
  svg.append(svgEl("circle", { cx: "10", cy: "10", r: "7", fill: "none", stroke: "rgba(255,255,255,0.16)", "stroke-width": "2.4" }));
  svg.append(svgEl("circle", {
    cx: "10", cy: "10", r: "7", fill: "none",
    stroke: charCount > limit ? "#EE9B8B" : "#F3A06E",
    "stroke-width": "2.4", "stroke-linecap": "round",
    "stroke-dasharray": `${Math.round(frac * circumference)} ${circumference}`,
    transform: "rotate(-90 10 10)",
  }));
  return svg;
}

function swarmPostNode(card, { large = false } = {}) {
  const wrap = h("div", { class: `swarm-post swarm-post-${card.id}`, dataset: { post: card.id } });
  const c = card.content;
  if (!c) {
    wrap.append(h("p", {
      class: "swarm-post-empty",
      text: card.state === "missing" ? "Waiting for Writer · not produced yet" : "Not created at this event yet",
    }));
    return wrap;
  }
  const openLightbox = (event) => {
    event.stopPropagation();
    if (!large) openSwarmLightbox(card.id);
  };
  const frameName = card.id === "ig" ? "instagram" : card.id;
  const frame = h("div", { class: `pf-frame pf-frame-${frameName}${frameName === "blog" ? " swarm-frame-blog" : ""}${large ? " is-large" : ""}`, dataset: { frame: frameName } });
  if (card.id === "x") {
    frame.dataset.charCount = String(c.charCount ?? 0);
    frame.append(h("div", { class: "pf-head" }, [
      h("span", { class: "pf-avatar", "aria-hidden": "true", text: c.initials || "EC" }),
      h("span", { class: "pf-id" }, [
        h("strong", { text: c.name || "Eric Chong" }),
        h("span", { class: "pf-meta", text: `${c.handle || "@ericofchong"} · now` }),
      ]),
      h("span", { class: "pf-x-badge", text: "X" }),
    ]));
    if (c.text) frame.append(h("p", { class: "pf-text", text: c.text }));
    if (c.media) {
      const media = h("div", { class: "pf-x-media" });
      renderSvgInto(media, c.media, "Campaign graphic preview");
      frame.append(media);
    }
    if (c.cta) {
      frame.append(h("div", { class: "pf-linkcard" }, [
        h("strong", { text: c.cta }),
        h("span", { text: "Link card · preview" }),
      ]));
    }
    frame.append(h("div", { class: "pf-foot pf-x-foot" }, [
      h("span", { class: "pf-action" }, [pfIcon("comment"), "Reply"]),
      h("span", { class: "pf-action" }, [pfIcon("repost"), "Repost"]),
      h("span", { class: "pf-action" }, [pfIcon("heart"), "Like"]),
      h("span", { class: "pf-count" }, [pfRing(c.charCount ?? 0), `${c.charCount ?? 0} / 280`]),
    ]));
  } else if (card.id === "linkedin") {
    frame.append(h("div", { class: "pf-head" }, [
      h("span", { class: "pf-avatar pf-avatar-li", "aria-hidden": "true", text: c.initials || "EC" }),
      h("span", { class: "pf-id" }, [
        h("strong", { text: c.name || "Eric Chong" }),
        h("span", { class: "pf-meta", text: "Founder · 1st · now" }),
      ]),
      h("span", { class: "pf-li-badge", text: "in" }),
    ]));
    if (c.text) frame.append(h("p", { class: "pf-text", text: c.text }));
    if (c.media) {
      const media = h("div", { class: "pf-li-media" });
      renderSvgInto(media, c.media, "Campaign graphic preview");
      frame.append(media);
    }
    if (c.cta) {
      frame.append(h("div", { class: "pf-linkcard pf-linkcard-li" }, [
        h("strong", { text: c.cta }),
        h("span", { text: "Link preview · preview" }),
      ]));
    }
    frame.append(h("div", { class: "pf-foot pf-li-foot" }, [
      h("span", { class: "pf-action" }, [pfIcon("heart"), "Like"]),
      h("span", { class: "pf-action" }, [pfIcon("comment"), "Comment"]),
      h("span", { class: "pf-action" }, [pfIcon("repost"), "Repost"]),
      h("span", { class: "pf-action" }, [pfIcon("send"), "Send"]),
      h("span", { class: "pf-count", text: `${c.charCount ?? 0} chars` }),
    ]));
  } else if (card.id === "ig") {
    frame.append(h("div", { class: "pf-head" }, [
      h("span", { class: "pf-story-ring" }, [h("span", { class: "pf-avatar", "aria-hidden": "true", text: c.initials || "EC" })]),
      h("span", { class: "pf-id" }, [
        h("strong", { text: c.username || "ericofchong" }),
        h("span", { class: "pf-meta", text: "Instagram · 1:1" }),
      ]),
    ]));
    if (c.media) {
      const media = h("div", { class: "swarm-post-media pf-ig-media" });
      renderSvgInto(media, c.media, "Instagram graphic preview");
      frame.append(media);
    }
    frame.append(h("div", { class: "pf-foot pf-ig-actions" }, [
      h("span", { class: "pf-action" }, [pfIcon("heart")]),
      h("span", { class: "pf-action" }, [pfIcon("comment")]),
      h("span", { class: "pf-action" }, [pfIcon("send")]),
      h("span", { class: "pf-action pf-save" }, [pfIcon("bookmark")]),
    ]));
    if (c.caption) {
      frame.append(h("p", { class: "pf-text pf-caption" }, [
        h("strong", { text: `${c.username || "ericofchong"} ` }),
        c.caption,
      ]));
    }
  } else if (card.id === "carousel") {
    const slides = c.slides ?? [];
    const count = slides.length;
    const index = count ? ((Math.trunc(Number(state.swarmSlide)) % count) + count) % count : 0;
    const slide = slides[index] ?? null;
    frame.dataset.slideIndex = String(index);
    const step = (delta) => (event) => {
      event.stopPropagation();
      if (!count) return;
      state.swarmSlide = (((index + delta) % count) + count) % count;
      renderSwarm();
    };
    frame.append(h("div", { class: "pf-head" }, [
      h("span", { class: "pf-story-ring" }, [h("span", { class: "pf-avatar", "aria-hidden": "true", text: c.initials || "EC" })]),
      h("span", { class: "pf-id" }, [
        h("strong", { text: c.username || "ericofchong" }),
        h("span", { class: "pf-meta", text: `Carousel · ${index + 1} of ${count}` }),
      ]),
    ]));
    const viewport = h("div", { class: "pf-carousel-slide" });
    if (slide) {
      const cell = h("div", { class: "swarm-post-slide" });
      renderSvgInto(cell, slide.svg, `Carousel slide: ${slide.title || "slide"}`);
      viewport.append(cell);
    }
    frame.append(viewport);
    frame.append(h("div", { class: "pf-carousel-controls" }, [
      h("button", { type: "button", class: "pf-carousel-btn pf-carousel-prev", "aria-label": "Previous slide", on: { click: step(-1) } }, "‹"),
      h("span", { class: "pf-carousel-dots" }, slides.map((entry, dotIndex) => h("button", {
        type: "button",
        class: `pf-carousel-dot${dotIndex === index ? " is-active" : ""}`,
        "aria-label": `Slide ${dotIndex + 1}: ${entry.title || ""}`,
        on: { click: (event) => { event.stopPropagation(); state.swarmSlide = dotIndex; renderSwarm(); } },
      }))),
      h("button", { type: "button", class: "pf-carousel-btn pf-carousel-next", "aria-label": "Next slide", on: { click: step(1) } }, "›"),
    ]));
    frame.append(h("div", { class: "pf-foot pf-ig-actions" }, [
      h("span", { class: "pf-action" }, [pfIcon("heart")]),
      h("span", { class: "pf-action" }, [pfIcon("comment")]),
      h("span", { class: "pf-action" }, [pfIcon("send")]),
      h("span", { class: "pf-action pf-save" }, [pfIcon("bookmark")]),
    ]));
    if (c.caption) {
      frame.append(h("p", { class: "pf-text pf-caption" }, [
        h("strong", { text: `${c.username || "ericofchong"} ` }),
        c.caption,
      ]));
    }
  } else if (card.id === "blog") {
    const words = String(c.body ?? "").split(/\s+/u).filter(Boolean).length + String(c.deck ?? "").split(/\s+/u).filter(Boolean).length;
    const minutes = Math.max(1, Math.round(words / 200));
    const blogMedia = c.media ? h("div", { class: "pf-blog-media pf-blog-media" }) : null;
    if (blogMedia) renderSvgInto(blogMedia, c.media, "Article cover image");
    frame.append(h("div", { class: "pf-blog" }, [
      blogMedia,
      h("p", { class: "pf-blog-meta", text: `Article · ${minutes} min read` }),
      h("h3", { class: "pf-blog-title", text: c.title || "Article" }),
      c.deck ? h("p", { class: "pf-blog-deck", text: c.deck }) : null,
      c.sections?.length ? h("div", { class: "pf-blog-sections" }, c.sections.map((section) => h("span", { text: section }))) : null,
    ]));
  }
  frame.addEventListener("click", openLightbox);
  wrap.append(frame);
  return wrap;
}

function openSwarmLightbox(cardId) {
  state.swarmExpanded = cardId;
  renderSwarm();
}

function closeSwarmLightbox() {
  if (!state.swarmExpanded) return;
  state.swarmExpanded = null;
  renderSwarm();
}

function renderSwarmLightbox(view) {
  const el = byId("campaign-swarm-lightbox");
  if (!el) return;
  clear(el);
  if (!state.swarmExpanded) {
    el.hidden = true;
    return;
  }
  const card = view.cards.find((entry) => entry.id === state.swarmExpanded);
  if (!card) {
    state.swarmExpanded = null;
    el.hidden = true;
    return;
  }
  el.hidden = false;
  el.append(h("div", { class: "swarm-lightbox-panel" }, [
    h("div", { class: "swarm-lightbox-head" }, [
      h("strong", { text: card.kicker }),
      h("span", { class: "swarm-lightbox-note", text: "Preview · not published" }),
      h("button", { type: "button", class: "campaign-btn campaign-btn-small", id: "campaign-swarm-lightbox-close", on: { click: closeSwarmLightbox } }, "Close"),
    ]),
    swarmPostNode(card, { large: true }),
  ]));
  el.addEventListener("click", (event) => { if (event.target === el) closeSwarmLightbox(); }, { once: true });
}

function swarmWirePath(a, b) {
  const acx = a.x + a.w / 2;
  const acy = a.y + a.h / 2;
  const bcx = b.x + b.w / 2;
  const bcy = b.y + b.h / 2;
  let x1; let y1; let x2; let y2; let c1x; let c1y; let c2x; let c2y;
  if (Math.abs(bcx - acx) > Math.abs(bcy - acy) * 0.7) {
    const right = bcx > acx;
    x1 = right ? a.x + a.w : a.x;
    y1 = acy;
    x2 = right ? b.x : b.x + b.w;
    y2 = bcy;
    const dx = (x2 - x1) / 2;
    c1x = x1 + dx; c1y = y1; c2x = x2 - dx; c2y = y2;
  } else {
    const down = bcy > acy;
    x1 = acx;
    y1 = down ? a.y + a.h : a.y;
    x2 = bcx;
    y2 = down ? b.y : b.y + b.h;
    const dy = (y2 - y1) / 2;
    c1x = x1; c1y = y1 + dy; c2x = x2; c2y = y2 - dy;
  }
  return `M${Math.round(x1)} ${Math.round(y1)} C ${Math.round(c1x)} ${Math.round(c1y)}, ${Math.round(c2x)} ${Math.round(c2y)}, ${Math.round(x2)} ${Math.round(y2)}`;
}

function layoutSwarmWorld(world, view) {
  const rectOf = (node) => ({ x: node.offsetLeft, y: node.offsetTop, w: node.offsetWidth, h: node.offsetHeight });
  const nodes = new Map();
  for (const node of world.querySelectorAll(".swarm-card")) nodes.set(node.dataset.card, node);
  const width = world.offsetWidth || 1000;
  const height = world.offsetHeight || 900;
  const svg = svgEl("svg", { class: "swarm-wires", viewBox: `0 0 ${width} ${height}`, width: String(width), height: String(height), "aria-hidden": "true", focusable: "false" });
  for (const wire of view.wires) {
    const fromNode = nodes.get(wire.from);
    const toNode = nodes.get(wire.to);
    if (!fromNode || !toNode) continue;
    const d = swarmWirePath(rectOf(fromNode), rectOf(toNode));
    const pathId = `swarm-wire-path-${wire.id}`;
    const path = svgEl("path", {
      class: `swarm-wire is-${wire.state}`,
      d,
      id: pathId,
      "data-wire": wire.id,
      "data-from": wire.from,
      "data-to": wire.to,
      "data-state": wire.state,
    });
    svg.append(path);
    if (wire.state === "active") {
      const dot = svgEl("circle", { class: "swarm-wire-pulse", r: "5" });
      const motion = svgEl("animateMotion", { dur: "1.1s", repeatCount: "indefinite", rotate: "auto" });
      motion.append(svgEl("mpath", { href: `#${pathId}` }));
      dot.append(motion);
      svg.append(dot);
    }
  }
  world.insertBefore(svg, world.firstChild);
  for (const cursorEl of world.querySelectorAll(".swarm-cursor")) {
    const node = nodes.get(cursorEl.dataset.at);
    if (!node) continue;
    cursorEl.style.left = `${Math.max(8, node.offsetLeft + node.offsetWidth - 66)}px`;
    cursorEl.style.top = `${Math.max(2, node.offsetTop - 8)}px`;
  }
}

let swarmApplied = { zoom: 1, x: 0, y: 0 };

function swarmViewportApply(world, canvas, view, ctx) {
  const focusNode = view?.focusCard ? world.querySelector(`.swarm-card[data-card="${view.focusCard}"]`) : null;
  const following = Boolean(ctx?.replay && focusNode && !state.swarmManual);
  let zoom; let x; let y;
  if (following) {
    zoom = 1.35;
    const vpW = canvas.clientWidth || 1000;
    const vpH = canvas.clientHeight || 640;
    x = vpW / 2 - (focusNode.offsetLeft + focusNode.offsetWidth / 2) * zoom;
    y = vpH / 2 - (focusNode.offsetTop + focusNode.offsetHeight / 2) * zoom;
    canvas.classList.add("is-follow");
  } else {
    ({ zoom, x, y } = state.swarmView);
    canvas.classList.remove("is-follow");
  }
  world.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) scale(${zoom})`;
  swarmApplied = { zoom, x, y };
  const label = byId("campaign-swarm-zoom");
  if (label) label.textContent = `${Math.round(zoom * 100)}%`;
}

function swarmManualApply() {
  const canvas = byId("campaign-swarm");
  const world = canvas?.querySelector(".swarm-world");
  if (!canvas || !world) return;
  swarmViewportApply(world, canvas, null, null);
}

function swarmBeginManual() {
  if (!state.swarmManual) {
    state.swarmView = { ...swarmApplied };
    state.swarmManual = true;
  }
}

function swarmZoomAt(factor, px = null, py = null) {
  swarmBeginManual();
  const canvas = byId("campaign-swarm");
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  const cx = px ?? rect.width / 2;
  const cy = py ?? rect.height / 2;
  const oldZoom = state.swarmView.zoom;
  const zoom = Math.min(2.5, Math.max(0.5, oldZoom * factor));
  state.swarmView = {
    zoom,
    x: cx - (cx - state.swarmView.x) * (zoom / oldZoom),
    y: cy - (cy - state.swarmView.y) * (zoom / oldZoom),
  };
  swarmManualApply();
}

function swarmPanBy(dx, dy) {
  swarmBeginManual();
  state.swarmView = { ...state.swarmView, x: state.swarmView.x + dx, y: state.swarmView.y + dy };
  swarmManualApply();
}

function resetSwarmView() {
  state.swarmManual = false;
  state.swarmView = { zoom: 1, x: 0, y: 0 };
  renderSwarm();
}

function wireSwarmPanZoom() {
  const canvas = byId("campaign-swarm");
  if (!canvas) return;
  let drag = null;
  canvas.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 && event.button !== 1) return;
    if (event.target?.closest?.("button, a, input, select, textarea")) return;
    if (!canvas.querySelector(".swarm-world")) return;
    swarmBeginManual();
    drag = { id: event.pointerId, sx: event.clientX, sy: event.clientY, ox: state.swarmView.x, oy: state.swarmView.y, moved: false };
    canvas.classList.add("is-panning");
  });
  let suppressClick = false;
  canvas.addEventListener("click", (event) => {
    if (!suppressClick) return;
    suppressClick = false;
    event.stopPropagation();
    event.preventDefault();
  }, true);
  window.addEventListener("pointermove", (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    const dx = event.clientX - drag.sx;
    const dy = event.clientY - drag.sy;
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
    state.swarmView = { ...state.swarmView, x: drag.ox + dx, y: drag.oy + dy };
    swarmManualApply();
  });
  const endDrag = (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    if (drag.moved) suppressClick = true;
    drag = null;
    canvas.classList.remove("is-panning");
  };
  window.addEventListener("pointerup", endDrag);
  window.addEventListener("pointercancel", endDrag);
  canvas.addEventListener("wheel", (event) => {
    if (!canvas.querySelector(".swarm-world")) return;
    event.preventDefault();
    const rect = canvas.getBoundingClientRect();
    if (event.ctrlKey || event.metaKey) {
      swarmZoomAt(Math.exp(-event.deltaY * 0.0015), event.clientX - rect.left, event.clientY - rect.top);
    } else {
      swarmPanBy(-event.deltaX, -event.deltaY);
    }
  }, { passive: false });
  canvas.addEventListener("keydown", (event) => {
    if (event.key === "+" || event.key === "=") { event.preventDefault(); swarmZoomAt(1.15); }
    else if (event.key === "-" || event.key === "_") { event.preventDefault(); swarmZoomAt(1 / 1.15); }
    else if (event.key === "0") { event.preventDefault(); resetSwarmView(); }
    else if (event.key === "ArrowLeft") { event.preventDefault(); swarmPanBy(60, 0); }
    else if (event.key === "ArrowRight") { event.preventDefault(); swarmPanBy(-60, 0); }
    else if (event.key === "ArrowUp") { event.preventDefault(); swarmPanBy(0, 60); }
    else if (event.key === "ArrowDown") { event.preventDefault(); swarmPanBy(0, -60); }
  });
}

function swarmCardNode(card) {
  const el = h("article", {
    class: `swarm-card swarm-card-${card.id} is-${card.state}`,
    dataset: { card: card.id, state: card.state },
    "aria-label": `${card.kicker}: ${card.title || card.state}`,
  });
  if (!SWARM_POST_IDS.has(card.id)) {
    el.append(h("p", { class: "swarm-card-kicker", text: card.kicker }));
    if (card.title) el.append(h("h3", { class: "swarm-card-title", text: card.title }));
  }
  if (SWARM_POST_IDS.has(card.id)) {
    el.append(swarmPostNode(card));
  }
  if (card.replayHidden) el.append(h("p", { class: "swarm-card-meta", text: "Content hidden in replay · events only" }));
  if (card.lines?.length) {
    const dl = h("dl", { class: "swarm-card-lines" });
    for (const line of card.lines) {
      dl.append(h("div", { class: "swarm-card-line" }, [
        h("dt", { text: line.label }),
        h("dd", { text: line.text }),
      ]));
    }
    el.append(dl);
  }
  if (card.visits?.length) el.append(h("div", { class: "swarm-visits" }, card.visits.map(swarmVisitChip)));
  return el;
}

function swarmViewModel(ctx = currentContext()) {
  return deriveSwarmView({
    strategy: ctx.strategy,
    execution: ctx.execution,
    board: ctx.board,
    replayProjection: ctx.projection,
    replay: ctx.replay,
    product: state.strategy?.profileSnapshot?.product ?? state.profile?.product ?? "Pilot",
    liveBoard: liveBoard(),
    handles: state.strategy?.profileSnapshot?.handles ?? state.profile?.handles ?? null,
  });
}

function downloadSwarmKit() {
  if (!state.runId) return;
  const live = liveBoard();
  const handles = state.strategy?.profileSnapshot?.handles ?? state.profile?.handles ?? null;
  const view = live
    ? deriveSwarmView({
      strategy: state.strategy,
      execution: state.execution,
      board: live,
      replay: false,
      product: state.strategy?.profileSnapshot?.product ?? state.profile?.product ?? "Pilot",
      liveBoard: live,
      handles,
    })
    : swarmViewModel();
  const kit = buildLaunchKit({ view, handles });
  const blob = new Blob([kit], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `growth-lab-launch-kit-${String(view.product || "campaign").toLowerCase().replace(/[^a-z0-9]+/gu, "-")}.md`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(view.approved ? "Launch kit downloaded: exact approved text, channels and target." : "Launch kit downloaded: package is not approved yet.");
}

function lpDayLabel(slot) {
  if (!slot.whenLocal) return "HOLD";
  const date = new Date(slot.whenLocal);
  const weekday = date.toLocaleDateString("en-US", { weekday: "short", timeZone: "America/Los_Angeles" });
  const month = date.toLocaleDateString("en-US", { month: "short", timeZone: "America/Los_Angeles" });
  const day = date.toLocaleDateString("en-US", { day: "numeric", timeZone: "America/Los_Angeles" });
  return `${weekday} ${month} ${day}`;
}

function lpTimeLabel(slot) {
  if (!slot.whenLocal) return "not scheduled";
  return new Date(slot.whenLocal).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" });
}

function lpSlotNode(plan, slot) {
  const isHold = slot.slot === "hold";
  const el = h("article", {
    class: `lp-slot${slot.kind === "reply" ? " is-reply" : ""}${isHold ? " is-hold" : ""}`,
    dataset: { slot: String(slot.slot), kind: slot.kind, ready: String(slot.ready) },
  });
  el.append(h("div", { class: "lp-slot-meta" }, [
    h("span", { class: "lp-slot-time", text: isHold ? "HOLD · not scheduled" : lpTimeLabel(slot) }),
    h("span", { class: "lp-slot-name", text: slot.name }),
    slot.replyTo ? h("span", { class: "lp-slot-tag", text: `Reply to slot ${slot.replyTo}` }) : null,
    !slot.ready && !isHold ? h("span", { class: "lp-slot-tag is-blocker", text: `Blocker: ${slot.blocker}` }) : null,
  ]));
  if (slot.code) el.append(h("p", { class: "lp-slot-link", dataset: { code: slot.code }, text: `gopilot.online/r/${slot.code}` }));
  const frame = h("div", { class: "pf-frame pf-frame-x lp-frame", dataset: { frame: "x" } });
  frame.append(h("div", { class: "pf-head" }, [
    h("span", { class: "pf-avatar", "aria-hidden": "true", text: plan.initials || "EC" }),
    h("span", { class: "pf-id" }, [
      h("strong", { text: plan.name || "Eric Chong" }),
      h("span", { class: "pf-meta", text: `@${plan.handle || "ericofchong"} · ${isHold ? "not scheduled" : `${lpDayLabel(slot)} · ${lpTimeLabel(slot)}`}` }),
    ]),
    h("span", { class: "pf-x-badge", text: "X" }),
  ]));
  frame.append(h("p", { class: "pf-text", text: slot.text }));
  const media = slot.media ?? [];
  if (media.length === 1) {
    frame.append(h("div", { class: "lp-media" }, [
      h("img", { src: `${plan.base}${media[0].file}`, alt: media[0].alt || "", loading: "lazy", draggable: "false" }),
    ]));
  } else if (media.length > 1) {
    const count = media.length;
    const index = ((Math.trunc(Number(state.swarmPlanSlide)) % count) + count) % count;
    frame.dataset.slideIndex = String(index);
    const step = (delta) => (event) => {
      event.stopPropagation();
      state.swarmPlanSlide = (((index + delta) % count) + count) % count;
      renderSwarm();
    };
    frame.append(h("div", { class: "lp-media lp-carousel-slide" }, [
      h("img", { src: `${plan.base}${media[index].file}`, alt: media[index].alt || "", loading: "lazy", draggable: "false" }),
    ]));
    frame.append(h("div", { class: "pf-carousel-controls" }, [
      h("button", { type: "button", class: "pf-carousel-btn pf-carousel-prev", "aria-label": "Previous slide", on: { click: step(-1) } }, "‹"),
      h("span", { class: "pf-carousel-dots" }, media.map((entry, dotIndex) => h("button", {
        type: "button",
        class: `pf-carousel-dot${dotIndex === index ? " is-active" : ""}`,
        "aria-label": `Slide ${dotIndex + 1}`,
        on: { click: (event) => { event.stopPropagation(); state.swarmPlanSlide = dotIndex; renderSwarm(); } },
      }))),
      h("button", { type: "button", class: "pf-carousel-btn pf-carousel-next", "aria-label": "Next slide", on: { click: step(1) } }, "›"),
    ]));
    frame.append(h("p", { class: "pf-meta", text: `Carousel · ${index + 1} of ${count}` }));
  }
  el.append(frame);
  return el;
}

function renderSwarmPlanBoard(canvas, streamEl, stagesEl, statusEl) {
  const plan = state.swarmPlanData;
  clear(canvas);
  canvas.classList.remove("is-follow");
  const board = h("div", { class: "lp-board", id: "campaign-swarm-plan-board" });
  board.append(h("div", { class: "lp-head" }, [
    h("div", {}, [
      h("strong", { text: plan.title }),
      h("span", { class: "lp-status", text: plan.status }),
    ]),
    h("span", { class: "lp-tz", text: "All times Pacific · nothing posts from Pilot" }),
  ]));
  if (plan.links) {
    const strip = h("div", { class: "lp-links-bar" });
    const entry = (label, href) => h("a", { class: "lp-link-chip", href, target: "_blank", rel: "noopener noreferrer" }, [h("span", { text: label }), h("code", { text: href })]);
    strip.append(entry("Landing page", plan.links.landing));
    strip.append(entry("X beta link (attributed)", plan.links.betaX));
    strip.append(entry("LinkedIn beta link (attributed)", plan.links.betaLinkedin));
    strip.append(entry("Waiting list", plan.links.waitlist));
    strip.append(entry("Bio", plan.links.bio));
    board.append(strip);
  }
  const scheduled = plan.slots.filter((slot) => slot.slot !== "hold");
  const held = plan.slots.filter((slot) => slot.slot === "hold");
  const cols = h("div", { class: "lp-cols" });
  if (state.swarmArrange === "platform") {
    const lane = h("section", { class: "lp-lane" });
    lane.append(h("h3", { class: "lp-lane-title", text: `X · @${plan.handle || "ericofchong"}` }));
    for (const slot of scheduled) lane.append(lpSlotNode(plan, slot));
    cols.append(lane);
  } else {
    const days = new Map();
    for (const slot of scheduled) {
      const key = lpDayLabel(slot);
      if (!days.has(key)) days.set(key, []);
      days.get(key).push(slot);
    }
    for (const [day, slots] of days) {
      const col = h("section", { class: "lp-day" });
      col.append(h("h3", { class: "lp-day-title", text: day }));
      for (const slot of slots) col.append(lpSlotNode(plan, slot));
      cols.append(col);
    }
  }
  if (held.length) {
    const hold = h("section", { class: "lp-hold" });
    hold.append(h("h3", { class: "lp-day-title", text: "HOLD · not scheduled" }));
    for (const slot of held) hold.append(lpSlotNode(plan, slot));
    cols.append(hold);
  }
  board.append(cols);
  canvas.append(board);
  if (streamEl) {
    clear(streamEl);
    for (const slot of plan.slots) {
      streamEl.append(h("li", { class: "swarm-stream-item", dataset: { slot: String(slot.slot) } }, [
        h("span", { class: "swarm-stream-dot", "aria-hidden": "true" }),
        h("div", {}, [
          h("strong", { text: slot.slot === "hold" ? "Hold" : lpTimeLabel(slot) }),
          ` ${slot.name}`,
          slot.blocker ? h("span", { class: "swarm-stream-detail", text: slot.blocker }) : null,
        ]),
      ]));
    }
  }
  if (stagesEl) {
    clear(stagesEl);
    const readyCount = scheduled.filter((slot) => slot.ready).length;
    const rows = [
      { label: "Dated slots", state: `${scheduled.length}` },
      { label: "Ready drafts", state: `${readyCount}` },
      { label: "Blocked drafts", state: `${scheduled.filter((slot) => !slot.ready).length}` },
      { label: "Held", state: `${held.length}` },
      { label: "Posted", state: "0 · drafts only" },
    ];
    for (const row of rows) {
      stagesEl.append(h("div", { class: "swarm-stage is-done" }, [
        h("span", { class: "swarm-stage-label", text: row.label }),
        h("span", { class: "swarm-stage-state", text: row.state }),
      ]));
    }
  }
  if (statusEl) statusEl.textContent = `Launch plan · ${scheduled.length} dated slots + ${held.length} hold · ${plan.status} · ${plan.timezone} · nothing posts from Pilot`;
}

async function toggleSwarmPlan() {
  if (state.swarmPlan) {
    state.swarmPlan = false;
    renderSwarm();
    return;
  }
  if (!state.swarmPlanData) {
    try {
      const response = await fetch("/launch/nexus-receipts/plan.json");
      if (!response.ok) throw new Error("The launch plan could not be loaded.");
      state.swarmPlanData = await response.json();
    } catch (error) {
      showToast(error.message || "The launch plan could not be loaded.", true);
      return;
    }
  }
  state.swarmPlan = true;
  state.swarmManual = false;
  state.swarmView = { zoom: 1, x: 0, y: 0 };
  renderSwarm();
}

function renderSwarm() {
  const canvas = byId("campaign-swarm");
  if (!canvas) return;
  const legend = byId("campaign-swarm-legend");
  const streamEl = byId("campaign-swarm-stream");
  const stagesEl = byId("campaign-swarm-stages");
  const statusEl = byId("campaign-swarm-status");
  if (state.swarmPlan && state.swarmPlanData) {
    if (legend) clear(legend);
    renderSwarmPlanBoard(canvas, streamEl, stagesEl, statusEl);
    renderSwarmToolbar();
    return;
  }
  const ctx = currentContext();
  const view = swarmViewModel(ctx);
  if (legend) {
    clear(legend);
    for (const agent of view.agents) {
      const cursor = view.cursors.find((entry) => entry.agent === agent.id);
      legend.append(h("span", {
        class: `swarm-legend-item${cursor?.cardId ? " is-active" : ""}`,
        dataset: { agent: agent.id },
      }, [h("i", { class: "swarm-dot", "aria-hidden": "true" }), agent.name]));
    }
  }
  clear(canvas);
  if (!state.runId) {
    canvas.append(h("p", { class: "campaign-empty", text: "Select a run to see its Swarm." }));
  } else {
    const world = h("div", { class: "swarm-world" });
    for (const card of view.cards) {
      const node = swarmCardNode(card);
      if (card.id === view.focusCard) node.classList.add("is-focus");
      world.append(node);
    }
    for (const cursor of view.cursors) {
      if (!cursor.cardId) continue;
      world.append(h("div", {
        class: `swarm-cursor${cursor.state === "working" ? " is-working" : ""}`,
        dataset: { agent: cursor.agent, at: cursor.cardId },
        title: cursor.detail || cursor.name,
      }, [h("span", { class: "swarm-cursor-tag", text: cursor.name })]));
    }
    canvas.append(world);
    layoutSwarmWorld(world, view);
    swarmViewportApply(world, canvas, view, ctx);
  }
  if (streamEl) {
    clear(streamEl);
    const lines = view.stream.slice(-12);
    if (!lines.length) streamEl.append(h("li", { class: "swarm-stream-empty", text: "No events recorded yet." }));
    for (const line of lines) {
      streamEl.append(h("li", {
        class: `swarm-stream-item is-${line.tone}`,
        dataset: { seq: line.seq, agent: line.agent },
      }, [
        h("span", { class: "swarm-stream-dot", "aria-hidden": "true" }),
        h("div", {}, [
          h("strong", { text: line.agentName }),
          ` ${line.text}`,
          line.detail ? h("span", { class: "swarm-stream-detail", text: line.detail }) : null,
        ]),
      ]));
    }
  }
  if (stagesEl) {
    clear(stagesEl);
    for (const stage of view.stages) {
      stagesEl.append(h("div", {
        class: `swarm-stage is-${stage.state}`,
        dataset: { stage: stage.key, state: stage.state },
      }, [
        h("span", { class: "swarm-stage-label", text: stage.label }),
        h("span", { class: "swarm-stage-state", text: stage.state }),
        h("span", { class: "swarm-stage-bar", "aria-hidden": "true" }, [h("i", {})]),
      ]));
    }
  }
  if (statusEl) {
    statusEl.textContent = `Canvas · ${view.stats.objects} objects · ${view.stats.agentsActive} agents active · ${view.stats.events} real run events${view.replay ? ` · playback event ${ctx.projection?.visibleSeq ?? 0} of ${ctx.projection?.latestSeq ?? 0} (read-only)` : " · live"} · ${view.approved ? "approved" : "not approved"} · preview · not published`;
  }
  renderSwarmLightbox(view);
  renderSwarmToolbar();
}

let swarmPlayTimer = null;

function swarmFullscreen() {
  return Boolean(byId("campaign-swarm-shell")?.classList.contains("is-fullscreen"));
}

function setSwarmFullscreen(on) {
  const shell = byId("campaign-swarm-shell");
  if (!shell) return;
  shell.classList.toggle("is-fullscreen", Boolean(on));
  renderSwarmToolbar();
}

function toggleSwarmFullscreen() {
  setSwarmFullscreen(!swarmFullscreen());
}

function renderSwarmToolbar() {
  const play = byId("campaign-swarm-play");
  const pause = byId("campaign-swarm-pause");
  const live = byId("campaign-swarm-live");
  const mode = byId("campaign-swarm-mode");
  const full = byId("campaign-swarm-fullscreen");
  const replay = isReplay();
  if (play) {
    play.hidden = state.swarmPlaying;
    play.disabled = !state.runId;
    play.textContent = replay ? "Play from start" : "Play recorded run";
  }
  if (pause) pause.hidden = !state.swarmPlaying;
  if (live) live.hidden = !replay;
  if (mode) {
    mode.textContent = replay
      ? `Playback · event ${state.replay.visibleSeq} of ${state.replay.latestSeq}${state.swarmPlaying ? " · playing" : ""}`
      : "Live · follows the real run";
  }
  if (full) {
    full.textContent = swarmFullscreen() ? "Exit full screen" : "Full screen";
    full.setAttribute("aria-pressed", String(swarmFullscreen()));
  }
  const planBtn = byId("campaign-swarm-plan");
  if (planBtn) {
    planBtn.textContent = state.swarmPlan ? "Run canvas" : "Launch plan";
    planBtn.setAttribute("aria-pressed", String(state.swarmPlan));
  }
  const arrangeBtn = byId("campaign-swarm-arrange");
  if (arrangeBtn) {
    arrangeBtn.hidden = !state.swarmPlan;
    arrangeBtn.textContent = state.swarmArrange === "platform" ? "By schedule" : "By platform";
  }
}

function pauseSwarmRun() {
  if (swarmPlayTimer) {
    clearInterval(swarmPlayTimer);
    swarmPlayTimer = null;
  }
  state.swarmPlaying = false;
  renderSwarmToolbar();
}

async function playSwarmRun() {
  if (!state.runId) return;
  if (!isReplay()) await enterReplay();
  if (!isReplay()) return;
  pauseSwarmRun();
  state.swarmManual = false;
  state.swarmView = { zoom: 1, x: 0, y: 0 };
  if (state.replay.visibleSeq >= state.replay.latestSeq) setReplaySeq(1);
  state.swarmPlaying = true;
  renderSwarmToolbar();
  swarmPlayTimer = setInterval(() => {
    if (!isReplay() || !state.swarmPlaying) { pauseSwarmRun(); return; }
    const next = state.replay.visibleSeq + 1;
    if (next > state.replay.latestSeq) { pauseSwarmRun(); return; }
    setReplaySeq(next);
  }, 400);
}

function wireSwarmControls() {
  byId("campaign-swarm-play")?.addEventListener("click", () => void playSwarmRun());
  byId("campaign-swarm-pause")?.addEventListener("click", pauseSwarmRun);
  byId("campaign-swarm-live")?.addEventListener("click", () => { pauseSwarmRun(); void exitReplay(); });
  byId("campaign-swarm-plan")?.addEventListener("click", () => void toggleSwarmPlan());
  byId("campaign-swarm-arrange")?.addEventListener("click", () => {
    state.swarmArrange = state.swarmArrange === "platform" ? "schedule" : "platform";
    renderSwarm();
  });
  byId("campaign-swarm-kit")?.addEventListener("click", downloadSwarmKit);
  byId("campaign-swarm-fullscreen")?.addEventListener("click", toggleSwarmFullscreen);
  byId("campaign-swarm-zoom-in")?.addEventListener("click", () => swarmZoomAt(1.15));
  byId("campaign-swarm-zoom-out")?.addEventListener("click", () => swarmZoomAt(1 / 1.15));
  byId("campaign-swarm-zoom-reset")?.addEventListener("click", resetSwarmView);
  wireSwarmPanZoom();
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && state.swarmExpanded) { closeSwarmLightbox(); return; }
    if (event.key === "Escape" && swarmFullscreen()) setSwarmFullscreen(false);
    if (event.code === "Space" && state.mode === "swarm") {
      const target = event.target;
      const typing = target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
      if (!typing) event.preventDefault();
    }
  });
}

function renderAll() {
  if (!state.root) return;
  state.root.dataset.runId = state.runId ?? "";
  renderHeader();
  renderRunbar();
  renderRoleRail();
  renderCommand();
  renderFocus();
  renderReview();
  renderSwarm();
  renderToast();
  if (isReplay()) {
    for (const control of state.root.querySelectorAll("[data-campaign-write]")) {
      control.disabled = true;
      control.setAttribute("aria-disabled", "true");
      if (!control.title) control.title = "Replay is read-only. Return to live to make changes.";
    }
  }
  if (state.mode === "command" && typeof requestAnimationFrame !== "undefined") {
    requestAnimationFrame(() => drawRoomConnectors());
  }
}

function wireTabs() {
  const tabs = CAMPAIGN_VIEWS.map((mode) => byId(`campaign-tab-${mode}`)).filter(Boolean);
  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => setMode(tab.dataset.mode));
    tab.addEventListener("keydown", (event) => {
      let nextIndex = null;
      if (event.key === "ArrowRight") nextIndex = (index + 1) % tabs.length;
      else if (event.key === "ArrowLeft") nextIndex = (index - 1 + tabs.length) % tabs.length;
      else if (event.key === "Home") nextIndex = 0;
      else if (event.key === "End") nextIndex = tabs.length - 1;
      if (nextIndex === null) return;
      event.preventDefault();
      tabs[nextIndex].focus();
      setMode(tabs[nextIndex].dataset.mode);
    });
  });
}

function wireReplayControls() {
  const toggle = byId("campaign-replay-toggle");
  const returnLive = byId("campaign-return-live");
  const prev = byId("campaign-replay-prev");
  const next = byId("campaign-replay-next");
  const range = byId("campaign-replay-range");
  toggle?.addEventListener("click", () => void enterReplay());
  returnLive?.addEventListener("click", () => void exitReplay());
  prev?.addEventListener("click", () => setReplaySeq(state.replay.visibleSeq - 1));
  next?.addEventListener("click", () => setReplaySeq(state.replay.visibleSeq + 1));
  range?.addEventListener("input", (event) => setReplaySeq(Number(event.target.value)));
}

function wireResize() {
  window.addEventListener("resize", () => {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (state.mode === "command") drawRoomConnectors();
    }, 80);
  });
  window.addEventListener("beforeunload", stopPolling);
}

async function init() {
  state.root = byId("campaign-v42");
  if (!state.root) return;
  const params = new URLSearchParams(location.search);
  const initialMode = params.get("mode");
  if (CAMPAIGN_VIEWS.includes(initialMode)) state.mode = initialMode;
  const initialRun = params.get("run");
  wireTabs();
  wireReplayControls();
  wireSwarmControls();
  wireResize();
  renderAll();
  await loadWorkspace();
  await loadStrategies();
  const runId = initialRun || state.strategies[0]?.id || null;
  await loadRun(runId);
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => void init());
  else void init();
}
