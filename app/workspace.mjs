import { createHash, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { channels, videoDerivatives, xComposer } from "./channels.mjs";
import { draftCampaign } from "./drafts.mjs";
import { describeNextTest } from "./learning.mjs";
import { validatePinchId } from "./breakthrough.mjs";
import { detectClient } from "./events.mjs";
import {
  MAX_SOURCE_BYTES,
  MAX_SOURCE_URLS,
  normalizeSourceItem,
  parseSourceHosts,
  retrievePublicSource,
  SOURCE_TIMEOUT_MS,
  validateSourceUrl,
} from "./sources.mjs";
import {
  buildApprovalQueue,
  buildAssumptions,
  buildCompetitivePositioning,
  buildConcepts,
  buildCustomerPain,
  buildFounderVoice,
  buildMeasurementPlan,
  buildOfferConversion,
  buildProductIntelligence,
  buildSourceSupport,
  campaignInputFromStrategy,
  findObjective,
  initialStages,
  regenerateArtifacts,
  REVENUE_NOTE,
  selectedConcept,
  sourceStageState,
  strategyRevision,
} from "./strategy.mjs";
import {
  applyOpportunityAnnotation,
  applyOpportunityQualification,
  buildOpportunity,
  commercialSummary,
  opportunitySummary,
  recalculateOpportunity,
  requestIdFor,
  validateReceiptReference,
} from "./opportunity.mjs";
import {
  activeSourcesView,
  applyFactorRating,
  applyWhyNow,
  buildDecisionAidView,
  buildEvidenceReviewView,
  excludedSourceUrls,
  invalidateRatingsForSources,
  newReviewRecordId,
  sourceIdForItem,
} from "./dispatch-review.mjs";
import {
  DISPATCH_SCHEMA_VERSION,
  decodeCursor,
  encodeCursor,
  evidenceIdFor,
  normalizePersistedEvent,
  parseEventLimit,
  parseReplayMode,
  sourceIdFor,
} from "./dispatch.mjs";
import { count, dateTime, InputError, observationUrl, publicUrl, text } from "./validation.mjs";
import { parseFounderCanvas } from "./canvas.mjs";
import {
  CAMPAIGN_ASSET_KINDS,
  CAMPAIGN_LIMITS,
  CAMPAIGN_SCHEMA_VERSION,
  CAMPAIGN_VISUAL_KINDS,
  CAMPAIGN_WRITING_KINDS,
  boardAssetRevision,
  boardPackageRevision,
  buildCarousel,
  buildInstagramCaption,
  buildInstagramGraphic,
  sha256Hex,
  validateBoardEditContent,
  validateVoiceInput,
  voiceRevision,
} from "./campaign.mjs";
import {
  EXECUTION_SCHEMA_VERSION,
  buildArticle,
  buildChallengeView,
  buildCreativeGeneration,
  buildLanding,
  buildSvg,
  executionArtifactBytes,
  executionContentHash,
  executionPackageRevision,
  executionTaskReceipt,
  validateArticleContent,
  validatePaletteInput,
  validateReleaseInput,
  validateReviewReason,
} from "./execution.mjs";

const digest = (data) => createHash("sha256").update(JSON.stringify(data)).digest("hex");

const revisions = ({ id, channel, hook, body, cta, sourceId, destination, mediaRef, schedule }) =>
  digest([id, channel, hook, body, cta, sourceId, destination, mediaRef, schedule]);

const currentTime = () => new Date().toISOString();

function noMatch(label) {
  return new InputError(`${label} could not be found.`, 404);
}

function raceAbort(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) {
    const error = new Error("The request was interrupted.");
    error.name = "AbortError";
    return Promise.reject(error);
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      const error = new Error("The request was interrupted.");
      error.name = "AbortError";
      reject(error);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

function normalizeBrandHandles(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new InputError("Send brand handles as an object with x, linkedin or instagram.", 422);
  }
  const out = {};
  for (const channel of ["x", "linkedin", "instagram"]) {
    if (value[channel] === undefined || value[channel] === null || value[channel] === "") continue;
    if (typeof value[channel] !== "string") throw new InputError(`Enter the ${channel} handle as text.`, 422);
    const cleaned = value[channel].trim().replace(/^@/u, "").toLowerCase();
    if (!/^[a-z0-9_.-]{1,40}$/u.test(cleaned)) {
      throw new InputError(`Enter a valid ${channel} handle (letters, numbers, dot, dash or underscore).`, 422);
    }
    out[channel] = cleaned;
  }
  return Object.keys(out).length ? out : null;
}

const LEAD_STATUSES = ["new", "replied", "sprint_booked", "sprint_done", "paying", "loyal", "testimonial", "archived"];
const LEAD_EVENT_TYPES = ["reply", "dm", "call", "payment", "note", "status", "next_action"];

function leadRow(row) {
  return {
    id: row.id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    name: row.name,
    email: row.email ?? "",
    source: row.source,
    ref: row.ref ?? "",
    status: row.status,
    nextAction: row.next_action ?? "",
    nextActionAt: row.next_action_at ?? null,
    note: row.note ?? "",
    ...(row.timeline_count === undefined ? {} : { timelineCount: row.timeline_count }),
  };
}

function leadText(value, message, max, { required = false } = {}) {
  if (value === undefined || value === null) {
    if (required) throw new InputError(message, 422);
    return "";
  }
  if (typeof value !== "string") throw new InputError(message, 422);
  const trimmed = value.trim();
  if (required && !trimmed) throw new InputError(message, 422);
  if (trimmed.length > max) throw new InputError(message, 422);
  return trimmed;
}

function leadStatus(value) {
  if (typeof value !== "string" || !LEAD_STATUSES.includes(value.trim())) {
    throw new InputError("Choose a lead status: new, replied, sprint_booked, sprint_done, paying, loyal, testimonial or archived.", 422);
  }
  return value.trim();
}

function leadDateTime(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) || Number.isNaN(Date.parse(value))) {
    throw new InputError("Use an ISO date and time for the next action.", 422);
  }
  return new Date(value).toISOString();
}

export function openWorkspace(dbPath, {
  retrieveSource = retrievePublicSource,
  sourceHosts,
  recoverRuns = true,
  dispatchEnabled = false,
  executionEnabled = false,
  campaignEnabled = false,
  betaOrigin = null,
} = {}) {
  if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
  const database = new DatabaseSync(dbPath);
  const allowedSourceHosts = parseSourceHosts(sourceHosts);
  const activeRuns = new Map();
  let closed = false;

  database.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS profiles (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS leads (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      name TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'manual',
      ref TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'new',
      next_action TEXT NOT NULL DEFAULT '',
      next_action_at TEXT,
      note TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS lead_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead_id TEXT NOT NULL REFERENCES leads(id),
      type TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '',
      at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL CHECK (type IN ('view', 'click')),
      slug TEXT NOT NULL DEFAULT '',
      ref TEXT NOT NULL DEFAULT '',
      app TEXT NOT NULL DEFAULT 'Browser',
      device TEXT NOT NULL DEFAULT 'unknown',
      at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS canvas (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS campaigns (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS links (
      code TEXT PRIMARY KEY,
      destination TEXT NOT NULL,
      destination_type TEXT NOT NULL DEFAULT 'bio',
      label TEXT NOT NULL DEFAULT '',
      channel TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS exports (
      ref TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL REFERENCES campaigns(id),
      variant_id TEXT NOT NULL,
      revision TEXT NOT NULL,
      exported_at TEXT NOT NULL,
      UNIQUE (variant_id, revision)
    );
    CREATE TABLE IF NOT EXISTS observations (
      ref TEXT NOT NULL REFERENCES exports(ref),
      url TEXT NOT NULL,
      as_of TEXT NOT NULL,
      data TEXT NOT NULL,
      PRIMARY KEY (ref, as_of)
    );
    CREATE TABLE IF NOT EXISTS receipts (
      ref TEXT PRIMARY KEY REFERENCES exports(ref),
      url TEXT UNIQUE NOT NULL,
      data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS approval_events (
      sequence INTEGER PRIMARY KEY,
      campaign_id TEXT NOT NULL REFERENCES campaigns(id),
      data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS signups (
      address TEXT PRIMARY KEY,
      ref TEXT,
      consent_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS strategies (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS strategy_events (
      sequence INTEGER PRIMARY KEY,
      strategy_id TEXT NOT NULL REFERENCES strategies(id),
      at TEXT NOT NULL,
      data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS opportunities (
      id TEXT PRIMARY KEY,
      strategy_id TEXT NOT NULL UNIQUE REFERENCES strategies(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS opportunity_leads (
      id TEXT PRIMARY KEY,
      opportunity_id TEXT NOT NULL REFERENCES opportunities(id),
      request_id TEXT NOT NULL,
      export_ref TEXT NOT NULL REFERENCES exports(ref),
      campaign_id TEXT NOT NULL,
      variant_id TEXT NOT NULL,
      revision TEXT NOT NULL,
      consent_at TEXT NOT NULL,
      status TEXT NOT NULL,
      qualified_at TEXT,
      data TEXT NOT NULL,
      UNIQUE (opportunity_id, request_id)
    );
    CREATE TABLE IF NOT EXISTS opportunity_payments (
      id TEXT PRIMARY KEY,
      lead_id TEXT NOT NULL REFERENCES opportunity_leads(id),
      opportunity_id TEXT NOT NULL REFERENCES opportunities(id),
      amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
      currency TEXT NOT NULL,
      paid_at TEXT NOT NULL,
      receipt_reference TEXT NOT NULL,
      source TEXT NOT NULL,
      recorded_at TEXT NOT NULL,
      data TEXT NOT NULL
    );
  `);

  // Migration: signups.ref may hold a tracking link code, not only an export ref.
  {
    const signupsSql = database.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'signups'").get()?.sql ?? "";
    if (/REFERENCES\s+exports/i.test(signupsSql)) {
      database.exec("PRAGMA foreign_keys = OFF");
      database.exec("BEGIN IMMEDIATE");
      try {
        database.exec("ALTER TABLE signups RENAME TO signups_legacy_ref");
        database.exec("CREATE TABLE signups (address TEXT PRIMARY KEY, ref TEXT, consent_at TEXT NOT NULL)");
        database.exec("INSERT INTO signups (address, ref, consent_at) SELECT address, ref, consent_at FROM signups_legacy_ref");
        database.exec("DROP TABLE signups_legacy_ref");
        database.exec("COMMIT");
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
      database.exec("PRAGMA foreign_keys = ON");
    }
  }

  function transaction(action) {
    database.exec("BEGIN IMMEDIATE");
    try {
      const result = action();
      database.exec("COMMIT");
      return result;
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
  }

  function profile() {
    const row = database.prepare("SELECT data FROM profiles WHERE id = 1").get();
    return row ? JSON.parse(row.data) : null;
  }

  function campaignById(id) {
    const row = database.prepare("SELECT data FROM campaigns WHERE id = ?").get(id);
    if (!row) throw noMatch("Campaign");
    return JSON.parse(row.data);
  }

  function campaignWithVariant(id) {
    const row = database.prepare(`
      SELECT campaigns.data FROM campaigns, json_each(campaigns.data, '$.variants') AS variant
      WHERE json_extract(variant.value, '$.id') = ?
    `).get(id);
    if (!row) throw noMatch("Draft");
    const campaign = JSON.parse(row.data);
    return { campaign, variant: campaign.variants.find((entry) => entry.id === id) };
  }

  function writeCampaign(campaign) {
    database.prepare("UPDATE campaigns SET data = ? WHERE id = ?")
      .run(JSON.stringify(campaign), campaign.id);
  }

  function savedExport(variantId, revision) {
    return database.prepare("SELECT ref, campaign_id FROM exports WHERE variant_id = ? AND revision = ?")
      .get(variantId, revision);
  }

  function reportExport(input, message) {
    const { campaign, variant } = campaignWithVariant(text(input.variantId, "the draft", 50));
    const revision = text(input.revision, "the revision", 64);
    const exported = savedExport(variant.id, revision);
    if (!exported || exported.campaign_id !== campaign.id) throw new InputError(message, 409);
    return { variant, exported };
  }

  function strategyRow(id) {
    const row = database.prepare("SELECT data FROM strategies WHERE id = ?").get(id);
    if (!row) throw noMatch("Strategy");
    return JSON.parse(row.data);
  }

  function writeStrategy(data) {
    database.prepare("UPDATE strategies SET updated_at = ?, data = ? WHERE id = ?")
      .run(data.updatedAt, JSON.stringify(data), data.id);
  }

  function appendStrategyEvent(strategyId, event) {
    const at = event.at ?? currentTime();
    const stored = { ...event, at };
    database.prepare("INSERT INTO strategy_events (strategy_id, at, data) VALUES (?, ?, ?)")
      .run(strategyId, at, JSON.stringify(stored));
    return stored;
  }

  function strategyEvents(strategyId) {
    return database.prepare("SELECT sequence, at, data FROM strategy_events WHERE strategy_id = ? ORDER BY sequence")
      .all(strategyId).map((row) => ({ sequence: row.sequence, ...JSON.parse(row.data), at: row.at }));
  }

  function opportunityRow(id) {
    const row = database.prepare("SELECT data FROM opportunities WHERE id = ?").get(id);
    return row ? JSON.parse(row.data) : null;
  }

  function opportunityByStrategy(strategyId) {
    const row = database.prepare("SELECT data FROM opportunities WHERE strategy_id = ?").get(strategyId);
    return row ? JSON.parse(row.data) : null;
  }

  function insertOpportunity(data) {
    database.prepare("INSERT INTO opportunities VALUES (?, ?, ?, ?, ?)")
      .run(data.id, data.strategyId, data.createdAt, data.updatedAt, JSON.stringify(data));
  }

  function writeOpportunity(data) {
    database.prepare("UPDATE opportunities SET updated_at = ?, data = ? WHERE id = ?")
      .run(data.updatedAt, JSON.stringify(data), data.id);
  }

  function opportunityLeadRows(opportunityId) {
    return database.prepare(`
      SELECT id, opportunity_id, request_id, export_ref, campaign_id, variant_id, revision,
        consent_at, status, qualified_at, data
      FROM opportunity_leads WHERE opportunity_id = ? ORDER BY qualified_at, rowid
    `).all(opportunityId).map((row) => ({
      id: row.id,
      opportunityId: row.opportunity_id,
      requestId: row.request_id,
      exportRef: row.export_ref,
      campaignId: row.campaign_id,
      variantId: row.variant_id,
      revision: row.revision,
      consentAt: row.consent_at,
      status: row.status,
      qualifiedAt: row.qualified_at,
      source: "owner-confirmed",
      ...JSON.parse(row.data),
    }));
  }

  function opportunityPaymentRows(opportunityId) {
    return database.prepare(`
      SELECT p.id, p.lead_id, p.opportunity_id, p.amount_minor, p.currency, p.paid_at,
        p.receipt_reference, p.source, p.recorded_at, p.data,
        l.campaign_id, l.variant_id, l.revision, l.export_ref
      FROM opportunity_payments p
      JOIN opportunity_leads l ON l.id = p.lead_id
      WHERE p.opportunity_id = ? ORDER BY p.recorded_at, p.rowid
    `).all(opportunityId).map((row) => ({
      id: row.id,
      leadId: row.lead_id,
      opportunityId: row.opportunity_id,
      amountMinor: row.amount_minor,
      currency: row.currency,
      paidAt: row.paid_at,
      receiptReference: row.receipt_reference,
      source: row.source,
      verification: row.source,
      recordedAt: row.recorded_at,
      campaignId: row.campaign_id,
      variantId: row.variant_id,
      revision: row.revision,
      exportRef: row.export_ref,
      ...JSON.parse(row.data),
    }));
  }

  function commercialForOpportunity(opportunityId) {
    return commercialSummary(opportunityLeadRows(opportunityId), opportunityPaymentRows(opportunityId));
  }

  function opportunityRequests(opportunity) {
    if (!opportunity.campaignId) return [];
    const rows = database.prepare(`
      SELECT s.address, s.ref, s.consent_at, e.campaign_id, e.variant_id, e.revision,
        EXISTS(SELECT 1 FROM receipts r WHERE r.ref = s.ref) AS has_receipt,
        (SELECT json_extract(variant.value, '$.channel')
         FROM campaigns, json_each(campaigns.data, '$.variants') AS variant
         WHERE campaigns.id = e.campaign_id
           AND json_extract(variant.value, '$.id') = e.variant_id LIMIT 1) AS channel
      FROM signups s
      JOIN exports e ON e.ref = s.ref
      WHERE e.campaign_id = ?
      ORDER BY s.consent_at, s.address
    `).all(opportunity.campaignId);
    const leads = opportunityLeadRows(opportunity.id);
    return rows.map((row) => {
      const requestId = requestIdFor(row.address, row.ref, row.consent_at);
      return {
        requestId,
        consentAt: row.consent_at,
        exportRef: row.ref,
        campaignId: row.campaign_id,
        variantId: row.variant_id,
        revision: row.revision,
        channel: row.channel ?? "",
        publicationRecorded: Number(row.has_receipt) === 1,
        leadStatus: leads.find((lead) => lead.requestId === requestId)?.status ?? null,
      };
    });
  }

  function getOpportunity(id) {
    const opportunity = opportunityRow(id);
    if (!opportunity) throw noMatch("Opportunity");
    const leads = opportunityLeadRows(id);
    const payments = opportunityPaymentRows(id);
    const strategy = strategyRow(opportunity.strategyId);
    const { decisionAidState, ...base } = opportunity;
    return {
      ...base,
      requests: opportunityRequests(opportunity),
      leads,
      payments,
      commercial: commercialSummary(leads, payments),
      artifacts: strategy.artifacts ?? null,
      revision: strategy.revision ?? null,
      assumptions: strategy.assumptions ?? [],
      selection: strategy.selection ?? null,
      stages: strategy.stages ?? [],
      ...(dispatchEnabled
        ? {
          evidenceReview: buildEvidenceReviewView(strategy),
          decisionAid: buildDecisionAidView(opportunity, strategy),
        }
        : {}),
    };
  }

  function computeElapsed(timestamps = {}) {
    const elapsed = (start, end) => {
      if (!start || !end) return null;
      const startMs = Date.parse(start);
      const endMs = Date.parse(end);
      return Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs ? endMs - startMs : null;
    };
    return {
      toUsableMs: elapsed(timestamps.startedAt, timestamps.usableAt),
      toStrategyApprovalMs: elapsed(timestamps.startedAt, timestamps.strategyApprovedAt),
      toFirstDraftApprovalMs: elapsed(timestamps.startedAt, timestamps.firstDraftApprovedAt),
    };
  }

  function firstApprovalEvent(campaignId) {
    const rows = database.prepare("SELECT data FROM approval_events WHERE campaign_id = ? ORDER BY sequence").all(campaignId);
    for (const row of rows) {
      const event = JSON.parse(row.data);
      if (event.action === "approve" && event.at) return event;
    }
    return null;
  }

  function recordStrategyFirstDraftApproval(strategyId, campaignId, variantId, at) {
    const row = database.prepare("SELECT data FROM strategies WHERE id = ?").get(strategyId);
    if (!row) return;
    const data = JSON.parse(row.data);
    if (!data.approval || data.approval.campaignId !== campaignId) return;
    if (data.timestamps.firstDraftApprovedAt) return;
    data.timestamps.firstDraftApprovedAt = at;
    data.approval.firstDraftApprovedAt = at;
    data.updatedAt = at;
    writeStrategy(data);
    appendStrategyEvent(strategyId, {
      type: "draft.approved",
      at,
      message: "First linked draft approval recorded through the existing revision-bound endpoint.",
      variantId,
      campaignId,
    });
  }

  function buildSummary(campaignId) {
    const campaign = campaignById(campaignId);
    const rows = campaign.variants.map((variant) => {
      const exports = database.prepare(`
        SELECT refs.revision, refs.ref,
          (SELECT data FROM observations WHERE ref = refs.ref ORDER BY as_of DESC LIMIT 1) AS data,
          (SELECT data FROM receipts WHERE ref = refs.ref) AS receipt,
          (SELECT COUNT(*) FROM signups WHERE ref = refs.ref) AS signups
        FROM exports AS refs
        WHERE refs.variant_id = ? ORDER BY refs.exported_at DESC, refs.rowid DESC
      `).all(variant.id);
      const history = exports.map((row) => ({
        revision: row.revision,
        observation: row.data ? JSON.parse(row.data) : null,
        receipt: row.receipt ? JSON.parse(row.receipt) : null,
        optIns: Number(row.signups),
      }));
      const current = history.find(({ revision }) => revision === variant.revision);
      const observation = current?.observation ?? null;
      const clickRate = observation && observation.impressions > 0 && observation.clicks !== null
        ? observation.clicks / observation.impressions
        : null;
      return {
        id: variant.id,
        channel: variant.channel,
        label: variant.label,
        revision: variant.revision,
        observation,
        receipt: current?.receipt ?? null,
        clickRate,
        optIns: current?.optIns ?? null,
        exported: Boolean(current),
        history: history.filter(({ revision }) => revision !== variant.revision),
      };
    });
    return { rows, nextTest: describeNextTest(rows) };
  }

  function linkedCampaignInfo(data) {
    const campaign = campaignById(data.approval.campaignId);
    const linkedSummary = buildSummary(campaign.id);
    const approvals = database.prepare("SELECT data FROM approval_events WHERE campaign_id = ? ORDER BY sequence")
      .all(campaign.id).map((row) => JSON.parse(row.data));
    return {
      id: campaign.id,
      createdAt: campaign.createdAt,
      note: campaign.note,
      goal: campaign.goal,
      cta: campaign.cta,
      source: campaign.source,
      profile: campaign.profile,
      lineage: campaign.lineage,
      strategyId: campaign.strategyId ?? null,
      conceptId: campaign.conceptId ?? null,
      variants: campaign.variants.map(({ id, channel, label, hook, revision, status, approvedAt, destination, format }) => ({
        id, channel, label, hook, revision, status, approvedAt, destination, format,
      })),
      approvals,
      firstDraftApprovedAt: data.timestamps.firstDraftApprovedAt ?? null,
      reviewUrl: data.approval.reviewUrl,
      summary: linkedSummary,
      publicationReceipts: linkedSummary.rows.filter((row) => row.receipt).map((row) => ({
        variantId: row.id,
        channel: row.channel,
        label: row.label,
        revision: row.revision,
        ...row.receipt,
      })),
    };
  }

  function getStrategy(id) {
    let data = strategyRow(id);
    if (data.approval?.campaignId && !data.timestamps.firstDraftApprovedAt) {
      const first = firstApprovalEvent(data.approval.campaignId);
      if (first) {
        recordStrategyFirstDraftApproval(data.id, data.approval.campaignId, first.variantId, first.at);
        data = strategyRow(id);
      }
    }
    const linkedCampaign = data.approval?.campaignId ? linkedCampaignInfo(data) : null;
    const opportunity = opportunityByStrategy(id);
    const { review, ...strategyData } = data;
    return {
      ...strategyData,
      approvalQueue: data.artifacts?.approvalQueue ?? null,
      elapsed: computeElapsed(data.timestamps),
      events: strategyEvents(id),
      linkedCampaign,
      sourceReceipts: (data.sources?.items ?? []).filter((item) => item.status === "fetched").map((item) => item.receipt),
      publicationReceipts: linkedCampaign?.publicationReceipts ?? [],
      opportunity: opportunity
        ? opportunitySummary(opportunity, commercialForOpportunity(opportunity.id), {
          decisionAid: dispatchEnabled ? buildDecisionAidView(opportunity, data) : null,
        })
        : null,
      revenue: null,
      revenueNote: REVENUE_NOTE,
      ...(dispatchEnabled
        ? {
          evidenceReview: buildEvidenceReviewView(data),
          dispatch: {
            enabled: true,
            schemaVersion: DISPATCH_SCHEMA_VERSION,
            eventsEndpoint: `/api/strategies/${id}/events`,
            cancelEndpoint: `/api/strategies/${id}/cancel`,
          },
        }
        : {}),
    };
  }

  function normalizeSourceList(input) {
    const rawSources = input.sources ?? [];
    if (!Array.isArray(rawSources)) throw new InputError("List source URLs as an array.", 422);
    const trimmed = rawSources.map((raw) => {
      if (typeof raw !== "string") throw new InputError("Enter each source URL as text.", 422);
      return raw.trim();
    });
    if (trimmed.some((value) => !value)) throw new InputError("Source URLs cannot be empty.", 422);
    if (trimmed.length > MAX_SOURCE_URLS) {
      throw new InputError(`List at most ${MAX_SOURCE_URLS} explicit source URLs.`, 422);
    }
    const seen = new Set();
    const accepted = [];
    for (const raw of trimmed) {
      const validation = validateSourceUrl(raw, allowedSourceHosts);
      if (!validation.ok && validation.code === "invalid") {
        throw new InputError(`Source URL rejected: ${validation.reason}`, 422);
      }
      if (seen.has(validation.url)) continue;
      seen.add(validation.url);
      accepted.push(validation.ok
        ? { url: validation.url, host: validation.host, allowed: true }
        : { url: validation.url, host: validation.host, allowed: false, skipReason: validation.reason });
    }
    return accepted;
  }

  function stageStart(data, key) {
    const at = currentTime();
    const stage = data.stages.find((entry) => entry.key === key);
    stage.state = "running";
    stage.startedAt = stage.startedAt ?? at;
    stage.completedAt = null;
    stage.message = "";
    data.updatedAt = at;
    writeStrategy(data);
    const event = {
      type: "stage.started",
      at,
      stage: key,
      message: `${stage.title} started.`,
    };
    if (dispatchEnabled) {
      event.strategyId = data.id;
      event.taskId = key;
      event.role = stage.title;
    }
    appendStrategyEvent(data.id, event);
  }

  function stageFinish(data, key, state, message = "") {
    const at = currentTime();
    const stage = data.stages.find((entry) => entry.key === key);
    stage.state = state;
    stage.completedAt = at;
    stage.message = message;
    data.updatedAt = at;
    writeStrategy(data);
    const event = {
      type: state === "complete" ? "stage.completed" : state === "partial" ? "stage.partial" : "stage.blocked",
      at,
      stage: key,
      message: message || `${stage.title} ${state}.`,
    };
    if (dispatchEnabled) {
      event.strategyId = data.id;
      event.taskId = key;
      event.role = stage.title;
    }
    appendStrategyEvent(data.id, event);
  }

  async function runStrategy(id, accepted, controller) {
    const failSafe = () => {
      if (closed || controller.signal.aborted) return;
      try {
        const data = strategyRow(id);
        const at = currentTime();
        const active = data.stages.find((stage) => stage.state === "running")
          ?? data.stages.find((stage) => stage.state === "pending");
        if (active) {
          active.state = "blocked";
          active.completedAt = at;
          active.message = "The run stopped before this stage completed.";
        }
        data.status = "blocked";
        data.updatedAt = at;
        writeStrategy(data);
        appendStrategyEvent(id, {
          type: "strategy.blocked",
          at,
          message: "The strategy run was blocked before it could finish.",
        });
      } catch {
        // If the workspace closed, leave the persisted running state for restart recovery.
      }
    };

    try {
      const data = strategyRow(id);
      const brand = data.profileSnapshot;
      const founderInputs = data.founderInputs;
      const objective = findObjective(data.objective);
      if (!objective) throw new Error("Unknown objective.");

      stageStart(data, "product-intelligence");
      data.artifacts.productIntelligence = buildProductIntelligence({
        brand,
        founderInputs,
        startedAt: data.createdAt,
      });
      stageFinish(data, "product-intelligence", "complete");

      stageStart(data, "customer-pain");
      data.artifacts.customerPain = buildCustomerPain({
        brand,
        founderInputs,
        assumptions: data.assumptions,
        objective,
      });
      stageFinish(data, "customer-pain", "complete");

      stageStart(data, "source-support");
      for (const source of accepted) {
        if (closed || controller.signal.aborted) return;
        let result;
        if (!source.allowed) {
          result = { status: "skipped", reason: source.skipReason };
        } else {
          if (dispatchEnabled) {
            const requestedAt = currentTime();
            appendStrategyEvent(data.id, {
              type: "source.requested",
              at: requestedAt,
              stage: "source-support",
              strategyId: data.id,
              sourceId: sourceIdFor(data.id, source.url),
              taskId: "source-support",
              url: source.url,
              host: source.host,
              requestedAt,
              requestedAs: source.requestedAs ?? null,
              message: `Server HTTPS retrieval requested for ${source.host}.`,
            });
          }
          try {
            result = await raceAbort(Promise.resolve().then(() => retrieveSource(source.url, {
              allowedHosts: allowedSourceHosts,
              signal: controller.signal,
              timeoutMs: SOURCE_TIMEOUT_MS,
              maxBytes: MAX_SOURCE_BYTES,
            })), controller.signal);
          } catch {
            if (closed || controller.signal.aborted) return;
            result = { status: "blocked", reason: "The source could not be retrieved." };
          }
        }
        if (closed || controller.signal.aborted) return;
        const item = normalizeSourceItem(source, result);
        if (dispatchEnabled) {
          item.sourceId = sourceIdFor(data.id, source.url);
          if (source.requestedAs) item.requestedAs = source.requestedAs;
        }
        const at = currentTime();
        data.sources.items.push(item);
        data.sources.fetched = data.sources.items.filter((entry) => entry.status === "fetched").length;
        data.sources.skipped = data.sources.items.filter((entry) => entry.status === "skipped").length;
        data.sources.blocked = data.sources.items.filter((entry) => entry.status === "blocked").length;
        data.sources.coverageRatio = data.sources.total ? data.sources.fetched / data.sources.total : null;
        data.updatedAt = at;
        writeStrategy(data);
        const event = {
          type: item.status === "fetched" ? "source.fetched" : item.status === "skipped" ? "source.skipped" : "source.blocked",
          at,
          stage: "source-support",
          message: item.status === "fetched"
            ? `Retrieved ${source.host} (${item.receipt.bytes} bytes).`
            : `${source.host}: ${item.reason}`,
          url: source.url,
          status: item.status,
        };
        if (dispatchEnabled) {
          event.strategyId = data.id;
          event.sourceId = sourceIdFor(data.id, source.url);
          event.taskId = "source-support";
          event.host = source.host;
          if (source.requestedAs) event.requestedAs = source.requestedAs;
          if (item.status === "fetched") {
            event.retrievedAt = item.fetchedAt;
            event.title = item.title;
            event.excerpt = item.excerpt;
            event.provenance = {
              url: item.url,
              host: item.host,
              fetchedAt: item.fetchedAt,
              title: item.title,
              excerptSource: item.excerptSource ?? null,
              excerptLabel: item.excerptLabel ?? null,
              receipt: item.receipt ?? null,
              untrusted: true,
            };
          } else {
            event.reason = item.reason;
            event.recordedAt = at;
            event.provenance = {
              url: item.url,
              host: item.host,
              untrusted: true,
              attempted: item.status === "blocked",
            };
          }
        }
        appendStrategyEvent(data.id, event);
      }
      const sourceState = sourceStageState(data.sources.total, data.sources.fetched);
      data.tentative = sourceState !== "complete";
      data.sources.tentative = data.tentative;
      data.artifacts.sourceSupport = buildSourceSupport(data.sources);
      const sourceMessage = data.sources.total === 0
        ? "No external source URLs were requested; market and competitor statements remain hypotheses."
        : `${data.sources.fetched} of ${data.sources.total} sources fetched; ${data.sources.skipped} skipped, ${data.sources.blocked} blocked.`;
      stageFinish(data, "source-support", sourceState, sourceMessage);
      if (dispatchEnabled) {
        for (const item of data.sources.items.filter((entry) => entry.status === "fetched")) {
          appendStrategyEvent(data.id, {
            type: "evidence.added",
            at: currentTime(),
            stage: "source-support",
            strategyId: data.id,
            taskId: "source-support",
            evidenceId: evidenceIdFor(data.id, item.url, item.receipt?.contentHash ?? ""),
            sourceIds: [sourceIdFor(data.id, item.url)],
            sourceUrls: [item.url],
            summary: item.excerpt,
            classification: "claim",
            evidenceClass: "source-verified-excerpt",
            provenance: {
              url: item.url,
              host: item.host,
              fetchedAt: item.fetchedAt,
              title: item.title,
              contentHash: item.receipt?.contentHash ?? null,
              untrusted: true,
            },
            message: `Evidence record added from retrieved source ${item.host}.`,
          });
        }
      }

      stageStart(data, "competitive-positioning");
      data.artifacts.competitivePositioning = buildCompetitivePositioning({
        brand,
        assumptions: data.assumptions,
        objective,
      });
      stageFinish(data, "competitive-positioning", "complete");

      stageStart(data, "offer-conversion");
      data.artifacts.offerConversion = buildOfferConversion({
        brand,
        founderInputs,
        assumptions: data.assumptions,
        objective,
        sources: data.sources,
      });
      stageFinish(data, "offer-conversion", "complete");

      stageStart(data, "campaign-concepts");
      const concepts = buildConcepts({
        brand,
        founderInputs,
        assumptions: data.assumptions,
        objective,
        sources: data.sources,
      });
      data.artifacts.concepts = concepts;
      data.selection = {
        conceptId: concepts[0].id,
        selectionSource: "recommendation-default",
        selectedAt: currentTime(),
      };
      data.revision = strategyRevision(data);
      stageFinish(data, "campaign-concepts", "complete", "Three differentiated concepts are ready for selection.");

      stageStart(data, "founder-voice");
      data.artifacts.founderVoice = buildFounderVoice({ brand, concepts });
      stageFinish(data, "founder-voice", "complete");

      stageStart(data, "approval-queue");
      data.artifacts.approvalQueue = buildApprovalQueue({
        concepts,
        selection: data.selection,
        revision: data.revision,
      });
      stageFinish(data, "approval-queue", "complete");

      stageStart(data, "measurement-plan");
      data.artifacts.measurementPlan = buildMeasurementPlan({ objective });
      stageFinish(data, "measurement-plan", "complete");

      const usableAt = currentTime();
      data.usable = true;
      data.timestamps.usableAt = usableAt;
      data.status = sourceState === "blocked" ? "blocked" : sourceState === "partial" ? "partial" : "complete";
      data.tentative = sourceState !== "complete";
      data.updatedAt = usableAt;
      writeStrategy(data);
      const completedEvent = {
        type: "strategy.completed",
        at: usableAt,
        message: data.status === "complete"
          ? "Strategy artifacts are usable."
          : `Strategy artifacts are usable and explicitly tentative (${data.status} source coverage).`,
        status: data.status,
      };
      if (dispatchEnabled) {
        completedEvent.strategyId = data.id;
        completedEvent.revision = data.revision;
        completedEvent.evidenceIds = (data.sources.items ?? [])
          .filter((entry) => entry.status === "fetched")
          .map((entry) => evidenceIdFor(data.id, entry.url, entry.receipt?.contentHash ?? ""));
        completedEvent.conceptIds = (data.artifacts.concepts ?? []).map((concept) => concept.id);
      }
      appendStrategyEvent(data.id, completedEvent);

      if (!closed && !controller.signal.aborted && !opportunityByStrategy(data.id)) {
        const opportunity = buildOpportunity({ strategy: data, now: currentTime() });
        transaction(() => {
          insertOpportunity(opportunity);
          const opportunityEvent = {
            type: "opportunity.created",
            at: opportunity.createdAt,
            opportunityId: opportunity.id,
            status: opportunity.status,
            evidenceSourceRefs: opportunity.evidence.map((item) => item.sourceUrl),
            message: "Evidence-backed opportunity created from retrieved public sources and founder inputs.",
          };
          if (dispatchEnabled) {
            const evidenceIds = opportunity.evidence.map((item) =>
              evidenceIdFor(data.id, item.sourceUrl, item.contentHash ?? ""));
            const timingEvidence = opportunity.evidence.filter((item) =>
              (item.supportedContexts ?? []).includes("timing"));
            opportunityEvent.strategyId = data.id;
            opportunityEvent.revision = data.revision;
            opportunityEvent.evidenceIds = evidenceIds;
            opportunityEvent.summary = opportunity.title;
            opportunityEvent.whyNow = timingEvidence.length
              ? `Timing context from retrieved source ${timingEvidence[0].host}; no purchase urgency inferred.`
              : "No retrieved source established timing; why-now remains unverified.";
            opportunityEvent.limitations = "Retrieved excerpts support product or timing context only; demand, readiness, intent, revenue and qualification are not proven. Founder evidence and explicit owner qualification remain required.";
          }
          appendStrategyEvent(data.id, opportunityEvent);
          if (dispatchEnabled) {
            appendStrategyEvent(data.id, {
              type: "strategy.ready",
              at: currentTime(),
              stage: "measurement-plan",
              strategyId: data.id,
              opportunityId: opportunity.id,
              revision: data.revision,
              evidenceIds: opportunityEvent.evidenceIds,
              conceptIds: (data.artifacts.concepts ?? []).map((concept) => concept.id),
              artifactRefs: [
                `artifact:${data.id}:productIntelligence`,
                `artifact:${data.id}:customerPain`,
                `artifact:${data.id}:sourceSupport`,
                `artifact:${data.id}:concepts`,
                `artifact:${data.id}:approvalQueue`,
                `artifact:${data.id}:measurementPlan`,
              ],
              message: "Evidence, opportunity and strategy link record persisted from successful run artifacts.",
            });
          }
        });
      }
    } catch {
      failSafe();
    } finally {
      activeRuns.delete(id);
    }
  }

  function recoverInterruptedRuns() {
    const rows = database.prepare("SELECT data FROM strategies").all();
    for (const row of rows) {
      const data = JSON.parse(row.data);
      if (data.status !== "running") continue;
      const at = currentTime();
      data.status = "interrupted";
      data.interruptedAt = at;
      data.updatedAt = at;
      data.stages = (data.stages ?? []).map((stage) => stage.state === "running"
        ? { ...stage, state: "interrupted", completedAt: at, message: "The workspace restarted before this stage completed." }
        : stage);
      writeStrategy(data);
      appendStrategyEvent(data.id, {
        type: "strategy.interrupted",
        at,
        message: "The workspace restarted while this run was in progress. Start a new strategy to continue.",
      });
    }
  }

  function assertEditable(data, revision) {
    if (data.status === "running") throw new InputError("Wait for the strategy run to finish.", 409);
    if (data.status === "interrupted") {
      throw new InputError("This run was interrupted. Start a new strategy to continue.", 409);
    }
    if (!data.usable) throw new InputError("This strategy is not usable yet.", 409);
    if (data.approval) throw new InputError("This strategy is already approved and linked to a campaign. Start a new run for different support.", 409);
    if (typeof revision !== "string" || revision !== data.revision) {
      throw new InputError("The strategy changed. Reload it before making changes.", 409);
    }
  }

  function findSourceBySourceId(data, sourceId) {
    for (const item of data.sources?.items ?? []) {
      if (sourceIdForItem(data, item) === sourceId) return item;
    }
    return null;
  }

  function recalculateStrategySupport(data) {
    const active = activeSourcesView(data);
    const regenerated = regenerateArtifacts(data, { sources: active });
    data.artifacts = regenerated.artifacts;
    data.selection = regenerated.selection;
    data.revision = strategyRevision(data);
    data.artifacts.approvalQueue = buildApprovalQueue({
      concepts: data.artifacts.concepts,
      selection: data.selection,
      revision: data.revision,
    });
    data.tentative = Boolean(data.artifacts.sourceSupport?.tentative);
    data.updatedAt = currentTime();
    return active;
  }

  function insertCampaign({
    brand,
    note,
    goal,
    cta,
    additionalChannels = [],
    parent = null,
    strategyId = null,
    conceptId = null,
    strategyRevision = null,
    tentative = false,
  }) {
    const selected = additionalChannels ?? [];
    if (!Array.isArray(selected) || selected.some((key) => !["instagram", "youtube-shorts"].includes(key))) {
      throw new InputError("Choose Instagram Reels or YouTube Shorts for optional video drafts.");
    }
    const defaults = draftCampaign({ brand, note, cta });
    const optional = videoDerivatives([...new Set(selected)], defaults.filter(({ channel }) => channel === "tiktok"), brand);
    const id = randomUUID();
    const campaign = {
      id,
      createdAt: currentTime(),
      profile: brand,
      source: brand.source,
      note,
      goal,
      cta,
      lineage: {
        parentId: parent?.id ?? null,
        narrativeId: parent?.lineage?.narrativeId ?? parent?.id ?? id,
        narrativeRevision: digest([note, brand.source.id, brand.voice]),
      },
      generation: "offline",
      variable: "hook",
      hypothesis: "A founder-led opening and a buyer-led opening may draw different responses.",
      metric: "Consented beta signups",
      windowHours: 24,
      variants: [...defaults, ...optional].map((draft) => {
        const variant = {
          ...draft,
          id: randomUUID(),
          sourceId: brand.source.id,
          destination: draft.channel,
          format: channels[draft.channel].format,
          mediaRef: channels[draft.channel].metric === "views" ? "founder-recorded-script" : null,
          schedule: null,
          status: "pending",
          approvedAt: null,
        };
        return { ...variant, revision: revisions(variant) };
      }),
    };
    if (strategyId) {
      campaign.strategyId = strategyId;
      campaign.conceptId = conceptId ?? null;
      campaign.strategyRevision = strategyRevision;
      campaign.tentative = tentative;
    }
    database.prepare("INSERT INTO campaigns VALUES (?, ?, ?)")
      .run(campaign.id, campaign.createdAt, JSON.stringify(campaign));
    return campaign;
  }


  function assertExecutionEnabled() {
    if (!executionEnabled || !dispatchEnabled) throw noMatch("Route");
  }

  function assertCampaignEnabled() {
    if (!campaignEnabled || !executionEnabled || !dispatchEnabled) throw noMatch("Route");
  }

  function clone(value) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  }

  function executionCampaignId(data) {
    if (data.approval?.campaignId) return data.approval.campaignId;
    const row = database.prepare(`
      SELECT id FROM campaigns
      WHERE json_extract(data, '$.strategyId') = ?
      ORDER BY created_at DESC, rowid DESC LIMIT 1
    `).get(data.id);
    return row?.id ?? null;
  }

  function executionAnchorRevision(data) {
    if (data.approval?.revision) return data.approval.revision;
    if (data.revision) return data.revision;
    const campaignId = executionCampaignId(data);
    if (campaignId) {
      const row = database.prepare("SELECT data FROM campaigns WHERE id = ?").get(campaignId);
      const campaign = row ? JSON.parse(row.data) : null;
      if (campaign?.strategyRevision) return campaign.strategyRevision;
    }
    return digest({
      legacyExecutionAnchor: true,
      id: data.id,
      approvalCampaignId: campaignId,
      objective: data.objective?.key ?? data.objective ?? null,
      selection: data.selection?.conceptId ?? null,
      profileSourceId: data.profileSnapshot?.source?.id ?? null,
      founderInputs: data.founderInputs ?? null,
      concepts: (data.artifacts?.concepts ?? []).map((concept) => [
        concept.id, concept.title, concept.hook, concept.offer, concept.cta,
      ]),
    });
  }

  function executionApprovedAnchor(data, revision) {
    const campaignId = executionCampaignId(data);
    if (!campaignId) {
      throw new InputError("Approve the strategy and create its linked campaign before execution.", 409);
    }
    if (data.revision && data.approval?.revision && data.revision !== data.approval.revision) {
      throw new InputError("The strategy changed after approval. Review the current revision before execution.", 409);
    }
    const anchorRevision = executionAnchorRevision(data);
    if (typeof revision !== "string" || revision !== anchorRevision) {
      throw new InputError("The strategy changed. Reload the approved revision before continuing.", 409);
    }
    return { anchorRevision, campaignId };
  }

  function preferredSocialVariant(campaign, channel) {
    const variants = (campaign?.variants ?? []).filter((variant) => variant.channel === channel);
    return variants.find((variant) => variant.label === "A") ?? variants[0] ?? null;
  }

  function snapshotExecutionPackage(pkg) {
    const copy = clone(pkg);
    delete copy.history;
    return copy;
  }

  function uniqueReasons(reasons) {
    const seen = new Set();
    const result = [];
    for (const reason of reasons.filter(Boolean)) {
      const key = `${reason.code ?? ""}\u0000${reason.channel ?? ""}\u0000${reason.variantId ?? ""}\u0000${reason.kind ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(reason);
    }
    return result;
  }

  function executionStaleReasons(data, campaign, pkg) {
    const reasons = [];
    const add = (reason) => reasons.push(reason);
    const selected = data.execution?.creative?.selected ?? null;
    const packageOptionId = (pkg.artifacts ?? []).find((artifact) => artifact.lineage?.creativeOptionId)?.lineage.creativeOptionId ?? null;
    if (!selected || selected.creativeRevision !== pkg.creativeRevision ||
      (packageOptionId && packageOptionId !== selected.optionId)) {
      add({ code: "creative_changed", message: "The selected creative changed after this package was produced." });
    }
    if (pkg.strategyRevision !== executionAnchorRevision(data)) {
      add({ code: "strategy_revision_changed", message: "The approved strategy anchor changed after this package was produced." });
    }
    for (const [kind, channel] of [["social-x", "x"], ["social-linkedin", "linkedin"]]) {
      const artifact = (pkg.artifacts ?? []).find((entry) => entry.kind === kind);
      const reviewed = (campaign?.variants ?? []).find((variant) => variant.channel === channel && variant.id === artifact?.variantId) ?? null;
      const current = campaign ? preferredSocialVariant(campaign, channel) : null;
      if (!artifact || !reviewed || artifact.revision !== reviewed.revision || !current || current.id !== artifact.variantId) {
        add({
          code: "social_revision_changed",
          message: `The current ${channel} draft revision no longer matches the reviewed package.`,
          channel,
          variantId: reviewed?.id ?? current?.id ?? artifact?.variantId ?? null,
          previousRevision: artifact?.revision ?? null,
          currentRevision: reviewed?.revision ?? current?.revision ?? null,
        });
      } else if (reviewed.status === "rejected") {
        add({
          code: "social_rejected",
          message: `The reviewed ${channel} draft was rejected; review the package again.`,
          channel,
          variantId: reviewed.id,
          previousRevision: artifact.revision,
          currentRevision: reviewed.revision,
        });
      }
    }
    for (const kind of ["article", "social-x", "social-linkedin", "graphic", "landing"]) {
      if (!(pkg.artifacts ?? []).some((artifact) => artifact.kind === kind)) {
        add({ code: "required_artifact_missing", message: `Required artifact ${kind} is missing.`, kind });
      }
    }
    for (const stored of pkg.staleReasons ?? []) add(stored);
    return uniqueReasons(reasons);
  }

  function executionPackageView(data, campaign) {
    const pkg = data.execution?.package ?? null;
    if (!pkg) return null;
    const staleReasons = executionStaleReasons(data, campaign, pkg);
    const stale = staleReasons.length > 0;
    const review = pkg.review ?? null;
    const ready = Boolean(!stale && review?.decision === "pass" && pkg.ready);
    const state = stale
      ? "review_required"
      : ready
        ? "ready"
        : review?.decision === "reject"
          ? "review_rejected"
          : "review_required";
    return {
      ...clone(pkg),
      stale,
      staleReasons,
      review: clone(review),
      ready,
      state,
    };
  }

  function executionHandoffView(handoff) {
    if (!handoff) return null;
    const row = handoff.exportRef
      ? database.prepare("SELECT data FROM receipts WHERE ref = ?").get(handoff.exportRef)
      : null;
    const receipt = row ? JSON.parse(row.data) : null;
    return {
      ...clone(handoff),
      receipt,
      publicationRecorded: Boolean(receipt),
      sent: false,
      status: receipt ? "receipt-recorded" : "handed-off-manual",
    };
  }

  function executionLearning(campaign) {
    if (!campaign) return null;
    const summary = buildSummary(campaign.id);
    const hasOutcome = summary.rows.some((row) => row.observation || row.receipt || (row.optIns ?? 0) > 0);
    return {
      source: "existing-campaign-summary",
      outcomes: hasOutcome
        ? summary.rows.map((row) => ({
          variantId: row.id,
          channel: row.channel,
          label: row.label,
          revision: row.revision,
          observation: row.observation,
          receipt: row.receipt,
          optIns: row.optIns,
        }))
        : null,
      nextTest: summary.nextTest,
      missing: !hasOutcome,
      note: hasOutcome
        ? "Outcomes come from existing owner-recorded campaign observations, receipts and consented beta attribution."
        : "No measured outcome is recorded yet. Missing is not zero.",
    };
  }

  function executionProjection(data) {
    const linkedCampaignId = executionCampaignId(data);
    const campaign = linkedCampaignId ? campaignById(linkedCampaignId) : null;
    const pkg = executionPackageView(data, campaign);
    const handoff = executionHandoffView(data.execution?.handoff ?? null);
    if (handoff && pkg && handoff.packageRevision !== pkg.revision) handoff.stale = true;
    const learning = executionLearning(campaign);
    return {
      enabled: true,
      schemaVersion: EXECUTION_SCHEMA_VERSION,
      strategyId: data.id,
      anchorRevision: executionAnchorRevision(data),
      approval: clone(data.approval ?? null),
      challenge: buildChallengeView(data),
      creative: clone(data.execution?.creative ?? { generations: [], selected: null, history: [] }),
      package: pkg,
      handoff,
      release: clone(data.execution?.release ?? null),
      learning,
      gaps: [
        "Frontend execution workspace is a follow-up task; this slice exposes owner-only backend routes.",
        "Handoff uses the existing manual X composer and never sends or schedules a post.",
        "No publishing connector, deployment, paid spend, analytics import or automated audience action is added.",
        handoff?.receipt
          ? "An owner-reported receipt exists for the handoff; it is not an independent platform verification."
          : "No publication receipt is recorded; a manual handoff or draft is not a receipt.",
        learning?.missing
          ? "Measured outcomes are missing; the learning summary is not a result."
          : "Outcomes are projected from existing owner-recorded campaign authority.",
      ],
      endpoints: {
        project: `/api/strategies/${data.id}/execution`,
        challenge: `/api/strategies/${data.id}/execution/challenge`,
        creativeOptions: `/api/strategies/${data.id}/execution/creative-options`,
        creativeReroll: `/api/strategies/${data.id}/execution/creative-options/reroll`,
        creativeSelect: `/api/strategies/${data.id}/execution/creative-select`,
        produce: `/api/strategies/${data.id}/execution/produce`,
        article: `/api/strategies/${data.id}/execution/article`,
        review: `/api/strategies/${data.id}/execution/review`,
        handoff: `/api/strategies/${data.id}/execution/handoff`,
        release: `/api/strategies/${data.id}/execution/release`,
      },
    };
  }

  function invalidateExecutionPackage(data, at, reason) {
    const pkg = data.execution?.package;
    if (!pkg) return null;
    const invalidationCounter = (pkg.invalidationCounter ?? 0) + 1;
    const next = {
      ...pkg,
      history: [...(pkg.history ?? []), snapshotExecutionPackage(pkg)],
      invalidationCounter,
      review: null,
      ready: false,
      stale: true,
      state: "review_required",
      staleReasons: uniqueReasons([...(pkg.staleReasons ?? []), reason]),
      updatedAt: at,
    };
    next.revision = executionPackageRevision({
      strategyRevision: next.strategyRevision,
      creativeRevision: next.creativeRevision,
      artifacts: next.artifacts,
      invalidationCounter,
    });
    data.execution.package = next;
    data.updatedAt = at;
    return next;
  }

  function invalidateExecutionForCampaign(campaign, at, reason) {
    if (!executionEnabled || !dispatchEnabled || !campaign?.strategyId) return;
    const row = database.prepare("SELECT data FROM strategies WHERE id = ?").get(campaign.strategyId);
    if (!row) return;
    const data = JSON.parse(row.data);
    const next = invalidateExecutionPackage(data, at, reason);
    if (!next) return;
    writeStrategy(data);
    appendStrategyEvent(data.id, {
      type: "execution.stale",
      at,
      strategyId: data.id,
      packageRevision: next.revision,
      code: reason.code,
      channel: reason.channel ?? null,
      variantId: reason.variantId ?? null,
      message: reason.message,
    });
  }

  function executionArtifact({ data, campaign, concept, kind, content, mediaType, rightsStatus, version = 1, extra = {} }) {
    const selected = data.execution?.creative?.selected ?? null;
    const artifact = {
      id: randomUUID(),
      kind,
      version,
      createdAt: currentTime(),
      mediaType,
      rightsStatus,
      sourceRefs: [...(concept?.sourceRefs ?? [])],
      storageRef: `strategy:${data.id}:execution:${kind}`,
      lineage: {
        strategyId: data.id,
        strategyRevision: executionAnchorRevision(data),
        campaignId: campaign.id,
        conceptId: concept?.id ?? null,
        creativeGenerationId: selected?.generationId ?? null,
        creativeOptionId: selected?.optionId ?? null,
        creativeRevision: selected?.creativeRevision ?? null,
      },
      ...extra,
      content,
    };
    artifact.contentHash = executionContentHash(artifact);
    return artifact;
  }

  function selectedCreativeOption(data) {
    const selected = data.execution?.creative?.selected;
    if (!selected) return null;
    const generation = (data.execution?.creative?.generations ?? []).find((entry) => entry.id === selected.generationId);
    const option = generation?.options?.find((entry) => entry.id === selected.optionId);
    if (!generation || !option || generation.revision !== selected.creativeRevision) return null;
    return { selected, generation, option };
  }


  function exportCampaignRecord(campaignId, publicOrigin, { transactional = true, exactVariant = null } = {}) {
    const action = () => {
      const campaign = campaignById(campaignId);
      const approved = campaign.variants.filter(({ status }) => status === "approved");
      if (!approved.length) throw new InputError("Approve a current draft before exporting.", 409);
      const scoped = exactVariant
        ? approved.filter((variant) => variant.id === exactVariant.id && variant.revision === exactVariant.revision)
        : approved;
      if (!scoped.length) {
        throw new InputError("Approve the exact current draft revision before exporting.", 409);
      }
      for (const variant of scoped) {
        const blocked = blockedWordingIn(variant);
        if (blocked) {
          throw new InputError(`An approved draft uses wording this brand never publishes: "${blocked}". Edit it before posting.`, 409);
        }
      }

      const variants = scoped.map((variant) => {
        const saved = savedExport(variant.id, variant.revision);
        const ref = saved?.ref ?? randomUUID();
        if (!saved) {
          database.prepare("INSERT INTO exports VALUES (?, ?, ?, ?, ?)")
            .run(ref, campaign.id, variant.id, variant.revision, currentTime());
        }
        const beta = new URL("/beta", publicOrigin);
        beta.search = new URLSearchParams({
          ref,
          utm_source: variant.channel,
          utm_medium: "organic",
          utm_campaign: campaign.id,
          utm_content: `${variant.label.toLowerCase()}-${variant.revision.slice(0, 10)}`,
        }).toString();
        const { id, channel, label, hook, body, cta, revision, sourceId, mediaRef, destination, schedule, format } = variant;
        return {
          id, channel, label, hook, body, cta, revision, sourceId, mediaRef, destination, schedule, format,
          betaUrl: beta.href,
          composerUrl: xComposer(variant, beta),
        };
      });

      return {
        campaignId,
        delivery: "manual",
        generation: campaign.generation,
        variable: campaign.variable,
        source: campaign.source,
        lineage: campaign.lineage,
        variants,
      };
    };
    return transactional ? transaction(action) : action();
  }

  const wordingKey = (value) => ` ${String(value).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
  function blockedPhrases() {
    const row = database.prepare("SELECT value FROM settings WHERE key = 'prefs'").get();
    const stored = row ? JSON.parse(row.value) : {};
    return Array.isArray(stored.blockedPhrases) ? stored.blockedPhrases : [];
  }
  function blockedWordingIn(variant) {
    const copy = wordingKey([variant.hook, variant.body, variant.cta].join("\n"));
    return blockedPhrases().find((phrase) => copy.includes(wordingKey(phrase))) ?? null;
  }

  function applyVariantReview(id, input, action) {
    return transaction(() => {
      const { campaign, variant } = campaignWithVariant(id);
      const previousRevision = variant.revision;
      if (input.revision !== variant.revision) {
        throw new InputError("The draft changed. Reload it before reviewing this revision.", 409);
      }
      if (action === "edit") {
        const hook = text(input.hook, "the opening hook", 125);
        if (hook === variant.hook) return variant;
        const counterpart = campaign.variants.find((draft) => draft.channel === variant.channel && draft.id !== id);
        if (hook.toLowerCase() === counterpart.hook.toLowerCase()) {
          throw new InputError("Choose a hook that differs from the other variant.");
        }
        if (variant.channel === "x" && [...[hook, variant.body, variant.cta].join("\n\n")].length + 25 > 280) {
          throw new InputError("Shorten the X hook to leave room for the approved copy and its link.");
        }
        variant.hook = hook;
        variant.status = "pending";
        variant.approvedAt = null;
        variant.revision = revisions(variant);
      } else {
        if (variant.status === (action === "approve" ? "approved" : "rejected")) return variant;
        const blocked = action === "approve" ? blockedWordingIn(variant) : null;
        if (blocked) {
          throw new InputError(`This draft uses wording this brand never publishes: "${blocked}". Edit it, then approve.`, 422);
        }
        const at = currentTime();
        variant.status = action === "approve" ? "approved" : "rejected";
        variant.approvedAt = action === "approve" ? at : null;
        writeCampaign(campaign);
        database.prepare("INSERT INTO approval_events (campaign_id, data) VALUES (?, ?)")
          .run(campaign.id, JSON.stringify({
            variantId: id,
            channel: variant.channel,
            label: variant.label,
            action,
            revision: variant.revision,
            previousRevision,
            at,
          }));
        if (action === "approve" && campaign.strategyId) {
          recordStrategyFirstDraftApproval(campaign.strategyId, campaign.id, id, at);
        }
        if (action === "reject") {
          invalidateExecutionForCampaign(campaign, at, {
            code: "social_rejected",
            message: "An existing social draft was rejected; review the package again.",
            variantId: id,
            channel: variant.channel,
          });
        }
        return variant;
      }
      const editedAt = currentTime();
      writeCampaign(campaign);
      database.prepare("INSERT INTO approval_events (campaign_id, data) VALUES (?, ?)")
        .run(campaign.id, JSON.stringify({
          variantId: id,
          channel: variant.channel,
          label: variant.label,
          action,
          revision: variant.revision,
          previousRevision,
          at: editedAt,
        }));
      invalidateExecutionForCampaign(campaign, editedAt, {
        code: "social_revision_changed",
        message: "An existing social draft revision changed; review the package again.",
        variantId: id,
        channel: variant.channel,
      });
      return variant;
    });
    }

// ---- Dispatch v4.2 campaign board helpers (owner-only, additive) ----

function boardState(data) {
  data.execution ??= { schemaVersion: EXECUTION_SCHEMA_VERSION };
  data.execution.board ??= {
    schemaVersion: CAMPAIGN_SCHEMA_VERSION,
    voice: null,
    package: null,
    reviews: {},
    reviewHistory: [],
    approval: null,
    approvalHistory: [],
    stages: {},
  };
  data.execution.board.reviews ??= {};
  data.execution.board.reviewHistory ??= [];
  data.execution.board.approvalHistory ??= [];
  data.execution.board.stages ??= {};
  return data.execution.board;
}

function stripVoiceHistory(voice) {
  if (!voice) return null;
  const copy = clone(voice);
  delete copy.history;
  return copy;
}

function snapshotBoardPackage(pkg) {
  const copy = clone(pkg);
  delete copy.history;
  return copy;
}

function boardVoiceRevision(board) {
  return board?.voice?.revision ?? null;
}

function preferredVariantsFor(campaign) {
  return {
    x: preferredSocialVariant(campaign, "x"),
    linkedin: preferredSocialVariant(campaign, "linkedin"),
  };
}

function boardStaleContext(data, campaign) {
  return {
    anchorRevision: executionAnchorRevision(data),
    voiceRevision: boardVoiceRevision(data.execution?.board ?? null),
    selectedCreative: selectedCreativeOption(data),
    preferredVariants: preferredVariantsFor(campaign),
  };
}

function socialSnapshot(variant, campaignId) {
  return {
    variantId: variant.id,
    campaignId,
    channel: variant.channel,
    label: variant.label,
    hook: variant.hook,
    body: variant.body,
    cta: variant.cta,
    revision: variant.revision,
    status: variant.status,
    destination: variant.destination,
    format: variant.format,
    mediaRef: variant.mediaRef,
    schedule: variant.schedule,
  };
}

function boardAssetStaleReasons(data, campaign, asset, context) {
  const reasons = [];
  const add = (reason) => reasons.push(reason);
  const kind = asset.kind;
  if ((asset.lineage?.strategyRevision ?? null) !== context.anchorRevision) {
    add({
      code: "strategy_revision_changed",
      message: "The approved strategy anchor changed after this asset was produced.",
      kind,
    });
  }
  if (CAMPAIGN_WRITING_KINDS.includes(kind) && (asset.lineage?.voiceRevision ?? null) !== context.voiceRevision) {
    add({
      code: "voice_changed",
      message: "The voice profile revision changed after this asset was produced.",
      kind,
    });
  }
  if (CAMPAIGN_VISUAL_KINDS.includes(kind)) {
    const selected = context.selectedCreative;
    if (!selected || asset.lineage?.creativeRevision !== selected.selected.creativeRevision ||
      asset.lineage?.creativeOptionId !== selected.selected.optionId) {
      add({
        code: "creative_changed",
        message: "The selected creative changed after this asset was produced.",
        kind,
      });
    }
  }
  if (kind === "social-x" || kind === "social-linkedin") {
    const channel = kind === "social-x" ? "x" : "linkedin";
    const live = context.preferredVariants?.[channel] ?? null;
    if (!live || live.id !== asset.variantId || live.revision !== asset.variantRevision) {
      add({
        code: "social_revision_changed",
        message: `The current ${channel} draft revision no longer matches this asset.`,
        channel,
        variantId: live?.id ?? asset.variantId ?? null,
        kind,
      });
    } else if (live.status === "rejected") {
      add({
        code: "social_rejected",
        message: `The current ${channel} draft was rejected; re-review it before passing this asset.`,
        channel,
        variantId: live.id,
        kind,
      });
    }
  }
  return reasons;
}

function boardAssetFromExecution(execArtifact, {
  data, concept, kind, voiceRevision: voiceRev = null, creativeRevision: creativeRev = null, variantRevision = null,
}) {
  const copy = clone(execArtifact);
  const originalRevision = copy.revision ?? null;
  delete copy.revision;
  const variantId = copy.variantId ?? null;
  const asset = {
    ...copy,
    variantId,
    variantRevision: kind === "social-x" || kind === "social-linkedin"
      ? (variantRevision ?? originalRevision)
      : null,
    lineage: {
      ...(copy.lineage ?? {}),
      voiceRevision: voiceRev ?? null,
      creativeRevision: creativeRev ?? null,
      board: true,
      reusedFrom: "execution",
    },
  };
  if (!Array.isArray(asset.sourceRefs)) asset.sourceRefs = [...(concept?.sourceRefs ?? [])];
  asset.contentHash = executionContentHash(asset);
  asset.revision = boardAssetRevision({
    kind,
    contentHash: asset.contentHash,
    strategyRevision: asset.lineage.strategyRevision ?? executionAnchorRevision(data),
    voiceRevision: voiceRev,
    creativeRevision: creativeRev,
    variantRevision: asset.variantRevision,
  });
  return asset;
}

function makeBoardAsset({
  data, concept, kind, content, mediaType, rightsStatus, sourceRefs = [],
  version = 1, id = null, createdAt = null, reusedFrom = "generated",
  voiceRevision: voiceRev = null, creativeRevision: creativeRev = null,
  variantRevision = null, extra = {},
}) {
  const asset = {
    id: id ?? randomUUID(),
    kind,
    version,
    createdAt: createdAt ?? currentTime(),
    mediaType,
    rightsStatus,
    sourceRefs: [...sourceRefs],
    lineage: {
      strategyId: data.id,
      strategyRevision: executionAnchorRevision(data),
      campaignId: executionCampaignId(data),
      conceptId: concept?.id ?? null,
      voiceRevision: voiceRev ?? null,
      creativeRevision: creativeRev ?? null,
      creativeGenerationId: data.execution?.creative?.selected?.generationId ?? null,
      creativeOptionId: data.execution?.creative?.selected?.optionId ?? null,
      board: true,
      reusedFrom,
    },
    ...extra,
    content,
  };
  asset.contentHash = executionContentHash(asset);
  asset.revision = boardAssetRevision({
    kind,
    contentHash: asset.contentHash,
    strategyRevision: asset.lineage.strategyRevision,
    voiceRevision: voiceRev,
    creativeRevision: creativeRev,
    variantRevision,
  });
  return asset;
}

function boardStagesView(board, { voice, pkg, allPassed, approval, anyReview }) {
  const stored = board?.stages ?? {};
  const titles = {
    voice: "Voice & Creative Studio",
    production: "Production Floor",
    editorial: "Editorial & QA",
    approval: "Campaign Review Desk",
  };
  const stage = (key, state) => ({
    key,
    title: titles[key],
    state,
    startedAt: stored[key]?.startedAt ?? null,
    completedAt: stored[key]?.completedAt ?? null,
  });
  return [
    stage("voice", voice ? "complete" : "pending"),
    stage("production", pkg ? "complete" : "pending"),
    stage("editorial", allPassed ? "complete" : anyReview ? "in_progress" : "pending"),
    stage("approval", approval ? "complete" : allPassed ? "in_progress" : "pending"),
  ];
}

function campaignBoardProjection(data) {
  const linkedCampaignId = executionCampaignId(data);
  const campaign = linkedCampaignId ? campaignById(linkedCampaignId) : null;
  const anchorRevision = executionAnchorRevision(data);
  const selectedCreative = selectedCreativeOption(data);
  const board = data.execution?.board ?? null;
  const voice = board?.voice ?? null;
  const voiceRev = voice?.revision ?? null;
  const pkg = board?.package ?? null;
  const preferredVariants = preferredVariantsFor(campaign);
  const context = { anchorRevision, voiceRevision: voiceRev, selectedCreative, preferredVariants };
  const storedReviews = board?.reviews ?? {};
  const assets = [];
  for (const asset of pkg?.artifacts ?? []) {
    const staleReasons = boardAssetStaleReasons(data, campaign, asset, context);
    const stale = staleReasons.length > 0;
    const stored = storedReviews[asset.id] ?? null;
    const currentReview = stored && !stale &&
      stored.contentHash === asset.contentHash && stored.revision === asset.revision
      ? stored
      : null;
    const reviewStatus = stale
      ? "stale"
      : currentReview
        ? (currentReview.decision === "pass" ? "passed" : "rejected")
        : "pending";
    const view = {
      ...clone(asset),
      review: clone(currentReview),
      reviewStatus,
      stale,
      staleReasons,
      editable: asset.kind !== "graphic",
      downloadUrl: `/api/strategies/${data.id}/campaign-board/artifacts/${asset.id}/download`,
    };
    if (asset.kind === "carousel") {
      view.slideDownloads = (asset.content?.slides ?? []).map((slide, index) => ({
        ordinal: index + 1,
        id: slide.id,
        title: slide.title,
        contentHash: slide.contentHash,
        downloadUrl: `/api/strategies/${data.id}/campaign-board/artifacts/${asset.id}/slides/${index + 1}/download`,
      }));
    }
    assets.push(view);
  }
  const presentKinds = new Set(assets.map((asset) => asset.kind));
  const missingKinds = CAMPAIGN_ASSET_KINDS.filter((kind) => !presentKinds.has(kind));
  const staleReasons = uniqueReasons([
    ...(pkg && pkg.strategyRevision !== anchorRevision
      ? [{ code: "strategy_revision_changed", message: "The approved strategy anchor changed after this package was produced." }]
      : []),
    ...(pkg && (!selectedCreative || pkg.creativeRevision !== selectedCreative.selected.creativeRevision)
      ? [{ code: "creative_changed", message: "The selected creative changed after this package was produced." }]
      : []),
    ...(pkg && (pkg.voiceRevision ?? null) !== voiceRev
      ? [{ code: "voice_changed", message: "The voice profile revision changed after this package was produced." }]
      : []),
    ...assets.flatMap((asset) => asset.staleReasons),
  ]);
  const allPassed = Boolean(pkg) && missingKinds.length === 0 &&
    assets.every((asset) => !asset.stale && asset.reviewStatus === "passed");
  const storedApproval = board?.approval ?? null;
  const approvalValid = Boolean(
    storedApproval && pkg && allPassed &&
    storedApproval.packageRevision === pkg.revision &&
    storedApproval.strategyRevision === anchorRevision &&
    storedApproval.creativeRevision === pkg.creativeRevision &&
    (storedApproval.voiceRevision ?? null) === (pkg.voiceRevision ?? null) &&
    storedApproval.artifacts?.length === assets.length &&
    assets.every((asset) => storedApproval.artifacts.some((ref) =>
      ref.id === asset.id && ref.revision === asset.revision && ref.contentHash === asset.contentHash)),
  );
  const approval = approvalValid ? clone(storedApproval) : null;
  const approvalReady = Boolean(pkg && allPassed && staleReasons.length === 0 && !approval);
  const ready = Boolean(approval && allPassed && staleReasons.length === 0);
  const archivedArtifacts = (pkg?.history ?? []).flatMap((entry) =>
    (entry.artifacts ?? []).map((artifact) => ({
      id: artifact.id,
      kind: artifact.kind,
      version: artifact.version,
      revision: artifact.revision,
      contentHash: artifact.contentHash,
      archivedAt: entry.updatedAt ?? entry.createdAt ?? null,
    })),
  );
  const anyReview = assets.some((asset) => asset.reviewStatus === "passed" || asset.reviewStatus === "rejected");
  const storedResults = board?.results ?? null;
  return {
    schemaVersion: CAMPAIGN_SCHEMA_VERSION,
    runId: data.id,
    strategyId: data.id,
    anchorRevision,
    results: storedResults ? clone(storedResults) : { target: null, receipt: null, observations: [], updatedAt: null },
    voice: voice ? clone(voice) : null,
    approval,
    approvalReady,
    approvalHistory: clone(board?.approvalHistory ?? []),
    assets,
    ready,
    allPassed,
    missingKinds,
    staleReasons,
    packageRevision: pkg?.revision ?? null,
    package: pkg ? {
      id: pkg.id,
      version: pkg.version,
      createdAt: pkg.createdAt,
      updatedAt: pkg.updatedAt,
      strategyRevision: pkg.strategyRevision,
      creativeRevision: pkg.creativeRevision,
      voiceRevision: pkg.voiceRevision ?? null,
      historyCount: pkg.history?.length ?? 0,
      tasks: clone(pkg.tasks ?? []),
    } : null,
    stages: boardStagesView(board, { voice, pkg, allPassed, approval, anyReview }),
    archive: {
      packages: pkg?.history?.length ?? 0,
      artifacts: archivedArtifacts,
      approvals: board?.approvalHistory?.length ?? 0,
    },
    limits: { ...CAMPAIGN_LIMITS },
    endpoints: {
      board: `/api/strategies/${data.id}/campaign-board`,
      voice: `/api/strategies/${data.id}/campaign-board/voice`,
      produce: `/api/strategies/${data.id}/campaign-board/produce`,
      edit: `/api/strategies/${data.id}/campaign-board/edit`,
      review: `/api/strategies/${data.id}/campaign-board/review`,
      approve: `/api/strategies/${data.id}/campaign-board/approve`,
      results: `/api/strategies/${data.id}/campaign-board/results`,
    },
  };
}

function applyBoardAssetReplacement(data, {
  previousAsset, nextAsset, eventExtra = {}, invalidatedCode = "artifact_edited",
}) {
  const board = boardState(data);
  const pkg = board.package;
  const at = currentTime();
  const artifacts = pkg.artifacts.map((asset) => asset.kind === previousAsset.kind ? nextAsset : asset);
  const packageRevision = boardPackageRevision({
    strategyRevision: pkg.strategyRevision,
    creativeRevision: pkg.creativeRevision,
    voiceRevision: pkg.voiceRevision ?? null,
    artifacts,
  });
  const updated = {
    ...pkg,
    revision: packageRevision,
    version: pkg.version + 1,
    updatedAt: at,
    artifacts,
    history: [...(pkg.history ?? []), snapshotBoardPackage(pkg)],
  };
  const nextReviews = {};
  const reviewHistory = [...(board.reviewHistory ?? [])];
  for (const asset of artifacts) {
    const stored = board.reviews?.[asset.id] ?? null;
    if (!stored) continue;
    if (asset.id === previousAsset.id) {
      reviewHistory.push(clone(stored));
    } else if (stored.contentHash === asset.contentHash && stored.revision === asset.revision) {
      nextReviews[asset.id] = stored;
    } else {
      reviewHistory.push(clone(stored));
    }
  }
  let invalidated = false;
  if (board.approval) {
    board.approvalHistory = [...(board.approvalHistory ?? []), clone(board.approval)];
    board.approval = null;
    invalidated = true;
  }
  board.package = updated;
  board.reviews = nextReviews;
  board.reviewHistory = reviewHistory;
  const allPassed = artifacts.length === CAMPAIGN_ASSET_KINDS.length && artifacts.every((asset) => {
    const stored = nextReviews[asset.id];
    return stored && stored.contentHash === asset.contentHash && stored.revision === asset.revision &&
      stored.decision === "pass";
  });
  board.stages ??= {};
  board.stages.editorial = {
    startedAt: board.stages.editorial?.startedAt ?? at,
    completedAt: allPassed ? at : null,
  };
  data.updatedAt = at;
  writeStrategy(data);
  appendStrategyEvent(data.id, {
    type: "artifact.revised",
    at,
    strategyId: data.id,
    revision: pkg.strategyRevision,
    packageRevision,
    artifactId: nextAsset.id,
    parentArtifactId: previousAsset.id,
    kind: nextAsset.kind,
    version: nextAsset.version,
    previousVersion: previousAsset.version,
    previousContentHash: previousAsset.contentHash,
    contentHash: nextAsset.contentHash,
    assetRevision: nextAsset.revision,
    ...eventExtra,
    message: `Campaign ${nextAsset.kind} artifact revised; its review and the final approval are invalidated.`,
  });
  if (invalidated) {
    appendStrategyEvent(data.id, {
      type: "execution.stale",
      at,
      strategyId: data.id,
      packageRevision,
      code: invalidatedCode,
      artifactId: nextAsset.id,
      kind: nextAsset.kind,
      message: "The campaign package changed; the final manifest approval is invalidated.",
    });
  }
  return updated;
  }

  if (recoverRuns) recoverInterruptedRuns();

  return {
    profile,
    campaignById(id) {
      const approvals = database.prepare("SELECT data FROM approval_events WHERE campaign_id = ? ORDER BY sequence")
        .all(id).map((row) => JSON.parse(row.data));
      return { ...campaignById(id), approvals };
    },
    close() {
      closed = true;
      for (const controller of activeRuns.values()) controller.abort();
      activeRuns.clear();
      database.close();
    },
    campaigns() {
      return database.prepare("SELECT data FROM campaigns ORDER BY created_at DESC, rowid DESC").all()
        .map((row) => {
          const { id, createdAt, profile: brand, goal, note, lineage } = JSON.parse(row.data);
          return { id, createdAt, product: brand.product, goal, note, lineage };
        });
    },
    listStrategies() {
      return database.prepare("SELECT data FROM strategies ORDER BY created_at DESC, rowid DESC").all()
        .map((row) => {
          const data = JSON.parse(row.data);
          return {
            id: data.id,
            createdAt: data.createdAt,
            updatedAt: data.updatedAt,
            status: data.status,
            usable: data.usable,
            tentative: data.tentative,
            objective: data.objective,
            product: data.profileSnapshot?.product ?? "",
            sourceCoverage: {
              total: data.sources?.total ?? 0,
              fetched: data.sources?.fetched ?? 0,
              skipped: data.sources?.skipped ?? 0,
              blocked: data.sources?.blocked ?? 0,
              coverageRatio: data.sources?.coverageRatio ?? null,
            },
            timestamps: data.timestamps,
            elapsed: computeElapsed(data.timestamps),
            campaignId: data.approval?.campaignId ?? null,
          };
        });
    },
    getStrategy,
    getOpportunity,
    recordOpportunityEvidence(id, input) {
      return transaction(() => {
        const opportunity = opportunityRow(id);
        if (!opportunity) throw noMatch("Opportunity");
        const at = currentTime();
        const updated = applyOpportunityAnnotation(opportunity, input, at);
        writeOpportunity(updated);
        const annotation = updated.founderAnnotations.at(-1);
        appendStrategyEvent(updated.strategyId, {
          type: "opportunity.updated",
          at,
          opportunityId: updated.id,
          status: updated.status,
          field: annotation.field,
          evidenceClass: "founder-annotation",
          message: `Founder recorded evidence for ${annotation.field === "general" ? "the opportunity" : annotation.field}.`,
        });
        return getOpportunity(id);
      });
    },
    qualifyOpportunity(id, input) {
      return transaction(() => {
        const opportunity = opportunityRow(id);
        if (!opportunity) throw noMatch("Opportunity");
        const at = currentTime();
        const updated = applyOpportunityQualification(opportunity, input, at);
        writeOpportunity(updated);
        appendStrategyEvent(updated.strategyId, {
          type: "opportunity.qualified",
          at,
          opportunityId: updated.id,
          status: updated.status,
          qualified: updated.qualification.qualified,
          confirmedBy: "owner",
          message: `Owner marked the opportunity ${updated.status}.`,
        });
        return getOpportunity(id);
      });
    },
    qualifyLead(id, input) {
      return transaction(() => {
        const opportunity = opportunityRow(id);
        if (!opportunity) throw noMatch("Opportunity");
        if (!opportunity.qualification?.qualified) {
          throw new InputError("Qualify this opportunity explicitly before qualifying a lead.", 409);
        }
        if (input.confirmed !== true) {
          throw new InputError("Confirm this lead qualification explicitly.", 422);
        }
        const requestId = text(input.requestId, "the consented request", 80);
        const note = text(input.note ?? "", "the lead note", 300, { required: false });
        if (!opportunity.campaignId) {
          throw new InputError("Approve the strategy to create a linked campaign before qualifying a lead.", 409);
        }
        const candidate = opportunityRequests(opportunity).find((request) => request.requestId === requestId);
        if (!candidate) {
          throw new InputError("Choose a consented request attributed to an exported revision of this campaign.", 404);
        }
        if (!candidate.publicationRecorded) {
          throw new InputError("Record the publication receipt for this exported revision before qualifying the lead.", 409);
        }
        const existing = database.prepare(
          "SELECT id FROM opportunity_leads WHERE opportunity_id = ? AND request_id = ?",
        ).get(opportunity.id, requestId);
        if (existing) return getOpportunity(id);
        const leadId = randomUUID();
        const at = currentTime();
        database.prepare(`
          INSERT INTO opportunity_leads VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          leadId,
          opportunity.id,
          requestId,
          candidate.exportRef,
          candidate.campaignId,
          candidate.variantId,
          candidate.revision,
          candidate.consentAt,
          "qualified",
          at,
          JSON.stringify({ confirmed: true, note }),
        );
        appendStrategyEvent(opportunity.strategyId, {
          type: "lead.qualified",
          at,
          opportunityId: opportunity.id,
          leadId,
          campaignId: candidate.campaignId,
          variantId: candidate.variantId,
          revision: candidate.revision,
          message: "Owner confirmed a qualified lead from a consented request.",
        });
        return getOpportunity(id);
      });
    },
    recordPayment(id, input) {
      return transaction(() => {
        const opportunity = opportunityRow(id);
        if (!opportunity) throw noMatch("Opportunity");
        if (!opportunity.qualification?.qualified) {
          throw new InputError("Qualify this opportunity explicitly before recording a payment.", 409);
        }
        const leadId = text(input.leadId, "the qualified lead", 80);
        const lead = database.prepare(`
          SELECT id, opportunity_id, export_ref, campaign_id, variant_id, revision, status
          FROM opportunity_leads WHERE id = ? AND opportunity_id = ?
        `).get(leadId, opportunity.id);
        if (!lead || lead.status !== "qualified") {
          throw new InputError("Qualify a lead before recording a payment.", 409);
        }
        const receipt = database.prepare("SELECT data FROM receipts WHERE ref = ?").get(lead.export_ref);
        if (!receipt) {
          throw new InputError("Record the publication receipt for this exported revision before recording a payment.", 409);
        }
        const amountMinor = input.amountMinor;
        if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
          throw new InputError("Enter a strictly positive actual amount in minor units.");
        }
        const currency = text(input.currency, "the currency", 3).toUpperCase();
        if (!/^[A-Z]{3}$/u.test(currency)) {
          throw new InputError("Enter a three-letter currency code.");
        }
        const paidAt = dateTime(input.paidAt);
        const receiptReference = validateReceiptReference(input.receiptReference);
        const at = currentTime();
        const paymentId = randomUUID();
        database.prepare(`
          INSERT INTO opportunity_payments VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          paymentId,
          lead.id,
          opportunity.id,
          amountMinor,
          currency,
          paidAt,
          receiptReference,
          "owner-recorded",
          at,
          JSON.stringify({}),
        );
        appendStrategyEvent(opportunity.strategyId, {
          type: "payment.recorded",
          at,
          opportunityId: opportunity.id,
          leadId: lead.id,
          paymentId,
          amountMinor,
          currency,
          paidAt,
          source: "owner-recorded",
          message: "Owner recorded a payment for a qualified lead (owner recorded, not payment-provider verified).",
        });
        return getOpportunity(id);
      });
    },
    reviewEvidence(id, input) {
      if (!dispatchEnabled) throw noMatch("Route");
      return transaction(() => {
        const data = strategyRow(id);
        assertEditable(data, input.revision);
        const sourceId = text(input.sourceId, "the retrieved source", 80);
        const decision = text(input.decision, "the review decision", 20);
        if (!["accept", "exclude"].includes(decision)) {
          throw new InputError("Choose accept or exclude for the review decision.", 422);
        }
        const reason = text(input.reason, "the review reason", 280);
        const item = findSourceBySourceId(data, sourceId);
        if (!item) throw new InputError("That retrieved source could not be found for this strategy.", 404);
        if (item.status !== "fetched") {
          throw new InputError("Only a retrieved source can be reviewed.", 422);
        }
        data.review ??= { decisions: [], corrections: [] };
        const previous = [...data.review.decisions].reverse().find((entry) => entry.sourceId === sourceId) ?? null;
        if (previous?.decision === decision && previous?.reason === reason) return getStrategy(id);
        const wasActive = previous?.decision !== "exclude";
        const activeAfter = decision !== "exclude";
        const supportChanged = wasActive !== activeAfter;
        const at = currentTime();
        const record = {
          id: newReviewRecordId(),
          sourceId,
          url: item.url,
          host: item.host,
          decision,
          reason,
          at,
          reviewer: "owner",
        };
        data.review.decisions.push(record);
        const active = recalculateStrategySupport(data);
        const opportunity = opportunityByStrategy(id);
        let invalidatedFactors = [];
        let updatedOpportunity = null;
        if (opportunity) {
          if (decision === "exclude") {
            invalidatedFactors = invalidateRatingsForSources(
              opportunity,
              [sourceId],
              at,
              "Support changed: a cited source was excluded.",
            );
          }
          updatedOpportunity = recalculateOpportunity({
            opportunity,
            strategy: data,
            activeSources: active,
            excludedUrls: excludedSourceUrls(data),
            now: at,
          });
        }
        writeStrategy(data);
        appendStrategyEvent(id, {
          type: "evidence.reviewed",
          at,
          stage: "source-support",
          strategyId: id,
          sourceId,
          url: item.url,
          decision,
          reason,
          revision: data.revision,
          supportChanged,
          invalidatedFactors,
          evidenceClass: "owner-review",
          message: `Owner ${decision === "exclude" ? "excluded" : "accepted"} retrieved source ${item.host}: ${reason}`,
        });
        if (updatedOpportunity) {
          writeOpportunity(updatedOpportunity);
          appendStrategyEvent(id, {
            type: "opportunity.updated",
            at,
            opportunityId: updatedOpportunity.id,
            status: updatedOpportunity.status,
            sourceId,
            message: "Opportunity recalculated after owner evidence review.",
          });
        }
        return getStrategy(id);
      });
    },
    recordEvidenceCorrection(id, input) {
      if (!dispatchEnabled) throw noMatch("Route");
      return transaction(() => {
        const data = strategyRow(id);
        assertEditable(data, input.revision);
        const sourceId = text(input.sourceId, "the retrieved source", 80);
        const statement = text(input.statement, "the founder correction", 400);
        const item = findSourceBySourceId(data, sourceId);
        if (!item) throw new InputError("That retrieved source could not be found for this strategy.", 404);
        if (item.status !== "fetched") {
          throw new InputError("A correction can be attached only to a retrieved source.", 422);
        }
        data.review ??= { decisions: [], corrections: [] };
        const at = currentTime();
        const correction = {
          id: newReviewRecordId(),
          sourceId,
          url: item.url,
          host: item.host,
          statement,
          at,
          evidenceClass: "founder-correction",
          provenance: "founder-provided",
          rawSourceUnchanged: true,
        };
        data.review.corrections.push(correction);
        recalculateStrategySupport(data);
        writeStrategy(data);
        appendStrategyEvent(id, {
          type: "evidence.corrected",
          at,
          stage: "source-support",
          strategyId: id,
          sourceId,
          url: item.url,
          correctionId: correction.id,
          revision: data.revision,
          evidenceClass: "founder-correction",
          message: "Founder-provided correction recorded separately; the raw retrieved observation is unchanged.",
        });
        return getStrategy(id);
      });
    },
    rateFactor(id, input) {
      if (!dispatchEnabled) throw noMatch("Route");
      return transaction(() => {
        const opportunity = opportunityRow(id);
        if (!opportunity) throw noMatch("Opportunity");
        const data = strategyRow(opportunity.strategyId);
        assertEditable(data, input.revision);
        const at = currentTime();
        const { opportunity: updated, factor } = applyFactorRating(opportunity, data, input, at);
        writeOpportunity(updated);
        const view = buildDecisionAidView(updated, data);
        const factorView = view.factors.find((entry) => entry.id === factor.factor);
        appendStrategyEvent(data.id, {
          type: "assessment.updated",
          at,
          opportunityId: updated.id,
          strategyId: data.id,
          revision: data.revision,
          factor: factor.factor,
          factorStatus: factorView?.status ?? "unknown",
          score: factorView?.score ?? null,
          provenance: factorView?.provenance ?? null,
          supportKind: factorView?.support?.kind ?? null,
          supportSourceIds: factorView?.support?.sourceIds ?? [],
          observedDate: factorView?.observedDate?.date ?? null,
          compositeStatus: view.composite ? "complete" : "incomplete",
          missingFactors: view.missingFactors,
          message: `Owner decision-aid rating saved for ${factor.factor} (${factorView?.status ?? "unknown"}).`,
        });
        return getOpportunity(id);
      });
    },
    recordWhyNow(id, input) {
      if (!dispatchEnabled) throw noMatch("Route");
      return transaction(() => {
        const opportunity = opportunityRow(id);
        if (!opportunity) throw noMatch("Opportunity");
        const data = strategyRow(opportunity.strategyId);
        assertEditable(data, input.revision);
        const at = currentTime();
        const updated = applyWhyNow(opportunity, data, input, at);
        writeOpportunity(updated);
        const view = buildDecisionAidView(updated, data);
        appendStrategyEvent(data.id, {
          type: "assessment.why-now",
          at,
          opportunityId: updated.id,
          strategyId: data.id,
          revision: data.revision,
          kind: view.whyNow.kind,
          verifiedDate: view.whyNow.verifiedDate,
          deadlineKind: view.whyNow.deadline?.kind ?? null,
          message: `Why-now recorded as ${view.whyNow.kind}.`,
        });
        return getOpportunity(id);
      });
    },
    startStrategy(input) {
      if (closed) throw new InputError("The workspace is closed.", 503);
      const brand = profile();
      if (!brand) throw new InputError("Save a confirmed profile first.", 409);
      if (dispatchEnabled) {
        const active = activeRuns.size > 0 || Boolean(database.prepare(
          "SELECT 1 FROM strategies WHERE json_extract(data, '$.status') = 'running' LIMIT 1",
        ).get());
        if (active) {
          throw new InputError("One active Dispatch research run is allowed at a time. Wait for it to finish or cancel it explicitly.", 409);
        }
      }
      const objective = findObjective(input.objective);
      if (!objective) {
        throw new InputError("Choose a commercial objective: paying customers, validate demand, launch product or founder authority.", 422);
      }
      const note = text(input.note, "the founder note", 3500);
      const offer = text(input.offer ?? "", "the offer", 240, { required: false });
      const cta = text(input.cta, "the call to action", 48);
      let accepted;
      let productUrlMeta = null;
      if (dispatchEnabled && input.productUrl !== undefined && input.productUrl !== null && String(input.productUrl).trim() !== "") {
        if (typeof input.productUrl !== "string") {
          throw new InputError("Enter the product URL as text.", 422);
        }
        if (input.productUrlConsent !== true) {
          throw new InputError("Confirm that this is a public product URL and consent to bounded server-side retrieval.", 422);
        }
        const validation = validateSourceUrl(input.productUrl.trim(), allowedSourceHosts);
        if (!validation.ok && validation.code === "invalid") {
          throw new InputError(`Product URL rejected: ${validation.reason}`, 422);
        }
        const productSource = validation.ok
          ? { url: validation.url, host: validation.host, allowed: true, requestedAs: "product-url" }
          : { url: validation.url, host: validation.host, allowed: false, skipReason: validation.reason, requestedAs: "product-url" };
        productUrlMeta = {
          url: productSource.url,
          host: productSource.host,
          allowed: productSource.allowed,
          consent: true,
          scope: "Server-side allowlisted public HTTPS retrieval with IPv4 validation, no redirects and bounded size.",
        };
        const explicit = normalizeSourceList(input);
        accepted = [];
        const seen = new Set();
        for (const entry of [productSource, ...explicit]) {
          if (seen.has(entry.url)) continue;
          seen.add(entry.url);
          accepted.push(entry);
        }
      } else {
        accepted = normalizeSourceList(input);
      }
      const now = currentTime();
      const profileSnapshot = JSON.parse(JSON.stringify(brand));
      const founderInputs = { note, offer, cta, sources: accepted.map((source) => source.url) };
      const assumptions = buildAssumptions({ brand: profileSnapshot, founderInputs, objective });
      const data = {
        id: randomUUID(),
        createdAt: now,
        updatedAt: now,
        status: "running",
        usable: false,
        tentative: false,
        objective: { key: objective.key, label: objective.label },
        founderInputs,
        profileSnapshot,
        sourceSnapshot: profileSnapshot.source,
        sources: {
          requested: accepted.map((source) => source.url),
          total: accepted.length,
          fetched: 0,
          skipped: 0,
          blocked: 0,
          coverageRatio: accepted.length ? 0 : null,
          tentative: false,
          items: [],
        },
        stages: initialStages(),
        artifacts: {},
        assumptions,
        selection: null,
        revision: null,
        timestamps: {
          startedAt: now,
          usableAt: null,
          strategyApprovedAt: null,
          firstDraftApprovedAt: null,
        },
        approval: null,
        interruptedAt: null,
      };
      if (productUrlMeta) data.productUrl = productUrlMeta;
      if (dispatchEnabled) {
        data.dispatch = { enabled: true, schemaVersion: DISPATCH_SCHEMA_VERSION };
        data.review = { decisions: [], corrections: [] };
      }
      transaction(() => {
        database.prepare("INSERT INTO strategies VALUES (?, ?, ?, ?)")
          .run(data.id, data.createdAt, data.updatedAt, JSON.stringify(data));
        const createdEvent = {
          type: "strategy.created",
          at: now,
          message: `Strategy run started for ${objective.label}.`,
        };
        if (dispatchEnabled) {
          createdEvent.strategyId = data.id;
          createdEvent.objective = { key: objective.key, label: objective.label };
        }
        appendStrategyEvent(data.id, createdEvent);
      });
      const controller = new AbortController();
      activeRuns.set(data.id, controller);
      void runStrategy(data.id, accepted, controller);
      return getStrategy(data.id);
    },
    selectConcept(id, input) {
      return transaction(() => {
        const data = strategyRow(id);
        assertEditable(data, input.revision);
        const conceptId = text(input.conceptId, "a campaign concept", 80);
        const concept = data.artifacts?.concepts?.find((entry) => entry.id === conceptId);
        if (!concept) throw new InputError("Choose one of the generated campaign concepts.", 422);
        const at = currentTime();
        data.selection = { conceptId, selectionSource: "founder", selectedAt: at };
        data.revision = strategyRevision(data);
        data.artifacts.approvalQueue = buildApprovalQueue({
          concepts: data.artifacts.concepts,
          selection: data.selection,
          revision: data.revision,
        });
        data.updatedAt = at;
        writeStrategy(data);
        appendStrategyEvent(id, {
          type: "concept.selected",
          at,
          message: `Concept selected: ${concept.title}.`,
          conceptId,
        });
        return getStrategy(id);
      });
    },
    reviseAssumption(id, input) {
      return transaction(() => {
        const data = strategyRow(id);
        assertEditable(data, input.revision);
        const assumptionId = text(input.assumptionId, "an assumption", 80);
        const statement = text(input.statement, "the revised assumption", 300);
        const assumption = data.assumptions?.find((entry) => entry.id === assumptionId);
        if (!assumption) throw new InputError("That assumption could not be found.", 404);
        const at = currentTime();
        assumption.statement = statement;
        assumption.revised = statement !== assumption.original;
        assumption.revisedAt = at;
        const regenerated = regenerateArtifacts(data);
        data.artifacts = regenerated.artifacts;
        data.selection = regenerated.selection;
        data.revision = strategyRevision(data);
        data.artifacts.approvalQueue = buildApprovalQueue({
          concepts: data.artifacts.concepts,
          selection: data.selection,
          revision: data.revision,
        });
        data.updatedAt = at;
        writeStrategy(data);
        appendStrategyEvent(id, {
          type: "assumption.revised",
          at,
          message: `Assumption revised: ${assumption.label}.`,
          assumptionId,
        });
        return getStrategy(id);
      });
    },
    approveStrategy(id, input) {
      return transaction(() => {
        const data = strategyRow(id);
        if (data.status === "running") throw new InputError("Wait for the strategy run to finish.", 409);
        if (data.status === "interrupted") {
          throw new InputError("This run was interrupted. Start a new strategy to continue.", 409);
        }
        if (!data.usable) throw new InputError("This strategy is not usable yet.", 409);
        if (typeof input.revision !== "string" || input.revision !== data.revision) {
          throw new InputError("The strategy changed. Reload it before approving this revision.", 409);
        }
        if (data.approval) return getStrategy(id);
        const at = currentTime();
        const campaignInput = campaignInputFromStrategy(data);
        const campaign = insertCampaign({
          brand: data.profileSnapshot,
          note: campaignInput.note,
          goal: campaignInput.goal,
          cta: campaignInput.cta,
          additionalChannels: [],
          strategyId: data.id,
          conceptId: campaignInput.concept.id,
          strategyRevision: data.revision,
          tentative: data.tentative,
        });
        data.approval = {
          approvedAt: at,
          revision: data.revision,
          campaignId: campaign.id,
          reviewUrl: `/?campaign=${campaign.id}#review`,
          firstDraftApprovedAt: null,
        };
        data.timestamps.strategyApprovedAt = at;
        data.artifacts.approvalQueue = buildApprovalQueue({
          concepts: data.artifacts.concepts,
          selection: data.selection,
          revision: data.revision,
          approval: data.approval,
          campaign,
        });
        data.updatedAt = at;
        writeStrategy(data);
        appendStrategyEvent(id, {
          type: "strategy.approved",
          at,
          message: `Strategy approved; linked campaign ${campaign.id} created with ${campaign.variants.length} pending channel drafts.`,
          campaignId: campaign.id,
        });
        const opportunity = opportunityByStrategy(id);
        if (opportunity) {
          opportunity.campaignId = campaign.id;
          opportunity.conceptId = campaignInput.concept.id;
          opportunity.strategyRevision = data.revision;
          opportunity.updatedAt = at;
          writeOpportunity(opportunity);
          appendStrategyEvent(id, {
            type: "opportunity.updated",
            at,
            opportunityId: opportunity.id,
            status: opportunity.status,
            campaignId: campaign.id,
            message: "Linked campaign created from approved strategy revision.",
          });
        }
        return getStrategy(id);
      });
    },
    getStrategyEvents(id, { cursor, limit, mode } = {}) {
      if (!dispatchEnabled) throw noMatch("Route");
      const strategy = strategyRow(id);
      const rows = database.prepare("SELECT sequence, at, data FROM strategy_events WHERE strategy_id = ? ORDER BY sequence").all(id);
      const latestSeq = rows.length;
      const cursorSeq = decodeCursor(cursor, id, latestSeq);
      const replay = parseReplayMode(mode);
      const pageLimit = parseEventLimit(limit);
      const stageTitles = Object.fromEntries((strategy.stages ?? []).map((stage) => [stage.key, stage.title]));
      const normalized = rows.map((row, index) => normalizePersistedEvent(
        { sequence: row.sequence, at: row.at, data: JSON.parse(row.data) },
        { runId: id, seq: index + 1, stageTitles, replay },
      ));
      const events = normalized.filter((event) => event.seq > cursorSeq).slice(0, pageLimit);
      const lastSeq = events.length ? events[events.length - 1].seq : cursorSeq;
      const nextCursor = events.length
        ? encodeCursor(id, lastSeq)
        : cursorSeq > 0
          ? encodeCursor(id, cursorSeq)
          : null;
      return {
        schemaVersion: DISPATCH_SCHEMA_VERSION,
        runId: id,
        mode: replay ? "replay" : "live",
        replay,
        readOnly: replay,
        label: replay ? "Replay of recorded live events (read-only)" : "Live recorded events",
        source: "persisted-strategy-events",
        cursor: cursorSeq > 0 ? encodeCursor(id, cursorSeq) : null,
        nextCursor,
        hasMore: lastSeq < latestSeq,
        total: latestSeq,
        latestSeq,
        events,
      };
    },
    cancelStrategy(id) {
      if (!dispatchEnabled) throw noMatch("Route");
      return transaction(() => {
        const data = strategyRow(id);
        if (data.status !== "running") {
          throw new InputError("Only an active research run can be cancelled.", 409);
        }
        const controller = activeRuns.get(id);
        if (controller) controller.abort();
        activeRuns.delete(id);
        const at = currentTime();
        const active = data.stages.find((stage) => stage.state === "running")
          ?? data.stages.find((stage) => stage.state === "pending");
        if (active) {
          active.state = "cancelled";
          active.completedAt = at;
          active.message = "Cancelled by owner before this stage completed.";
        }
        data.status = "cancelled";
        data.cancelledAt = at;
        data.tentative = true;
        data.usable = false;
        data.updatedAt = at;
        writeStrategy(data);
        appendStrategyEvent(id, {
          type: "strategy.cancelled",
          at,
          stage: active?.key ?? null,
          strategyId: id,
          status: "cancelled",
          sources: {
            total: data.sources.total,
            fetched: data.sources.fetched,
            skipped: data.sources.skipped,
            blocked: data.sources.blocked,
          },
          message: "Run cancelled by owner. Stored events and partial results are retained; no automatic retry.",
        });
        return getStrategy(id);
      });
    },
    getExecution(id) {
      assertExecutionEnabled();
      return executionProjection(strategyRow(id));
    },
    challengeExecutionStrategy(id, input) {
      assertExecutionEnabled();
      const data = strategyRow(id);
      if (data.status === "running") throw new InputError("Wait for the strategy run to finish.", 409);
      if (!data.usable) throw new InputError("This strategy is not usable yet.", 409);
      const expectedRevision = data.approval ? executionAnchorRevision(data) : data.revision;
      if (typeof input.revision !== "string" || input.revision !== expectedRevision) {
        throw new InputError("The strategy changed. Reload the current revision before challenging it.", 409);
      }
      const challenge = buildChallengeView(data);
      appendStrategyEvent(id, {
        type: "strategy.challenged",
        at: currentTime(),
        strategyId: id,
        revision: expectedRevision,
        independent: true,
        deterministic: true,
        sourceCoverage: challenge.sourceCoverage.observed,
        offerEvidenceStatus: challenge.offerEvidence.status,
        missingBuyerEvidence: challenge.missingBuyerEvidence,
        conceptIds: challenge.concepts.map((concept) => concept.conceptId),
        message: "Independent criteria challenge recorded without rewriting strategy approval or history.",
      });
      return challenge;
    },
    generateExecutionCreativeOptions(id, input) {
      assertExecutionEnabled();
      const data = strategyRow(id);
      const { anchorRevision } = executionApprovedAnchor(data, input.revision);
      const concept = selectedConcept(data);
      if (!concept) throw new InputError("Select a campaign concept before generating creative directions.", 409);
      const palette = validatePaletteInput(input);
      const generation = buildCreativeGeneration({
        strategy: data,
        concept,
        preset: palette.preset,
        customPalette: palette.palette,
      });
      const at = currentTime();
      transaction(() => {
        data.execution ??= { schemaVersion: EXECUTION_SCHEMA_VERSION };
        data.execution.creative ??= { generations: [], selected: null, history: [] };
        data.execution.creative.generations.push(clone(generation));
        data.updatedAt = at;
        writeStrategy(data);
        appendStrategyEvent(id, {
          type: "creative.options_ready",
          at,
          strategyId: id,
          revision: anchorRevision,
          generationId: generation.id,
          creativeRevision: generation.revision,
          parentGenerationId: null,
          optionIds: generation.options.map((option) => option.id),
          count: generation.options.length,
          contrastMethod: generation.options[0].contrast.method,
          message: "Three distinct validated creative directions are ready as template previews.",
        });
      });
      return clone(generation);
    },
    rerollExecutionCreativeOptions(id, input) {
      assertExecutionEnabled();
      const data = strategyRow(id);
      const { anchorRevision } = executionApprovedAnchor(data, input.revision);
      const concept = selectedConcept(data);
      if (!concept) throw new InputError("Select a campaign concept before rerolling creative directions.", 409);
      const feedback = text(input.feedback, "creative feedback", 500);
      const palette = validatePaletteInput(input);
      const parent = data.execution?.creative?.generations?.at(-1) ?? null;
      if (!parent) throw new InputError("Generate creative directions before rerolling them.", 409);
      const generation = buildCreativeGeneration({
        strategy: data,
        concept,
        preset: palette.preset,
        customPalette: palette.palette,
        parentGenerationId: parent.id,
        feedback,
      });
      const at = currentTime();
      transaction(() => {
        data.execution ??= { schemaVersion: EXECUTION_SCHEMA_VERSION };
        data.execution.creative ??= { generations: [], selected: null, history: [] };
        data.execution.creative.generations.push(clone(generation));
        data.updatedAt = at;
        writeStrategy(data);
        appendStrategyEvent(id, {
          type: "creative.options_ready",
          at,
          strategyId: id,
          revision: anchorRevision,
          generationId: generation.id,
          creativeRevision: generation.revision,
          parentGenerationId: parent.id,
          feedbackHash: digest(feedback),
          optionIds: generation.options.map((option) => option.id),
          count: generation.options.length,
          message: "Three new creative directions replaced the active template choices; prior generations remain immutable.",
        });
      });
      return clone(generation);
    },
    selectExecutionCreative(id, input) {
      assertExecutionEnabled();
      const data = strategyRow(id);
      const { anchorRevision } = executionApprovedAnchor(data, input.revision);
      const generationId = text(input.generationId, "a creative generation", 80);
      const generations = data.execution?.creative?.generations ?? [];
      const generation = generations.find((entry) => entry.id === generationId) ?? null;
      if (!generation) throw new InputError("That creative generation could not be found.", 404);
      const latest = generations.at(-1) ?? null;
      if (!latest || generationId !== latest.id) {
        throw new InputError("That creative generation is stale. Use the latest generated options.", 409);
      }
      const optionId = text(input.optionId, "a creative direction", 100);
      const option = latest.options.find((entry) => entry.id === optionId);
      if (!option) throw new InputError("That creative direction could not be found.", 404);
      if (typeof input.creativeRevision !== "string" || input.creativeRevision !== latest.revision) {
        throw new InputError("The creative generation changed. Reload it before selecting.", 409);
      }
      const previous = data.execution?.creative?.selected ?? null;
      if (previous?.generationId === generationId && previous?.optionId === optionId &&
        previous?.creativeRevision === latest.revision) {
        return {
          selected: clone(previous),
          creative: clone(data.execution.creative),
          package: executionPackageView(data, executionCampaignId(data) ? campaignById(executionCampaignId(data)) : null),
        };
      }
      const at = currentTime();
      const selected = {
        generationId,
        optionId,
        creativeRevision: latest.revision,
        selectedAt: at,
        palette: clone(option.palette),
        typography: clone(option.typography),
        layout: option.layout,
        preview: clone(option.preview),
        sourceRefs: [...(option.sourceRefs ?? [])],
      };
      transaction(() => {
        data.execution ??= { schemaVersion: EXECUTION_SCHEMA_VERSION };
        data.execution.creative ??= { generations: [], selected: null, history: [] };
        if (previous) data.execution.creative.history.push(clone(previous));
        data.execution.creative.selected = selected;
        let packageStale = false;
        const currentPackage = data.execution.package ?? null;
        const packageOptionId = (currentPackage?.artifacts ?? [])
          .find((artifact) => artifact.lineage?.creativeOptionId)?.lineage.creativeOptionId ?? null;
        if (currentPackage && (
          currentPackage.creativeRevision !== selected.creativeRevision ||
          (packageOptionId && packageOptionId !== selected.optionId)
        )) {
          packageStale = Boolean(invalidateExecutionPackage(data, at, {
            code: "creative_changed",
            message: "The selected creative changed; dependent package review is stale.",
          }));
        }
        data.updatedAt = at;
        writeStrategy(data);
        appendStrategyEvent(id, {
          type: "creative.selected",
          at,
          strategyId: id,
          revision: anchorRevision,
          generationId,
          optionId,
          creativeRevision: latest.revision,
          selectedAt: at,
          packageStale,
          message: "Creative direction selected and bound to the approved strategy revision.",
        });
        if (packageStale) {
          appendStrategyEvent(id, {
            type: "execution.stale",
            at,
            strategyId: id,
            packageRevision: data.execution.package.revision,
            code: "creative_changed",
            message: "Dependent package review returned to review because the selected creative changed.",
          });
        }
      });
      return {
        selected: clone(selected),
        creative: clone(data.execution.creative),
        package: executionPackageView(data, executionCampaignId(data) ? campaignById(executionCampaignId(data)) : null),
      };
    },
    produceExecutionPackage(id, input) {
      assertExecutionEnabled();
      const data = strategyRow(id);
      const { anchorRevision, campaignId } = executionApprovedAnchor(data, input.revision);
      const campaign = campaignById(campaignId);
      const concept = selectedConcept(data);
      if (!concept) throw new InputError("Select a campaign concept before producing execution artifacts.", 409);
      const selectedCreative = selectedCreativeOption(data);
      if (!selectedCreative) throw new InputError("Select a creative direction before producing artifacts.", 409);
      if (typeof input.creativeRevision !== "string" || input.creativeRevision !== selectedCreative.selected.creativeRevision) {
        throw new InputError("The creative selection changed. Reload it before producing artifacts.", 409);
      }
      const previousPackage = data.execution?.package ?? null;
      const packageId = randomUUID();
      let activeTask = null;
      try {
        transaction(() => {
          const at = currentTime();
          const artifacts = [];
          const tasks = [];
          const specs = [
            {
              kind: "article",
              role: "long_form_writer",
              inputRefs: [`strategy:${id}:${anchorRevision}`, `concept:${concept.id}`, `creative:${selectedCreative.selected.optionId}`],
              build: () => {
                const content = validateArticleContent(buildArticle({ strategy: data, concept }));
                return executionArtifact({
                  data, campaign, concept, kind: "article", content,
                  mediaType: "application/markdown; charset=utf-8",
                  rightsStatus: "Owner-owned original founder article; source claims require owner review.",
                });
              },
            },
            {
              kind: "social-x",
              role: "ops_lead",
              inputRefs: [`campaign:${campaign.id}`, `variant:x:A`, `creative:${selectedCreative.selected.optionId}`],
              build: () => {
                const variant = preferredSocialVariant(campaign, "x");
                if (!variant) throw new InputError("The linked campaign has no X draft.", 409);
                return executionArtifact({
                  data, campaign, concept, kind: "social-x",
                  mediaType: "application/json; charset=utf-8",
                  rightsStatus: "Existing linked campaign draft; owner approval and export remain the authority.",
                  extra: { variantId: variant.id, campaignId: campaign.id, channel: "x", revision: variant.revision, status: variant.status },
                  content: {
                    variantId: variant.id,
                    campaignId: campaign.id,
                    channel: "x",
                    label: variant.label,
                    hook: variant.hook,
                    body: variant.body,
                    cta: variant.cta,
                    revision: variant.revision,
                    status: variant.status,
                    destination: variant.destination,
                    format: variant.format,
                    mediaRef: variant.mediaRef,
                    schedule: variant.schedule,
                  },
                });
              },
            },
            {
              kind: "social-linkedin",
              role: "ops_lead",
              inputRefs: [`campaign:${campaign.id}`, `variant:linkedin:A`, `creative:${selectedCreative.selected.optionId}`],
              build: () => {
                const variant = preferredSocialVariant(campaign, "linkedin");
                if (!variant) throw new InputError("The linked campaign has no LinkedIn draft.", 409);
                return executionArtifact({
                  data, campaign, concept, kind: "social-linkedin",
                  mediaType: "application/json; charset=utf-8",
                  rightsStatus: "Existing linked campaign draft; owner approval and export remain the authority.",
                  extra: { variantId: variant.id, campaignId: campaign.id, channel: "linkedin", revision: variant.revision, status: variant.status },
                  content: {
                    variantId: variant.id,
                    campaignId: campaign.id,
                    channel: "linkedin",
                    label: variant.label,
                    hook: variant.hook,
                    body: variant.body,
                    cta: variant.cta,
                    revision: variant.revision,
                    status: variant.status,
                    destination: variant.destination,
                    format: variant.format,
                    mediaRef: variant.mediaRef,
                    schedule: variant.schedule,
                  },
                });
              },
            },
            {
              kind: "graphic",
              role: "visual_designer",
              inputRefs: [`creative:${selectedCreative.selected.optionId}`, `concept:${concept.id}`],
              build: () => executionArtifact({
                data, campaign, concept, kind: "graphic",
                mediaType: "image/svg+xml; charset=utf-8",
                rightsStatus: "Owner-owned original template; no external media, fonts, scripts or resources.",
                content: buildSvg({ strategy: data, concept, creativeOption: selectedCreative.option }),
              }),
            },
            {
              kind: "landing",
              role: "web_producer",
              inputRefs: [`strategy:${id}:${anchorRevision}`, `concept:${concept.id}`, "existing-beta-intake"],
              build: () => executionArtifact({
                data, campaign, concept, kind: "landing",
                mediaType: "application/json; charset=utf-8",
                rightsStatus: "Owner-owned structured landing content; the existing consented beta intake remains the action boundary.",
                content: buildLanding({ strategy: data, concept }),
              }),
            },
          ];
          for (const spec of specs) {
            const taskId = randomUUID();
            const startedAt = currentTime();
            const inputRefs = [...spec.inputRefs];
            activeTask = { taskId, role: spec.role, startedAt, inputRefs };
            const basePayload = {
              taskId,
              role: spec.role,
              startedAt,
              modelId: null,
              modelFamily: null,
              harness: "node-native",
              provider: "local-deterministic",
              usage: null,
              spend: null,
              inputRefs,
              kind: spec.kind,
            };
            appendStrategyEvent(id, {
              type: "task.started",
              at: startedAt,
              strategyId: id,
              ...basePayload,
              message: `Local deterministic ${spec.kind} task started.`,
            });
            const artifact = spec.build();
            const completedAt = currentTime();
            const receipt = executionTaskReceipt({
              taskId,
              role: spec.role,
              startedAt,
              completedAt,
              inputRefs,
              outputRefs: [`artifact:${artifact.id}`],
            });
            tasks.push(receipt);
            artifacts.push(artifact);
            appendStrategyEvent(id, {
              type: "task.completed",
              at: completedAt,
              strategyId: id,
              ...basePayload,
              completedAt,
              status: "completed",
              outputRefs: [`artifact:${artifact.id}`],
              message: `Local deterministic ${spec.kind} task completed.`,
            });
            appendStrategyEvent(id, {
              type: "artifact.ready",
              at: completedAt,
              strategyId: id,
              revision: anchorRevision,
              creativeRevision: selectedCreative.selected.creativeRevision,
              artifactId: artifact.id,
              kind: artifact.kind,
              version: artifact.version,
              contentHash: artifact.contentHash,
              mediaType: artifact.mediaType,
              rightsStatus: artifact.rightsStatus,
              sourceRefs: artifact.sourceRefs,
              lineage: artifact.lineage,
              message: `Execution artifact ${artifact.kind} v${artifact.version} stored with exact content and lineage.`,
            });
          }
          const invalidationCounter = 0;
          const pkg = {
            id: packageId,
            revision: executionPackageRevision({
              strategyRevision: anchorRevision,
              creativeRevision: selectedCreative.selected.creativeRevision,
              artifacts,
              invalidationCounter,
            }),
            version: previousPackage ? previousPackage.version + 1 : 1,
            createdAt: at,
            updatedAt: at,
            strategyRevision: anchorRevision,
            creativeRevision: selectedCreative.selected.creativeRevision,
            sourceRefs: [...new Set(artifacts.flatMap((artifact) => artifact.sourceRefs))],
            artifacts,
            tasks,
            review: null,
            ready: false,
            stale: false,
            state: "review_required",
            staleReasons: [],
            invalidationCounter,
            history: previousPackage
              ? [...(previousPackage.history ?? []), snapshotExecutionPackage(previousPackage)]
              : [],
          };
          data.execution ??= { schemaVersion: EXECUTION_SCHEMA_VERSION };
          data.execution.creative ??= { generations: [], selected: null, history: [] };
          data.execution.package = pkg;
          data.updatedAt = at;
          writeStrategy(data);
        });
      } catch (error) {
        if (activeTask) {
          appendStrategyEvent(id, {
            type: "task.started",
            at: activeTask.startedAt,
            strategyId: id,
            taskId: activeTask.taskId,
            role: activeTask.role,
            startedAt: activeTask.startedAt,
            modelId: null,
            modelFamily: null,
            harness: "node-native",
            provider: "local-deterministic",
            usage: null,
            spend: null,
            inputRefs: activeTask.inputRefs,
            message: `Local deterministic task ${activeTask.taskId} started before failing.`,
          });
          appendStrategyEvent(id, {
            type: "task.failed",
            at: currentTime(),
            strategyId: id,
            taskId: activeTask.taskId,
            role: activeTask.role,
            startedAt: activeTask.startedAt,
            modelId: null,
            modelFamily: null,
            harness: "node-native",
            provider: "local-deterministic",
            inputRefs: activeTask.inputRefs,
            outputRefs: [],
            errorSanitized: "The local deterministic production task failed.",
            message: `Execution task ${activeTask.role} failed.`,
          });
        }
        if (error instanceof InputError) throw error;
        throw new InputError("The execution package could not be produced.", 500);
      }
      return executionProjection(strategyRow(id));
    },
    editExecutionArticle(id, input) {
      assertExecutionEnabled();
      const data = strategyRow(id);
      const { anchorRevision } = executionApprovedAnchor(data, input.revision);
      const pkg = data.execution?.package;
      if (!pkg) throw new InputError("Produce the package before editing its article.", 409);
      if (typeof input.packageRevision !== "string" || input.packageRevision !== pkg.revision) {
        throw new InputError("The package changed. Reload it before editing the article.", 409);
      }
      const selectedCreative = selectedCreativeOption(data);
      if (!selectedCreative) throw new InputError("Select a creative direction before editing the article.", 409);
      const current = pkg.artifacts.find((artifact) => artifact.kind === "article");
      if (!current) throw new InputError("The current package has no article artifact.", 409);
      const content = validateArticleContent(input.content);
      if (content === current.content) return executionProjection(data);
      const campaign = campaignById(executionCampaignId(data));
      const concept = selectedConcept(data);
      const at = currentTime();
      transaction(() => {
        const next = executionArtifact({
          data, campaign, concept, kind: "article", content,
          mediaType: current.mediaType,
          rightsStatus: current.rightsStatus,
          version: current.version + 1,
        });
        const artifacts = pkg.artifacts.map((artifact) => artifact.kind === "article" ? next : artifact);
        const invalidationCounter = (pkg.invalidationCounter ?? 0) + 1;
        const updated = {
          ...pkg,
          history: [...(pkg.history ?? []), snapshotExecutionPackage(pkg)],
          invalidationCounter,
          artifacts,
          review: null,
          ready: false,
          stale: false,
          state: "review_required",
          staleReasons: [],
          updatedAt: at,
          version: pkg.version + 1,
        };
        updated.revision = executionPackageRevision({
          strategyRevision: anchorRevision,
          creativeRevision: pkg.creativeRevision,
          artifacts,
          invalidationCounter,
        });
        data.execution.package = updated;
        data.updatedAt = at;
        writeStrategy(data);
        appendStrategyEvent(id, {
          type: "artifact.revised",
          at,
          strategyId: id,
          revision: anchorRevision,
          packageRevision: updated.revision,
          artifactId: next.id,
          parentArtifactId: current.id,
          kind: "article",
          version: next.version,
          previousVersion: current.version,
          previousContentHash: current.contentHash,
          contentHash: next.contentHash,
          message: "Article artifact revised; package review is required again.",
        });
      });
      return executionProjection(strategyRow(id));
    },
    reviewExecutionPackage(id, input) {
      assertExecutionEnabled();
      const data = strategyRow(id);
      const { anchorRevision } = executionApprovedAnchor(data, input.revision);
      const pkg = data.execution?.package;
      if (!pkg) throw new InputError("Produce the package before reviewing it.", 409);
      if (typeof input.packageRevision !== "string" || input.packageRevision !== pkg.revision) {
        throw new InputError("The package changed. Reload it before reviewing it.", 409);
      }
      if (input.decision !== "pass" && input.decision !== "reject") {
        throw new InputError("Choose pass or reject for the package review.", 422);
      }
      const reason = validateReviewReason(input.reason);
      const campaign = campaignById(executionCampaignId(data));
      const staleReasons = executionStaleReasons(data, campaign, pkg);
      if (staleReasons.length) {
        throw new InputError("Return the package to current inputs before recording an independent review.", 409);
      }
      if (!selectedCreativeOption(data)) {
        throw new InputError("The selected creative is no longer current.", 409);
      }
      if (input.decision === "pass") {
        for (const kind of ["article", "social-x", "social-linkedin", "graphic", "landing"]) {
          if (!pkg.artifacts.some((artifact) => artifact.kind === kind)) {
            throw new InputError(`The package cannot pass review without a current ${kind} artifact.`, 409);
          }
        }
      }
      const at = currentTime();
      const review = {
        id: randomUUID(),
        decision: input.decision,
        reason,
        reasonHash: digest(reason),
        packageRevision: pkg.revision,
        reviewer: "owner",
        independent: true,
        reviewedAt: at,
      };
      transaction(() => {
        pkg.review = review;
        pkg.ready = input.decision === "pass";
        pkg.state = input.decision === "pass" ? "ready" : "review_rejected";
        pkg.updatedAt = at;
        data.updatedAt = at;
        writeStrategy(data);
        appendStrategyEvent(id, {
          type: "review.completed",
          at,
          strategyId: id,
          revision: anchorRevision,
          packageRevision: pkg.revision,
          reviewId: review.id,
          decision: review.decision,
          reasonHash: review.reasonHash,
          reviewer: "owner",
          independent: true,
          message: `Owner review decision recorded: ${review.decision}.`,
        });
        if (input.decision === "pass") {
          appendStrategyEvent(id, {
            type: "execution.ready",
            at,
            strategyId: id,
            revision: anchorRevision,
            packageRevision: pkg.revision,
            reviewId: review.id,
            requiredArtifactIds: ["article", "social-x", "social-linkedin", "graphic", "landing"]
              .map((kind) => pkg.artifacts.find((artifact) => artifact.kind === kind)?.id ?? null),
            message: "Current execution package is ready for an explicit manual handoff, not publication.",
          });
        }
      });
      return executionProjection(strategyRow(id));
    },
    handoffExecutionPackage(id, input) {
      assertExecutionEnabled();
      return transaction(() => {
        const data = strategyRow(id);
        const { anchorRevision, campaignId } = executionApprovedAnchor(data, input.revision);
        if (input.authorize !== true) {
          throw new InputError("Explicitly authorize this exact manual handoff.", 422);
        }
        if (input.destination !== undefined && input.destination !== "x-composer") {
          throw new InputError("The only supported destination is the existing x-composer handoff.", 422);
        }
        const pkg = data.execution?.package;
        if (!pkg) throw new InputError("Produce and review the package before handoff.", 409);
        if (typeof input.packageRevision !== "string" || input.packageRevision !== pkg.revision) {
          throw new InputError("The package changed. Reload and review it before handoff.", 409);
        }
        const campaign = campaignById(campaignId);
        const staleReasons = executionStaleReasons(data, campaign, pkg);
        if (staleReasons.length || !pkg.ready || pkg.review?.decision !== "pass") {
          throw new InputError("The package returned to review; pass the current package before handoff.", 409);
        }
        const reviewedX = (pkg.artifacts ?? []).find((artifact) => artifact.kind === "social-x") ?? null;
        if (!reviewedX || typeof reviewedX.variantId !== "string" || typeof reviewedX.revision !== "string") {
          throw new InputError("The reviewed package has no exact X draft artifact to hand off.", 409);
        }
        if (reviewedX.campaignId && reviewedX.campaignId !== campaignId) {
          throw new InputError("The reviewed X draft belongs to a different campaign.", 409);
        }
        const xVariantId = text(input.xVariantId, "the X draft", 50);
        const variant = campaign.variants.find((entry) => entry.id === xVariantId && entry.channel === "x");
        if (!variant) throw new InputError("That X draft could not be found in the linked campaign.", 404);
        if (typeof input.xRevision !== "string" || input.xRevision !== variant.revision) {
          throw new InputError("The X draft changed. Reload it before authorizing handoff.", 409);
        }
        if (variant.id !== reviewedX.variantId || variant.revision !== reviewedX.revision) {
          throw new InputError("Handoff requires the exact X draft variant and revision reviewed in the current package.", 409);
        }
        if (variant.status === "rejected") {
          throw new InputError("The reviewed X draft was rejected. Approve the exact revision through the existing review endpoint first.", 409);
        }
        if (variant.status !== "approved") {
          throw new InputError("Approve the exact X revision through the existing review endpoint first.", 409);
        }
        const exportedPack = exportCampaignRecord(campaignId, betaOrigin, {
          transactional: false,
          exactVariant: { id: variant.id, revision: variant.revision },
        });
        const exported = exportedPack.variants.find((entry) => entry.id === variant.id && entry.revision === variant.revision);
        if (!exported || !exported.composerUrl || !exported.betaUrl) {
          throw new InputError("The existing approved X export has no usable HTTPS composer and beta link.", 409);
        }
        const saved = savedExport(variant.id, variant.revision);
        const existing = data.execution?.handoff ?? null;
        if (existing) {
          if (existing.packageRevision === pkg.revision &&
            existing.xVariantId === variant.id &&
            existing.xRevision === variant.revision &&
            existing.exportRef === saved.ref) {
            return executionHandoffView(existing);
          }
          throw new InputError("A manual handoff is already recorded for a different package or X revision; do not repeat a send.", 409);
        }
        const at = currentTime();
        const handoff = {
          handoffId: randomUUID(),
          packageRevision: pkg.revision,
          strategyRevision: anchorRevision,
          campaignId,
          xVariantId: variant.id,
          xRevision: variant.revision,
          exportRef: saved.ref,
          composerUrl: exported.composerUrl,
          betaUrl: exported.betaUrl,
          delivery: "manual-composer",
          sent: false,
          authorizedAt: at,
        };
        data.execution ??= { schemaVersion: EXECUTION_SCHEMA_VERSION };
        data.execution.handoff = handoff;
        data.updatedAt = at;
        writeStrategy(data);
        appendStrategyEvent(id, {
          type: "launch.handoff",
          at,
          strategyId: id,
          revision: anchorRevision,
          packageRevision: pkg.revision,
          campaignId,
          xVariantId: variant.id,
          xRevision: variant.revision,
          exportRef: saved.ref,
          delivery: "manual-composer",
          sent: false,
          message: "Owner authorized an exact manual X composer handoff. Pilot did not send or publish.",
        });
        return executionHandoffView(handoff);
      });
    },
    recordExecutionRelease(id, input) {
      assertExecutionEnabled();
      const data = strategyRow(id);
      const { anchorRevision } = executionApprovedAnchor(data, input.revision);
      const releaseInput = validateReleaseInput(input);
      const existing = data.execution?.release ?? null;
      if (existing) {
        if (existing.commit === releaseInput.commit && existing.releasedAt === releaseInput.releasedAt) {
          return clone(existing);
        }
        throw new InputError("One owner-confirmed release event is already recorded for this strategy.", 409);
      }
      const at = currentTime();
      const release = {
        id: randomUUID(),
        commit: releaseInput.commit,
        releasedAt: releaseInput.releasedAt,
        confirmedBy: "owner",
        confirmedAt: at,
        readOnly: true,
        repoAccess: false,
      };
      transaction(() => {
        data.execution ??= { schemaVersion: EXECUTION_SCHEMA_VERSION };
        data.execution.release = release;
        data.updatedAt = at;
        writeStrategy(data);
        appendStrategyEvent(id, {
          type: "release.observed",
          at,
          strategyId: id,
          revision: anchorRevision,
          releaseId: release.id,
          commit: release.commit,
          releasedAt: release.releasedAt,
          confirmedBy: "owner",
          readOnly: true,
          repoAccess: false,
          message: "Owner-confirmed read-only product release metadata recorded; no repository was accessed.",
        });
      });
      return clone(release);
    },
    downloadExecutionArtifact(id, artifactId) {
      assertExecutionEnabled();
      const data = strategyRow(id);
      const requested = text(artifactId, "the artifact", 80);
      const current = data.execution?.package?.artifacts ?? [];
      const history = (data.execution?.package?.history ?? []).flatMap((entry) => entry.artifacts ?? []);
      const artifact = [...current, ...history].find((entry) => entry.id === requested);
      if (!artifact) throw new InputError("That execution artifact could not be found.", 404);
      const extension = {
        article: "md",
        graphic: "svg",
        landing: "json",
        "social-x": "json",
        "social-linkedin": "json",
      }[artifact.kind] ?? "bin";
      const body = executionArtifactBytes(artifact);
      const actualHash = createHash("sha256").update(body).digest("hex");
      if (actualHash !== artifact.contentHash) {
        throw new InputError("The stored artifact failed its content-hash integrity check.", 409);
      }
      return {
        artifact: clone(artifact),
        body,
        filename: `${artifact.kind}-v${artifact.version}.${extension}`,
        mediaType: artifact.mediaType,
        contentHash: artifact.contentHash,
        rightsStatus: artifact.rightsStatus,
        sourceRefs: artifact.sourceRefs,
        lineage: clone(artifact.lineage),
      };
    },
    getCampaignBoard(id) {
      assertCampaignEnabled();
      return campaignBoardProjection(strategyRow(id));
    },
    recordCampaignResult(id, input) {
      assertCampaignEnabled();
      const data = strategyRow(id);
      const board = boardState(data);
      const type = String(input?.type ?? "").trim().toLowerCase();
      const at = currentTime();
      const results = board.results
        ? clone(board.results)
        : { target: null, receipt: null, observations: [], updatedAt: null };

      if (type === "target") {
        const requests = count(input.requests, "the target requests");
        if (requests === null) throw new InputError("Enter the target number of requests.");
        const booked = count(input.booked ?? null, "the target booked visits");
        const days = count(input.days ?? null, "the target days");
        results.target = { requests, booked, days: days === null || days === 0 ? 7 : days };
      } else if (type === "receipt") {
        if (!board.approval) throw new InputError("Approve the package before recording a receipt.", 409);
        const channel = String(input.channel ?? "").trim().toLowerCase();
        if (!["x", "linkedin", "instagram", "blog"].includes(channel)) {
          throw new InputError("Choose the channel you posted on: x, linkedin, instagram or blog.");
        }
        const url = channel === "blog"
          ? publicUrl(input.url, "the published post").href
          : observationUrl(input.url, channel);
        const publishedAt = dateTime(input.publishedAt);
        results.receipt = { channel, url, publishedAt, recordedAt: at };
      } else if (type === "observation") {
        if (!results.receipt) throw new InputError("Record the receipt before an observation.", 409);
        const asOf = dateTime(input.asOf);
        if (Date.parse(asOf) < Date.parse(results.receipt.publishedAt)) {
          throw new InputError("The observation time must be after the post time.");
        }
        const observation = {
          id: randomUUID(),
          asOf,
          impressions: count(input.impressions ?? null, "impressions"),
          clicks: count(input.clicks ?? null, "clicks"),
          requests: count(input.requests ?? null, "requests"),
          booked: count(input.booked ?? null, "booked"),
          recordedAt: at,
        };
        results.observations = [...(results.observations ?? []), observation].slice(-20);
      } else {
        throw new InputError("Choose target, receipt or observation.");
      }

      results.updatedAt = at;
      transaction(() => {
        board.results = results;
        data.updatedAt = at;
        writeStrategy(data);
        appendStrategyEvent(id, {
          type: "campaign.result",
          at,
          strategyId: id,
          resultType: type,
          message: `Owner recorded a campaign ${type}.`,
        });
      });
      return campaignBoardProjection(strategyRow(id));
    },
    getFounderCanvas() {
      const row = database.prepare("SELECT data FROM canvas WHERE id = 1").get();
      if (!row) return { text: "", canvas: null, updatedAt: null };
      const saved = JSON.parse(row.data);
      return { text: saved.text, canvas: parseFounderCanvas(saved.text), updatedAt: saved.updatedAt ?? null };
    },
    saveFounderCanvas(input) {
      const raw = typeof input?.text === "string" ? input.text : "";
      if (!raw.trim()) throw new InputError("Paste the Founder GTM Canvas text.");
      const canvas = parseFounderCanvas(raw);
      const at = currentTime();
      database.prepare(`
        INSERT INTO canvas (id, data) VALUES (1, ?)
        ON CONFLICT(id) DO UPDATE SET data = excluded.data
      `).run(JSON.stringify({ text: raw, updatedAt: at }));
      return { text: raw, canvas, updatedAt: at };
    },
    recordCampaignVoice(id, input) {
      assertCampaignEnabled();
      const data = strategyRow(id);
      if (!executionCampaignId(data)) {
        throw new InputError("Approve the strategy before recording the campaign voice.", 409);
      }
      if (data.revision && data.approval?.revision && data.revision !== data.approval.revision) {
        throw new InputError("The strategy changed after approval. Review the current revision before recording voice.", 409);
      }
      const { guidance, example } = validateVoiceInput(input);
      const board = boardState(data);
      const previous = board.voice ?? null;
      if (previous && previous.guidance === guidance && (previous.example ?? null) === (example ?? null)) {
        return campaignBoardProjection(data);
      }
      const at = currentTime();
      const version = previous ? previous.version + 1 : 1;
      const voice = {
        id: randomUUID(),
        version,
        revision: voiceRevision({ version, guidance, example }),
        guidance,
        example: example ?? null,
        exampleProvided: Boolean(example),
        authorized: true,
        limitedContext: true,
        source: "founder-authorized",
        createdAt: previous?.createdAt ?? at,
        updatedAt: at,
        history: previous ? [...(previous.history ?? []), stripVoiceHistory(previous)] : [],
      };
      transaction(() => {
        board.voice = voice;
        let invalidated = false;
        if (board.approval) {
          board.approvalHistory.push(clone(board.approval));
          board.approval = null;
          invalidated = true;
        }
        board.stages ??= {};
        board.stages.voice = {
          startedAt: board.stages.voice?.startedAt ?? at,
          completedAt: at,
        };
        data.updatedAt = at;
        writeStrategy(data);
        appendStrategyEvent(id, {
          type: "campaign.stage_completed",
          at,
          strategyId: id,
          stage: "voice",
          voiceRevision: voice.revision,
          version: voice.version,
          message: "Owner-authorized limited-context voice profile recorded.",
        });
        appendStrategyEvent(id, {
          type: "campaign.voice_recorded",
          at,
          strategyId: id,
          voiceRevision: voice.revision,
          version: voice.version,
          limitedContext: true,
          exampleProvided: voice.exampleProvided,
          guidanceHash: sha256Hex(guidance),
          changed: true,
          message: "Voice profile version recorded; affected writing reviews and final approval require re-review.",
        });
        if (invalidated) {
          appendStrategyEvent(id, {
            type: "execution.stale",
            at,
            strategyId: id,
            packageRevision: board.package?.revision ?? null,
            code: "voice_changed",
            message: "Voice revision changed; affected writing approvals and the final manifest are stale.",
          });
        }
      });
      return campaignBoardProjection(strategyRow(id));
    },
    produceCampaignBoard(id, input) {
      assertCampaignEnabled();
      const data = strategyRow(id);
      const { anchorRevision, campaignId } = executionApprovedAnchor(data, input.revision);
      const campaign = campaignById(campaignId);
      const concept = selectedConcept(data);
      if (!concept) throw new InputError("Select a campaign concept before producing campaign assets.", 409);
      const selectedCreative = selectedCreativeOption(data);
      if (!selectedCreative) throw new InputError("Select a creative direction before producing campaign assets.", 409);
      if (typeof input.creativeRevision !== "string" || input.creativeRevision !== selectedCreative.selected.creativeRevision) {
        throw new InputError("The creative selection changed. Reload it before producing campaign assets.", 409);
      }
      const board = boardState(data);
      const voice = board.voice ?? null;
      const voiceRev = voice?.revision ?? null;
      const creativeRev = selectedCreative.selected.creativeRevision;
      const preferredVariants = preferredVariantsFor(campaign);
      if (!preferredVariants.x) throw new InputError("The linked campaign has no X draft to promote.", 409);
      if (!preferredVariants.linkedin) throw new InputError("The linked campaign has no LinkedIn draft to promote.", 409);
      const prevPkg = board.package ?? null;
      const prevByKind = new Map((prevPkg?.artifacts ?? []).map((asset) => [asset.kind, asset]));
      const execPkg = data.execution?.package ?? null;
      const execArtifacts = execPkg?.artifacts ?? [];
      const execAnchorOk = Boolean(execPkg) && execPkg.strategyRevision === anchorRevision;
      const execCreativeOk = Boolean(execPkg) && execPkg.creativeRevision === creativeRev;
      const context = { anchorRevision, voiceRevision: voiceRev, selectedCreative, preferredVariants };
      const socialHook = preferredVariants.x?.hook ?? null;
      const at = currentTime();
      const tasks = [];
      const eventsToAppend = [];
      let activeTask = null;

      const buildFresh = (kind, role, inputRefs, builder) => {
        const taskId = randomUUID();
        const startedAt = currentTime();
        activeTask = { taskId, role, startedAt, inputRefs, kind };
        const asset = builder();
        const completedAt = currentTime();
        activeTask = null;
        const receipt = executionTaskReceipt({
          taskId,
          role,
          startedAt,
          completedAt,
          inputRefs,
          outputRefs: [`artifact:${asset.id}`],
        });
        tasks.push(receipt);
        eventsToAppend.push({
          type: "task.started",
          at: startedAt,
          strategyId: id,
          stage: "production",
          taskId,
          role,
          startedAt,
          modelId: null,
          modelFamily: null,
          harness: "node-native",
          provider: "local-deterministic",
          usage: null,
          spend: null,
          inputRefs: [...inputRefs],
          kind,
          message: `Local deterministic ${kind} task started.`,
        });
        eventsToAppend.push({
          type: "task.completed",
          at: completedAt,
          strategyId: id,
          stage: "production",
          taskId,
          role,
          startedAt,
          completedAt,
          status: "completed",
          modelId: null,
          modelFamily: null,
          harness: "node-native",
          provider: "local-deterministic",
          usage: null,
          spend: null,
          inputRefs: [...inputRefs],
          outputRefs: [`artifact:${asset.id}`],
          kind,
          message: `Local deterministic ${kind} task completed.`,
        });
        eventsToAppend.push({
          type: "artifact.ready",
          at: completedAt,
          strategyId: id,
          revision: anchorRevision,
          creativeRevision: creativeRev,
          voiceRevision: voiceRev,
          artifactId: asset.id,
          kind,
          version: asset.version,
          contentHash: asset.contentHash,
          assetRevision: asset.revision,
          mediaType: asset.mediaType,
          rightsStatus: asset.rightsStatus,
          sourceRefs: asset.sourceRefs,
          lineage: asset.lineage,
          reusedFrom: "generated",
          message: `Campaign asset ${kind} v${asset.version} is ready with exact content and lineage.`,
        });
        return asset;
      };

      try {
        const built = [];
        for (const kind of CAMPAIGN_ASSET_KINDS) {
          const prev = prevByKind.get(kind) ?? null;
          if (prev && boardAssetStaleReasons(data, campaign, prev, context).length === 0) {
            built.push({ asset: clone(prev), reusedFrom: "board" });
            continue;
          }
          if (!prev) {
            let execAsset = null;
            if (kind === "article") {
              const execArt = execArtifacts.find((artifact) => artifact.kind === "article");
              if (execAnchorOk && execArt) {
                execAsset = boardAssetFromExecution(execArt, {
                  data, concept, kind, voiceRevision: voiceRev, creativeRevision: creativeRev,
                });
              }
            } else if (kind === "graphic") {
              const execArt = execArtifacts.find((artifact) => artifact.kind === "graphic");
              if (execAnchorOk && execCreativeOk && execArt &&
                execArt.lineage?.creativeOptionId === selectedCreative.selected.optionId &&
                execArt.lineage?.creativeRevision === creativeRev) {
                execAsset = boardAssetFromExecution(execArt, {
                  data, concept, kind, voiceRevision: voiceRev, creativeRevision: creativeRev,
                });
              }
            } else if (kind === "social-x" || kind === "social-linkedin") {
              const channel = kind === "social-x" ? "x" : "linkedin";
              const live = preferredVariants[channel];
              const execArt = execArtifacts.find((artifact) => artifact.kind === kind);
              if (execAnchorOk && execArt && execArt.variantId === live.id &&
                (execArt.variantRevision ?? execArt.revision) === live.revision) {
                execAsset = boardAssetFromExecution(execArt, {
                  data, concept, kind, voiceRevision: voiceRev, creativeRevision: creativeRev,
                  variantRevision: live.revision,
                });
              }
            }
            if (execAsset) {
              built.push({ asset: execAsset, reusedFrom: "execution" });
              eventsToAppend.push({
                type: "artifact.ready",
                at,
                strategyId: id,
                revision: anchorRevision,
                creativeRevision: creativeRev,
                voiceRevision: voiceRev,
                artifactId: execAsset.id,
                kind,
                version: execAsset.version,
                contentHash: execAsset.contentHash,
                assetRevision: execAsset.revision,
                mediaType: execAsset.mediaType,
                rightsStatus: execAsset.rightsStatus,
                sourceRefs: execAsset.sourceRefs,
                lineage: execAsset.lineage,
                reusedFrom: "execution",
                message: `Existing execution ${kind} artifact promoted into the campaign package.`,
              });
              continue;
            }
          }
          const version = (prev?.version ?? 0) + 1;
          const baseRefs = [
            `strategy:${id}:${anchorRevision}`,
            `concept:${concept.id}`,
            `creative:${selectedCreative.selected.optionId}`,
            `voice:${voiceRev ?? "none"}`,
          ];
          if (kind === "article") {
            built.push({
              reusedFrom: "generated",
              asset: buildFresh("article", "long_form_writer", baseRefs, () => makeBoardAsset({
                data, concept, kind: "article",
                content: validateArticleContent(buildArticle({ strategy: data, concept })),
                mediaType: "application/markdown; charset=utf-8",
                rightsStatus: "Owner-owned original founder article; source claims require owner review.",
                sourceRefs: concept.sourceRefs ?? [],
                version,
                voiceRevision: voiceRev,
                creativeRevision: creativeRev,
              })),
            });
          } else if (kind === "social-x" || kind === "social-linkedin") {
            const channel = kind === "social-x" ? "x" : "linkedin";
            const variant = preferredVariants[channel];
            const inputRefs = [`campaign:${campaign.id}`, `variant:${channel}:${variant.id}`, `voice:${voiceRev ?? "none"}`];
            built.push({
              reusedFrom: "generated",
              asset: buildFresh(kind, "ops_lead", inputRefs, () => makeBoardAsset({
                data, concept, kind,
                content: socialSnapshot(variant, campaign.id),
                mediaType: "application/json; charset=utf-8",
                rightsStatus: "Existing linked campaign draft; owner approval and export remain the authority.",
                sourceRefs: concept.sourceRefs ?? [],
                version,
                voiceRevision: voiceRev,
                creativeRevision: creativeRev,
                variantRevision: variant.revision,
                extra: {
                  variantId: variant.id,
                  variantRevision: variant.revision,
                  campaignId: campaign.id,
                  channel,
                  status: variant.status,
                },
              })),
            });
          } else if (kind === "graphic") {
            built.push({
              reusedFrom: "generated",
              asset: buildFresh("graphic", "visual_designer", baseRefs, () => makeBoardAsset({
                data, concept, kind: "graphic",
                content: buildInstagramGraphic({ strategy: data, concept, creativeOption: selectedCreative.option, socialHook }),
                mediaType: "image/svg+xml; charset=utf-8",
                rightsStatus: "Owner-owned original template; no external media, fonts, scripts or resources.",
                sourceRefs: concept.sourceRefs ?? [],
                version,
                voiceRevision: voiceRev,
                creativeRevision: creativeRev,
              })),
            });
          } else if (kind === "social-ig") {
            built.push({
              reusedFrom: "generated",
              asset: buildFresh("social-ig", "copywriter", baseRefs, () => makeBoardAsset({
                data, concept, kind: "social-ig",
                content: { caption: buildInstagramCaption({ strategy: data, concept, voice, socialHook }) },
                mediaType: "application/json; charset=utf-8",
                rightsStatus: "Owner-owned original Instagram caption; no traction or outcome is claimed.",
                sourceRefs: concept.sourceRefs ?? [],
                version,
                voiceRevision: voiceRev,
                creativeRevision: creativeRev,
              })),
            });
          } else if (kind === "carousel") {
            built.push({
              reusedFrom: "generated",
              asset: buildFresh("carousel", "visual_designer", baseRefs, () => makeBoardAsset({
                data, concept, kind: "carousel",
                content: buildCarousel({ strategy: data, concept, creativeOption: selectedCreative.option, voice, socialHook }),
                mediaType: "application/json; charset=utf-8",
                rightsStatus: "Owner-owned original carousel slides and caption; no external media, fonts, scripts or resources.",
                sourceRefs: concept.sourceRefs ?? [],
                version,
                voiceRevision: voiceRev,
                creativeRevision: creativeRev,
              })),
            });
          }
        }
        const artifacts = built.map((entry) => entry.asset);
        const packageRevision = boardPackageRevision({
          strategyRevision: anchorRevision,
          creativeRevision: creativeRev,
          voiceRevision: voiceRev,
          artifacts,
        });
        if (prevPkg && prevPkg.revision === packageRevision) {
          return campaignBoardProjection(strategyRow(id));
        }
        const now = currentTime();
        const version = prevPkg ? prevPkg.version + 1 : 1;
        transaction(() => {
          const newPkg = {
            id: randomUUID(),
            revision: packageRevision,
            version,
            createdAt: prevPkg?.createdAt ?? now,
            updatedAt: now,
            strategyRevision: anchorRevision,
            creativeRevision: creativeRev,
            voiceRevision: voiceRev,
            sourceRefs: [...new Set(artifacts.flatMap((asset) => asset.sourceRefs ?? []))],
            artifacts,
            tasks,
            history: prevPkg ? [...(prevPkg.history ?? []), snapshotBoardPackage(prevPkg)] : [],
          };
          const nextReviews = {};
          const reviewHistory = [...(board.reviewHistory ?? [])];
          for (const asset of artifacts) {
            const stored = board.reviews?.[asset.id] ?? null;
            if (!stored) continue;
            if (stored.contentHash === asset.contentHash && stored.revision === asset.revision) {
              nextReviews[asset.id] = stored;
            } else {
              reviewHistory.push(clone(stored));
            }
          }
          let invalidated = false;
          if (board.approval) {
            board.approvalHistory = [...(board.approvalHistory ?? []), clone(board.approval)];
            board.approval = null;
            invalidated = true;
          }
          board.package = newPkg;
          board.reviews = nextReviews;
          board.reviewHistory = reviewHistory;
          const allPassed = artifacts.length === CAMPAIGN_ASSET_KINDS.length && artifacts.every((asset) => {
            const stored = nextReviews[asset.id];
            return stored && stored.contentHash === asset.contentHash && stored.revision === asset.revision &&
              stored.decision === "pass";
          });
          board.stages ??= {};
          board.stages.production = {
            startedAt: board.stages.production?.startedAt ?? at,
            completedAt: now,
          };
          board.stages.editorial = {
            startedAt: board.stages.editorial?.startedAt ?? null,
            completedAt: allPassed ? now : null,
          };
          data.updatedAt = now;
          writeStrategy(data);
          appendStrategyEvent(id, {
            type: "campaign.stage_started",
            at,
            strategyId: id,
            stage: "production",
            packageRevision,
            message: "Local deterministic campaign production started.",
          });
          for (const event of eventsToAppend) appendStrategyEvent(id, event);
          appendStrategyEvent(id, {
            type: "campaign.produced",
            at: now,
            strategyId: id,
            packageRevision,
            version,
            strategyRevision: anchorRevision,
            creativeRevision: creativeRev,
            voiceRevision: voiceRev,
            artifactRefs: artifacts.map((asset) => ({
              id: asset.id,
              kind: asset.kind,
              version: asset.version,
              revision: asset.revision,
              contentHash: asset.contentHash,
            })),
            reusedArtifactIds: built.filter((entry) => entry.reusedFrom === "board").map((entry) => entry.asset.id),
            promotedArtifactIds: built.filter((entry) => entry.reusedFrom === "execution").map((entry) => entry.asset.id),
            generatedArtifactIds: built.filter((entry) => entry.reusedFrom === "generated").map((entry) => entry.asset.id),
            message: "Campaign package produced from exact current assets; owner review and final approval remain required.",
          });
          appendStrategyEvent(id, {
            type: "campaign.stage_completed",
            at: now,
            strategyId: id,
            stage: "production",
            packageRevision,
            message: "Local deterministic campaign production completed.",
          });
          if (invalidated) {
            appendStrategyEvent(id, {
              type: "execution.stale",
              at: now,
              strategyId: id,
              packageRevision,
              code: "package_changed",
              message: "The campaign package changed; the previous final manifest approval is invalidated.",
            });
          }
        });
      } catch (error) {
        if (activeTask) {
          appendStrategyEvent(id, {
            type: "task.failed",
            at: currentTime(),
            strategyId: id,
            stage: "production",
            taskId: activeTask.taskId,
            role: activeTask.role,
            startedAt: activeTask.startedAt,
            modelId: null,
            modelFamily: null,
            harness: "node-native",
            provider: "local-deterministic",
            usage: null,
            spend: null,
            inputRefs: activeTask.inputRefs,
            outputRefs: [],
            errorSanitized: "The local deterministic campaign production task failed.",
            message: `Campaign production task ${activeTask.role} failed.`,
          });
        }
        if (error instanceof InputError) throw error;
        throw new InputError("The campaign package could not be produced.", 500);
      }
      return campaignBoardProjection(strategyRow(id));
    },
    editCampaignBoardAsset(id, input) {
      assertCampaignEnabled();
      const data = strategyRow(id);
      const board = data.execution?.board ?? null;
      const pkg = board?.package ?? null;
      if (!pkg) throw new InputError("Produce the campaign package before editing an asset.", 409);
      if (typeof input.packageRevision !== "string" || input.packageRevision !== pkg.revision) {
        throw new InputError("The campaign package changed. Reload it before editing an asset.", 409);
      }
      const artifactId = text(input.artifactId, "the asset", 80);
      const asset = pkg.artifacts.find((entry) => entry.id === artifactId);
      if (!asset) throw new InputError("That campaign asset could not be found in the current package.", 404);
      if (typeof input.contentHash !== "string" || input.contentHash !== asset.contentHash) {
        throw new InputError("That asset changed. Reload the current exact version before editing.", 409);
      }
      const campaign = campaignById(executionCampaignId(data));
      const context = boardStaleContext(data, campaign);
      if (boardAssetStaleReasons(data, campaign, asset, context).length) {
        throw new InputError("This asset is stale. Re-produce the package before editing it.", 409);
      }
      if (asset.kind === "graphic") {
        throw new InputError("The graphic is rendered from the selected style and cannot be edited as text.", 422);
      }
      const content = validateBoardEditContent(asset.kind, input.content);
      if (asset.kind === "social-x" || asset.kind === "social-linkedin") {
        const channel = asset.kind === "social-x" ? "x" : "linkedin";
        const variant = campaign.variants.find((entry) => entry.id === asset.variantId && entry.channel === channel);
        if (!variant) throw new InputError("The linked campaign draft for this asset could not be found.", 404);
        if (variant.revision !== asset.variantRevision) {
          throw new InputError("The linked campaign draft changed. Re-produce the campaign package before editing it.", 409);
        }
        if (content === variant.hook) return campaignBoardProjection(data);
        applyVariantReview(variant.id, { revision: variant.revision, hook: content }, "edit");
        const fresh = strategyRow(id);
        const freshBoard = fresh.execution?.board ?? null;
        const freshPkg = freshBoard?.package ?? null;
        const freshAsset = freshPkg?.artifacts?.find((entry) => entry.kind === asset.kind) ?? null;
        if (!freshPkg || !freshAsset) {
          throw new InputError("The campaign package could not be reloaded after the draft edit.", 500);
        }
        const freshCampaignId = executionCampaignId(fresh);
        const updatedVariant = campaignById(freshCampaignId).variants.find((entry) => entry.id === variant.id);
        const nextAsset = makeBoardAsset({
          data: fresh,
          concept: selectedConcept(fresh),
          kind: asset.kind,
          content: socialSnapshot(updatedVariant, freshCampaignId),
          mediaType: freshAsset.mediaType,
          rightsStatus: freshAsset.rightsStatus,
          sourceRefs: freshAsset.sourceRefs,
          version: freshAsset.version + 1,
          voiceRevision: boardVoiceRevision(freshBoard),
          creativeRevision: selectedCreativeOption(fresh)?.selected?.creativeRevision ?? freshPkg.creativeRevision,
          variantRevision: updatedVariant.revision,
          extra: {
            variantId: updatedVariant.id,
            variantRevision: updatedVariant.revision,
            campaignId: freshCampaignId,
            channel,
            status: updatedVariant.status,
          },
        });
        transaction(() => {
          applyBoardAssetReplacement(fresh, {
            previousAsset: freshAsset,
            nextAsset,
            eventExtra: {
              variantId: updatedVariant.id,
              variantRevision: updatedVariant.revision,
              previousVariantRevision: asset.variantRevision,
              reusedAuthority: "existing-variant-edit",
            },
          });
        });
        return campaignBoardProjection(strategyRow(id));
      }
      const currentText = asset.kind === "article" ? asset.content : asset.content?.caption;
      if (content === currentText) return campaignBoardProjection(data);
      const nextContent = asset.kind === "article"
        ? content
        : asset.kind === "social-ig"
          ? { caption: content }
          : { caption: content, slides: clone(asset.content.slides ?? []) };
      const nextAsset = makeBoardAsset({
        data,
        concept: selectedConcept(data),
        kind: asset.kind,
        content: nextContent,
        mediaType: asset.mediaType,
        rightsStatus: asset.rightsStatus,
        sourceRefs: asset.sourceRefs,
        version: asset.version + 1,
        voiceRevision: boardVoiceRevision(board),
        creativeRevision: selectedCreativeOption(data)?.selected?.creativeRevision ?? pkg.creativeRevision,
      });
      transaction(() => {
        applyBoardAssetReplacement(data, { previousAsset: asset, nextAsset });
      });
      return campaignBoardProjection(strategyRow(id));
    },
    reviewCampaignBoardAsset(id, input) {
      assertCampaignEnabled();
      const data = strategyRow(id);
      const board = data.execution?.board ?? null;
      const pkg = board?.package ?? null;
      if (!pkg) throw new InputError("Produce the campaign package before reviewing an asset.", 409);
      if (typeof input.packageRevision !== "string" || input.packageRevision !== pkg.revision) {
        throw new InputError("The campaign package changed. Reload it before reviewing an asset.", 409);
      }
      const artifactId = text(input.artifactId, "the asset", 80);
      const asset = pkg.artifacts.find((entry) => entry.id === artifactId);
      if (!asset) throw new InputError("That campaign asset could not be found in the current package.", 404);
      if (typeof input.contentHash !== "string" || input.contentHash !== asset.contentHash) {
        throw new InputError("That asset changed. Reload the current exact version before reviewing it.", 409);
      }
      if (input.decision !== "pass" && input.decision !== "reject") {
        throw new InputError("Choose pass or reject for the asset review.", 422);
      }
      const reason = validateReviewReason(input.reason);
      const campaign = campaignById(executionCampaignId(data));
      const context = boardStaleContext(data, campaign);
      if (boardAssetStaleReasons(data, campaign, asset, context).length) {
        throw new InputError("This asset is stale. Re-produce the current version before reviewing it.", 409);
      }
      const at = currentTime();
      const review = {
        id: randomUUID(),
        decision: input.decision,
        reason,
        reasonHash: digest(reason),
        contentHash: asset.contentHash,
        revision: asset.revision,
        packageRevision: pkg.revision,
        artifactId: asset.id,
        kind: asset.kind,
        reviewedAt: at,
        reviewer: "owner",
        independent: true,
      };
      transaction(() => {
        const previous = board.reviews?.[asset.id] ?? null;
        if (previous && (previous.decision !== review.decision ||
          previous.contentHash !== review.contentHash || previous.revision !== review.revision)) {
          board.reviewHistory = [...(board.reviewHistory ?? []), clone(previous)];
        }
        board.reviews ??= {};
        board.reviews[asset.id] = review;
        let invalidated = false;
        if (review.decision === "reject" && board.approval) {
          board.approvalHistory = [...(board.approvalHistory ?? []), clone(board.approval)];
          board.approval = null;
          invalidated = true;
        }
        const allPassed = pkg.artifacts.length === CAMPAIGN_ASSET_KINDS.length && pkg.artifacts.every((entry) => {
          const stored = board.reviews[entry.id];
          return stored && stored.contentHash === entry.contentHash && stored.revision === entry.revision &&
            stored.decision === "pass" && boardAssetStaleReasons(data, campaign, entry, context).length === 0;
        });
        board.stages ??= {};
        board.stages.editorial = {
          startedAt: board.stages.editorial?.startedAt ?? at,
          completedAt: allPassed ? at : null,
        };
        data.updatedAt = at;
        writeStrategy(data);
        appendStrategyEvent(id, {
          type: "campaign.artifact_reviewed",
          at,
          strategyId: id,
          packageRevision: pkg.revision,
          artifactId: asset.id,
          kind: asset.kind,
          contentHash: asset.contentHash,
          assetRevision: asset.revision,
          reviewId: review.id,
          decision: review.decision,
          reasonHash: review.reasonHash,
          reviewer: "owner",
          independent: true,
          allPassed,
          message: `Owner recorded ${review.decision} review for ${asset.kind} at the exact current asset revision.`,
        });
        if (allPassed) {
          appendStrategyEvent(id, {
            type: "campaign.stage_completed",
            at,
            strategyId: id,
            stage: "editorial",
            packageRevision: pkg.revision,
            message: "All six required campaign assets passed exact review.",
          });
        }
        if (invalidated) {
          appendStrategyEvent(id, {
            type: "execution.stale",
            at,
            strategyId: id,
            packageRevision: pkg.revision,
            code: "artifact_rejected",
            artifactId: asset.id,
            kind: asset.kind,
            message: "An asset was rejected; the final package approval is invalidated.",
          });
        }
      });
      return campaignBoardProjection(strategyRow(id));
    },
    approveCampaignBoardPackage(id, input) {
      assertCampaignEnabled();
      const data = strategyRow(id);
      const board = data.execution?.board ?? null;
      if (input.confirm !== true) {
        throw new InputError("Confirm the final package approval as the owner.", 422);
      }
      const pkg = board?.package ?? null;
      if (!pkg) throw new InputError("Produce the campaign package before approving it.", 409);
      if (typeof input.packageRevision !== "string" || input.packageRevision !== pkg.revision) {
        throw new InputError("The campaign package changed. Reload it before approving it.", 409);
      }
      const projection = campaignBoardProjection(data);
      if (projection.missingKinds.length) {
        throw new InputError(
          `The package cannot be approved; missing required assets: ${projection.missingKinds.join(", ")}.`,
          409,
        );
      }
      if (projection.staleReasons.length) {
        throw new InputError("The package has stale inputs; re-produce and re-review before approving it.", 409);
      }
      const notPassed = projection.assets
        .filter((asset) => asset.reviewStatus !== "passed")
        .map((asset) => asset.kind);
      if (notPassed.length) {
        throw new InputError(
          `The package cannot be approved until every required asset passes exact review: ${notPassed.join(", ")}.`,
          409,
        );
      }
      if (projection.approval && projection.approval.packageRevision === pkg.revision) {
        return projection;
      }
      const at = currentTime();
      const artifacts = projection.assets.map((asset) => ({
        id: asset.id,
        kind: asset.kind,
        version: asset.version,
        revision: asset.revision,
        contentHash: asset.contentHash,
      }));
      const approval = {
        id: randomUUID(),
        revision: sha256Hex(JSON.stringify({
          approval: true,
          packageRevision: pkg.revision,
          artifacts: artifacts.map((artifact) => [artifact.kind, artifact.id, artifact.revision, artifact.contentHash]),
        })),
        packageRevision: pkg.revision,
        strategyRevision: pkg.strategyRevision,
        creativeRevision: pkg.creativeRevision,
        voiceRevision: pkg.voiceRevision ?? null,
        artifacts,
        confirmedBy: "owner",
        confirmed: true,
        approvedAt: at,
        publicationAuthorized: false,
        note: "Exact campaign package approval only. No publication, send, schedule, spend or export is authorized by this approval.",
      };
      transaction(() => {
        board.approval = approval;
        board.stages ??= {};
        board.stages.approval = {
          startedAt: board.stages.approval?.startedAt ?? at,
          completedAt: at,
        };
        data.updatedAt = at;
        writeStrategy(data);
        appendStrategyEvent(id, {
          type: "campaign.approved",
          at,
          strategyId: id,
          packageRevision: pkg.revision,
          approvalId: approval.id,
          approvalRevision: approval.revision,
          strategyRevision: pkg.strategyRevision,
          creativeRevision: pkg.creativeRevision,
          voiceRevision: pkg.voiceRevision ?? null,
          artifactRefs: artifacts.map(({ id: artifactId, kind, revision, contentHash }) => ({
            id: artifactId, kind, revision, contentHash,
          })),
          confirmedBy: "owner",
          publicationAuthorized: false,
          message: "Owner approved the exact six-asset campaign manifest. This does not publish or send.",
        });
        appendStrategyEvent(id, {
          type: "campaign.stage_completed",
          at,
          strategyId: id,
          stage: "approval",
          packageRevision: pkg.revision,
          message: "Final campaign package approval recorded.",
        });
      });
      return campaignBoardProjection(strategyRow(id));
    },
    downloadCampaignBoardArtifact(id, artifactId) {
      assertCampaignEnabled();
      const data = strategyRow(id);
      const board = data.execution?.board ?? null;
      if (!board) throw new InputError("That campaign artifact could not be found.", 404);
      const current = board.package?.artifacts ?? [];
      const history = (board.package?.history ?? []).flatMap((entry) => entry.artifacts ?? []);
      const requested = text(artifactId, "the artifact", 80);
      const artifact = [...current, ...history].find((entry) => entry.id === requested);
      if (!artifact) throw new InputError("That campaign artifact could not be found.", 404);
      const body = executionArtifactBytes(artifact);
      const actualHash = createHash("sha256").update(body).digest("hex");
      if (actualHash !== artifact.contentHash) {
        throw new InputError("The stored artifact failed its content-hash integrity check.", 409);
      }
      const extension = { article: "md", graphic: "svg" }[artifact.kind] ?? "json";
      return {
        artifact: clone(artifact),
        body,
        filename: `${artifact.kind}-v${artifact.version}.${extension}`,
        mediaType: artifact.mediaType,
        contentHash: artifact.contentHash,
        revision: artifact.revision,
        rightsStatus: artifact.rightsStatus,
        sourceRefs: artifact.sourceRefs,
        lineage: clone(artifact.lineage),
      };
    },
    downloadCampaignBoardSlide(id, artifactId, ordinal) {
      assertCampaignEnabled();
      const data = strategyRow(id);
      const board = data.execution?.board ?? null;
      if (!board) throw new InputError("That carousel slide could not be found.", 404);
      const current = board.package?.artifacts ?? [];
      const history = (board.package?.history ?? []).flatMap((entry) => entry.artifacts ?? []);
      const requested = text(artifactId, "the artifact", 80);
      const artifact = [...current, ...history].find((entry) => entry.id === requested);
      if (!artifact || artifact.kind !== "carousel") {
        throw new InputError("That carousel slide could not be found.", 404);
      }
      const slides = artifact.content?.slides ?? [];
      const index = Number(ordinal);
      if (!Number.isInteger(index) || index < 1 || index > slides.length) {
        throw new InputError("That carousel slide could not be found.", 404);
      }
      const slide = slides[index - 1];
      const body = Buffer.from(slide.svg, "utf8");
      const actualHash = createHash("sha256").update(body).digest("hex");
      if (actualHash !== slide.contentHash) {
        throw new InputError("The stored slide failed its content-hash integrity check.", 409);
      }
      return {
        artifact: clone(artifact),
        slide: clone(slide),
        ordinal: index,
        body,
        filename: `carousel-v${artifact.version}-slide-${index}.svg`,
        mediaType: "image/svg+xml; charset=utf-8",
        contentHash: actualHash,
      };
    },
    saveProfile(input) {
      if (input.confirmed !== true) {
        throw new InputError("Confirm that the source supports this claim before saving.");
      }
      const url = publicUrl(input.sourceUrl, "the supporting source");
      url.hash = "";
      const claim = text(input.claim, "the supported claim", 155);
      const source = { id: digest([url.href, claim]), url: url.href, claim };
      const handles = normalizeBrandHandles(input.handles);
      const entry = {
        product: text(input.product, "the product name", 80),
        audience: text(input.audience, "the audience", 140),
        voice: text(input.voice, "the voice guidance", 150),
        source,
        ...(handles ? { handles } : {}),
        confirmedAt: currentTime(),
      };
      database.prepare(`
        INSERT INTO profiles (id, data) VALUES (1, ?)
        ON CONFLICT(id) DO UPDATE SET data = excluded.data
      `).run(JSON.stringify(entry));
      return entry;
    },
    createCampaign(input) {
      const parentId = text(input.parentId, "the source campaign", 50, { required: false });
      const parent = parentId ? campaignById(parentId) : null;
      const brand = parent ? parent.profile : profile();
      if (!brand) throw new InputError("Save a confirmed profile first.", 409);
      const note = text(input.note ?? parent?.note, "the founder note", 3500);
      const goal = text(input.goal, "the launch goal", 180);
      const cta = text(input.cta, "the call to action", 48);
      const additionalChannels = input.additionalChannels ?? [];
      return insertCampaign({ brand, note, goal, cta, additionalChannels, parent });
    },
    review: applyVariantReview,
    exportCampaign(campaignId, publicOrigin) {
      return exportCampaignRecord(campaignId, publicOrigin);
    },
    signup(input) {
      if (input.consent !== true) throw new InputError("Consent is required to request beta access.");
      const address = text(input.email, "your email", 254).toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
        throw new InputError("Enter a valid email address.");
      }
      const rawRef = text(input.attribution, "the reference", 72, { required: false }) || null;
      const ref = rawRef && (database.prepare("SELECT 1 FROM exports WHERE ref = ?").get(rawRef) || database.prepare("SELECT 1 FROM links WHERE code = ?").get(rawRef)) ? rawRef : null;
      const result = database.prepare(`
        INSERT INTO signups VALUES (?, ?, ?) ON CONFLICT(address) DO NOTHING
      `).run(address, ref, currentTime());
      const created = Number(result.changes) === 1;
      if (created) {
        const now = new Date().toISOString();
        const id = randomUUID();
        database.prepare("INSERT INTO leads (id, created_at, updated_at, name, email, source, ref, status) VALUES (?, ?, ?, ?, ?, 'beta form', ?, 'new')")
          .run(id, now, now, address, address, ref ?? "");
        database.prepare("INSERT INTO lead_events (lead_id, type, detail, at) VALUES (?, 'signup', 'Requested beta access', ?)").run(id, now);
      }
      return created;
    },
    recordReceipt(input) {
      const { variant, exported } = reportExport(input, "Export this approved revision before recording publication.");
      const url = observationUrl(input.url, variant.channel);
      const publishedAt = dateTime(input.publishedAt);
      return transaction(() => {
        const pinned = database.prepare("SELECT data FROM receipts WHERE ref = ?").get(exported.ref);
        if (pinned) {
          const previous = JSON.parse(pinned.data);
          if (previous.url === url && previous.publishedAt === publishedAt) return previous;
          throw new InputError("This revision already has a different publication record.", 409);
        }
        const other = database.prepare(`
          SELECT ref FROM receipts WHERE url = ?
          UNION SELECT ref FROM observations WHERE url = ?
        `).all(url, url);
        if (other.some(({ ref }) => ref !== exported.ref)) {
          throw new InputError("This post URL belongs to a different revision.", 409);
        }
        const existing = database.prepare("SELECT url, as_of FROM observations WHERE ref = ? ORDER BY as_of LIMIT 1").get(exported.ref);
        if (existing && (existing.url !== url || existing.as_of < publishedAt)) {
          throw new InputError("This URL and time must match the recorded observations.", 409);
        }
        const entry = { url, publishedAt, verification: "owner-reported" };
        database.prepare("INSERT INTO receipts VALUES (?, ?, ?)").run(exported.ref, url, JSON.stringify(entry));
        return entry;
      });
    },
    observe(input) {
      const { variant, exported } = reportExport(input, "Export this approved revision before recording its results.");
      const url = observationUrl(input.url, variant.channel);
      const asOf = dateTime(input.asOf);
      const impressions = count(input.impressions, "Exposure");
      const clicks = count(input.clicks, "Link clicks");
      if (impressions === null && clicks === null) throw new InputError("Provide at least one observed count.");
      if (impressions !== null && clicks !== null && clicks > impressions) {
        throw new InputError("Link clicks cannot exceed the recorded exposure.");
      }

      return transaction(() => {
        const sharedPost = database.prepare(`
          SELECT ref FROM observations WHERE url = ? AND ref != ?
          UNION SELECT ref FROM receipts WHERE url = ? AND ref != ?
        `).get(url, exported.ref, url, exported.ref);
        if (sharedPost) {
          throw new InputError("This post URL is already attributed to a different revision.", 409);
        }
        const previousPost = database.prepare("SELECT url FROM observations WHERE ref = ? LIMIT 1").get(exported.ref);
        if (previousPost && previousPost.url !== url) {
          throw new InputError("This revision already has a different post URL.", 409);
        }
        const pinned = database.prepare("SELECT data FROM receipts WHERE ref = ?").get(exported.ref);
        const receipt = pinned ? JSON.parse(pinned.data) : null;
        if (receipt && (receipt.url !== url || receipt.publishedAt > asOf)) {
          throw new InputError("Match the publication URL and record a time after publication.", 409);
        }
        const entry = { url, asOf, impressions, clicks, dataClass: "manual", metric: channels[variant.channel].metric };
        const result = database.prepare(`
          INSERT INTO observations VALUES (?, ?, ?, ?) ON CONFLICT(ref, as_of) DO NOTHING
        `).run(exported.ref, url, asOf, JSON.stringify(entry));
        if (Number(result.changes) === 0) throw new InputError("An observation already exists for this time.", 409);
        return entry;
      });
    },
    linkByCode(code) {
      const row = database.prepare("SELECT code, destination, destination_type, label, channel, created_at FROM links WHERE code = ?").get(String(code ?? ""));
      return row ? { code: row.code, destination: row.destination, destinationType: row.destination_type, label: row.label, channel: row.channel, createdAt: row.created_at } : null;
    },
    createLink(input = {}) {
      const label = text(input.label ?? "", "the link label", 80, { required: false }) || "Untitled link";
      const channel = text(input.channel ?? "", "the channel", 40, { required: false }) || "";
      const destinationType = input.destinationType === "homepage" ? "homepage" : "bio";
      let destination;
      if (destinationType === "homepage") {
        const url = publicUrl(input.destinationUrl, "the homepage URL");
        url.hash = "";
        destination = url.href;
      } else {
        const brand = profile();
        if (!brand) throw new InputError("Save a confirmed profile first.", 409);
        destination = `/p/${String(brand.product).toLowerCase().replace(/[^a-z0-9]+/gu, "-").replace(/^-+|-+$/gu, "") || "founder"}`;
      }
      const base = (String(input.code ?? "").trim().toLowerCase() || label.toLowerCase().replace(/[^a-z0-9]+/gu, "-").replace(/^-+|-+$/gu, "").slice(0, 24) || "link");
      let code = base;
      let n = 2;
      while (database.prepare("SELECT 1 FROM links WHERE code = ?").get(code) || database.prepare("SELECT 1 FROM exports WHERE ref = ?").get(code)) {
        code = `${base}-${n}`;
        n += 1;
      }
      if (!/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(code)) code = `l-${randomUUID().slice(0, 8)}`;
      database.prepare("INSERT INTO links (code, destination, destination_type, label, channel, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(code, destination, destinationType, label, channel, new Date().toISOString());
      return this.linkByCode(code);
    },
    listLinks() {
      const linkRows = database.prepare("SELECT code, destination, destination_type, label, channel, created_at FROM links ORDER BY created_at DESC, code").all();
      const clicks = new Map(database.prepare("SELECT ref, COUNT(*) AS n FROM events WHERE type = 'click' GROUP BY ref").all().map((r) => [r.ref, r.n]));
      const signups = new Map(database.prepare("SELECT ref, COUNT(*) AS n FROM signups WHERE ref IS NOT NULL GROUP BY ref").all().map((r) => [r.ref, r.n]));
      const leadRows = database.prepare("SELECT ref, status, COUNT(*) AS n FROM leads WHERE ref != '' GROUP BY ref, status").all();
      const leadsByRef = new Map();
      for (const row of leadRows) {
        const entry = leadsByRef.get(row.ref) ?? { leads: 0, purchase: 0, loyal: 0, testimonial: 0 };
        entry.leads += row.n;
        if (["paying", "loyal", "testimonial"].includes(row.status)) entry.purchase += row.n;
        if (["loyal", "testimonial"].includes(row.status)) entry.loyal += row.n;
        if (row.status === "testimonial") entry.testimonial += row.n;
        leadsByRef.set(row.ref, entry);
      }
      const known = new Set(linkRows.map((r) => r.code));
      const out = linkRows.map((row) => {
        const leadStats = leadsByRef.get(row.code) ?? { leads: 0, purchase: 0, loyal: 0, testimonial: 0 };
        const signupCount = signups.get(row.code) ?? 0;
        const clickCount = clicks.get(row.code) ?? 0;
        return {
          code: row.code, label: row.label, channel: row.channel, destination: row.destination, destinationType: row.destination_type, createdAt: row.created_at,
          clicks: clickCount, signups: signupCount, leads: leadStats.leads,
          goals: { click: clickCount, signup: signupCount, lead: leadStats.leads, purchase: leadStats.purchase, loyal: leadStats.loyal, testimonial: leadStats.testimonial },
        };
      });
      for (const [ref, n] of clicks) {
        if (!ref || known.has(ref)) continue;
        const signupCount = signups.get(ref) ?? 0;
        const leadStats = leadsByRef.get(ref) ?? { leads: 0, purchase: 0, loyal: 0, testimonial: 0 };
        out.push({
          code: ref, label: "", channel: "", destination: "/beta", destinationType: "legacy", createdAt: "",
          clicks: n, signups: signupCount, leads: leadStats.leads,
          goals: { click: n, signup: signupCount, lead: leadStats.leads, purchase: leadStats.purchase, loyal: leadStats.loyal, testimonial: leadStats.testimonial },
        });
      }
      return { links: out };
    },
    recordFounderView(slug, ref = "", userAgent = "") {
      const cleanRef = typeof ref === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(ref) ? ref : "";
      const { app, device } = detectClient(userAgent);
      database.prepare("INSERT INTO events (type, slug, ref, app, device, at) VALUES ('view', ?, ?, ?, ?, ?)").run(slug, cleanRef, app, device, new Date().toISOString());
    },
    recordLinkClick(ref, userAgent = "") {
      const { app, device } = detectClient(userAgent);
      database.prepare("INSERT INTO events (type, slug, ref, app, device, at) VALUES ('click', '', ?, ?, ?, ?)").run(ref, app, device, new Date().toISOString());
    },
    founderPageStats() {
      const views = database.prepare("SELECT COUNT(*) AS n FROM events WHERE type = 'view'").get().n;
      const clicks = database.prepare("SELECT COUNT(*) AS n FROM events WHERE type = 'click'").get().n;
      return { views, clicks };
    },
    founderPageFunnel() {
      const rows = database.prepare(`
        SELECT ref,
          SUM(CASE WHEN type = 'view' THEN 1 ELSE 0 END) AS views,
          SUM(CASE WHEN type = 'click' THEN 1 ELSE 0 END) AS clicks
        FROM events GROUP BY ref
      `).all();
      const leads = new Map(database.prepare("SELECT ref, COUNT(*) AS n FROM signups WHERE ref IS NOT NULL GROUP BY ref").all().map((r) => [r.ref, r.n]));
      const channels = new Map(database.prepare(`
        SELECT e.ref AS ref, COALESCE((
          SELECT json_extract(v.value, '$.channel')
          FROM campaigns, json_each(campaigns.data, '$.variants') AS v
          WHERE campaigns.id = e.campaign_id AND json_extract(v.value, '$.id') = e.variant_id
          LIMIT 1
        ), '') AS channel
        FROM exports AS e GROUP BY e.ref
      `).all().map((r) => [r.ref, r.channel]));
      const byRef = rows.map((row) => {
        const ref = row.ref || "direct";
        const leadCount = leads.get(row.ref) ?? 0;
        return {
          ref,
          channel: channels.get(row.ref) ?? "",
          views: row.views,
          clicks: row.clicks,
          leads: leadCount,
          clickRate: row.views ? row.clicks / row.views : null,
          leadRate: row.clicks ? leadCount / row.clicks : null,
        };
      }).sort((a, b) => b.views - a.views || a.ref.localeCompare(b.ref));
      const countBy = (column) => Object.fromEntries(database.prepare(`SELECT ${column} AS k, COUNT(*) AS n FROM events GROUP BY ${column} ORDER BY n DESC, k`).all().map((r) => [r.k, r.n]));
      const views = rows.reduce((sum, r) => sum + r.views, 0);
      const clicks = rows.reduce((sum, r) => sum + r.clicks, 0);
      const leadTotal = [...leads.values()].reduce((sum, n) => sum + n, 0);
      return { total: { views, clicks, leads: leadTotal }, byRef, apps: countBy("app"), devices: countBy("device") };
    },
    listLeads() {
      return database.prepare(`
        SELECT l.id, l.created_at, l.updated_at, l.name, l.email, l.source, l.ref, l.status,
          l.next_action, l.next_action_at, l.note,
          (SELECT COUNT(*) FROM lead_events e WHERE e.lead_id = l.id) AS timeline_count
        FROM leads l ORDER BY l.updated_at DESC, l.id
      `).all().map(leadRow);
    },
    getLead(id) {
      const row = database.prepare("SELECT * FROM leads WHERE id = ?").get(String(id));
      if (!row) throw new InputError("Lead not found.", 404);
      const timeline = database.prepare("SELECT type, detail, at FROM lead_events WHERE lead_id = ? ORDER BY id").all(row.id);
      return { ...leadRow(row), timeline };
    },
    createLead(input = {}) {
      const name = leadText(input.name, "Add the lead's name.", 120, { required: true });
      const email = leadText(input.email, "The email is too long.", 254).toLowerCase();
      const source = leadText(input.source, "The source is too long.", 40) || "manual";
      const ref = leadText(input.ref, "The ref is too long.", 128);
      const status = input.status === undefined ? "new" : leadStatus(input.status);
      const nextAction = leadText(input.nextAction, "The next action is too long.", 200);
      const nextActionAt = input.nextActionAt === undefined || input.nextActionAt === null || input.nextActionAt === "" ? null : leadDateTime(input.nextActionAt);
      const note = leadText(input.note, "The note is too long.", 2000);
      const id = randomUUID();
      const now = new Date().toISOString();
      transaction(() => {
        database.prepare("INSERT INTO leads (id, created_at, updated_at, name, email, source, ref, status, next_action, next_action_at, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
          .run(id, now, now, name, email, source, ref, status, nextAction, nextActionAt, note);
        database.prepare("INSERT INTO lead_events (lead_id, type, detail, at) VALUES (?, 'created', ?, ?)").run(id, note || "Lead created", now);
      });
      return leadRow(database.prepare("SELECT * FROM leads WHERE id = ?").get(id));
    },
    addLeadEvent(id, input = {}) {
      const row = database.prepare("SELECT * FROM leads WHERE id = ?").get(String(id));
      if (!row) throw new InputError("Lead not found.", 404);
      const type = typeof input.type === "string" ? input.type.trim() : "";
      if (!LEAD_EVENT_TYPES.includes(type)) throw new InputError("Choose a lead event: reply, dm, call, payment, note, status or next_action.", 422);
      const detail = leadText(input.detail, "The detail is too long.", 2000);
      const now = new Date().toISOString();
      let status = row.status;
      let nextAction = row.next_action;
      let nextActionAt = row.next_action_at;
      let text = detail;
      if (type === "status") {
        status = leadStatus(input.status);
        text = "Status: " + status;
      } else if (type === "next_action") {
        nextAction = leadText(input.nextAction, "Write the next action.", 200, { required: true });
        nextActionAt = input.nextActionAt === undefined || input.nextActionAt === null || input.nextActionAt === "" ? null : leadDateTime(input.nextActionAt);
        text = nextAction;
      } else if (type === "reply") {
        if (row.status === "new") status = "replied";
        text = detail || "Reply received";
      } else if (type === "payment") {
        if (row.status !== "archived") status = "paying";
        text = detail || "Payment recorded";
      } else if (type === "dm" || type === "call" || type === "note") {
        text = detail || type;
      }
      transaction(() => {
        database.prepare("INSERT INTO lead_events (lead_id, type, detail, at) VALUES (?, ?, ?, ?)").run(row.id, type, text, now);
        database.prepare("UPDATE leads SET status = ?, next_action = ?, next_action_at = ?, updated_at = ? WHERE id = ?")
          .run(status, nextAction, nextActionAt, now, row.id);
      });
      return leadRow(database.prepare("SELECT * FROM leads WHERE id = ?").get(row.id));
    },
    leadQueue(dateValue) {
      const date = typeof dateValue === "string" && /^\d{4}-\d{2}-\d{2}$/.test(dateValue) ? dateValue : new Date().toISOString().slice(0, 10);
      const rows = database.prepare("SELECT * FROM leads WHERE status != 'archived' ORDER BY updated_at, id").all().map(leadRow);
      const queue = { date, overdue: [], today: [], upcoming: [], unscheduled: [] };
      for (const lead of rows) {
        if (!lead.nextActionAt) queue.unscheduled.push(lead);
        else {
          const day = lead.nextActionAt.slice(0, 10);
          if (day < date) queue.overdue.push(lead);
          else if (day === date) queue.today.push(lead);
          else queue.upcoming.push(lead);
        }
      }
      for (const bucket of ["overdue", "today", "upcoming"]) {
        queue[bucket].sort((a, b) => a.nextActionAt.localeCompare(b.nextActionAt));
      }
      return queue;
    },
    getSettings() {
      const row = database.prepare("SELECT value FROM settings WHERE key = 'prefs'").get();
      const stored = row ? JSON.parse(row.value) : {};
      return {
        founderName: stored.founderName ?? "",
        timezone: stored.timezone ?? "America/Los_Angeles",
        blockedPhrases: Array.isArray(stored.blockedPhrases) ? stored.blockedPhrases : [],
      };
    },
    saveSettings(input = {}) {
      const current = this.getSettings();
      const next = { ...current };
      if (input.founderName !== undefined) {
        if (typeof input.founderName !== "string" || input.founderName.trim().length > 80) throw new InputError("Founder name must be text under 80 characters.", 422);
        next.founderName = input.founderName.trim();
      }
      if (input.timezone !== undefined) {
        if (typeof input.timezone !== "string" || !/^[A-Za-z_]+\/[A-Za-z_]+$|^UTC$/.test(input.timezone.trim())) throw new InputError("Choose a time zone like America/Los_Angeles or UTC.", 422);
        next.timezone = input.timezone.trim();
      }
      if (input.blockedPhrases !== undefined) {
        if (!Array.isArray(input.blockedPhrases) || input.blockedPhrases.length > 200) {
          throw new InputError("List up to 200 pieces of wording, one per line.", 422);
        }
        const seen = new Set();
        next.blockedPhrases = [];
        for (const entry of input.blockedPhrases) {
          const phrase = typeof entry === "string" ? entry.trim().replace(/\s+/g, " ") : "";
          if (!phrase) continue;
          if (phrase.length > 120 || wordingKey(phrase).trim().length < 2) {
            throw new InputError("Each line needs at least two letters or numbers and at most 120 characters.", 422);
          }
          const key = wordingKey(phrase);
          if (seen.has(key)) continue;
          seen.add(key);
          next.blockedPhrases.push(phrase);
        }
      }
      database.prepare("INSERT INTO settings (key, value) VALUES ('prefs', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(next));
      return next;
    },
    selectedPinch() {
      const row = database.prepare("SELECT value FROM settings WHERE key = 'pinch'").get();
      return row ? row.value : null;
    },
    selectPinch(input) {
      const pinch = validatePinchId(input?.pinch);
      database.prepare("INSERT INTO settings (key, value) VALUES ('pinch', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(pinch.id);
      return { selected: pinch.id };
    },
    betaRequests() {
      return database.prepare(`
        SELECT s.address, s.consent_at, e.campaign_id, e.variant_id, e.revision,
          COALESCE((
            SELECT json_extract(variant.value, '$.channel')
            FROM campaigns, json_each(campaigns.data, '$.variants') AS variant
            WHERE campaigns.id = e.campaign_id
              AND json_extract(variant.value, '$.id') = e.variant_id
            LIMIT 1
          ), '') AS channel
        FROM signups AS s
        LEFT JOIN exports AS e ON e.ref = s.ref
        ORDER BY s.consent_at, s.address
      `).all().map((row) => ({
        email: row.address,
        consentAt: row.consent_at,
        campaignId: row.campaign_id ?? '',
        variantId: row.variant_id ?? '',
        revision: row.revision ?? '',
        channel: row.channel ?? '',
      }));
    },
    summary(campaignId) {
      return buildSummary(campaignId);
    },
  };
}
