// Additive Dispatch rollout helpers. Everything here is only used when
// GROWTHLAB_DISPATCH_ENABLED=1; the classic workspace and public boundary are
// unchanged when the flag is off.

import { createHash } from "node:crypto";
import { InputError } from "./validation.mjs";

export const DISPATCH_SCHEMA_VERSION = 1;
export const DISPATCH_CURSOR_VERSION = 1;
export const DISPATCH_CURSOR_MAX_LENGTH = 512;
export const DISPATCH_EVENT_LIMIT_DEFAULT = 50;
export const DISPATCH_EVENT_LIMIT_MAX = 100;

// Existing persisted strategy_events remain the authority. This table only
// translates contract spelling in the normalized paged boundary; it never
// rewrites or fabricates persisted events.
export const CONTRACT_TYPE_BY_PERSISTED_TYPE = Object.freeze({
  "strategy.created": "run.started",
  "stage.started": "task.started",
  "stage.completed": "task.completed",
  "stage.partial": "task.partial",
  "stage.blocked": "task.blocked",
  "source.requested": "source.requested",
  "source.fetched": "source.retrieved",
  "source.blocked": "source.failed",
  "source.skipped": "source.skipped",
  "evidence.added": "evidence.added",
  "opportunity.created": "opportunity.ready",
  "opportunity.updated": "opportunity.updated",
  "opportunity.qualified": "opportunity.qualified",
  "evidence.reviewed": "evidence.reviewed",
  "evidence.corrected": "evidence.corrected",
  "assessment.updated": "assessment.updated",
  "assessment.why-now": "assessment.whyNow",
  "strategy.completed": "run.completed",
  "strategy.blocked": "run.blocked",
  "strategy.interrupted": "run.interrupted",
  "strategy.cancelled": "run.cancelled",
  "strategy.ready": "strategy.ready",
  "concept.selected": "concept.selected",
  "assumption.revised": "assumption.revised",
  "strategy.approved": "strategy.approved",
  "draft.approved": "draft.approved",
  "lead.qualified": "lead.qualified",
  "strategy.challenged": "strategy.challenged",
  "creative.options_ready": "creative.options_ready",
  "creative.selected": "creative.selected",
  "artifact.ready": "artifact.ready",
  "artifact.revised": "artifact.revised",
  "review.completed": "review.completed",
  "execution.ready": "campaign.ready",
  "execution.stale": "execution.stale",
  "launch.handoff": "launch.handoff",
  "release.observed": "product.release_observed",
  "payment.recorded": "payment.recorded",
});

export function contractTypeFor(type) {
  return CONTRACT_TYPE_BY_PERSISTED_TYPE[type] ?? type;
}

export function sourceIdFor(runId, url) {
  return `src_${createHash("sha256").update(`${runId}\u0000${url}`).digest("hex").slice(0, 16)}`;
}

export function evidenceIdFor(runId, url, contentHash = "") {
  return `ev_${createHash("sha256").update(`${runId}\u0000${url}\u0000${contentHash ?? ""}`).digest("hex").slice(0, 16)}`;
}

export function eventIdFor(runId, ledgerSequence) {
  return `evt_${createHash("sha256").update(`${runId}\u0000${ledgerSequence}`).digest("hex").slice(0, 24)}`;
}

export function encodeCursor(runId, seq) {
  return Buffer.from(JSON.stringify({ v: DISPATCH_CURSOR_VERSION, runId, seq }), "utf8").toString("base64url");
}

export function decodeCursor(token, runId, latestSeq) {
  if (token === undefined || token === null || token === "") return 0;
  if (typeof token !== "string" || token.length > DISPATCH_CURSOR_MAX_LENGTH) {
    throw new InputError("Invalid cursor for this run.", 422);
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(token, "base64url").toString("utf8"));
  } catch {
    throw new InputError("Invalid cursor for this run.", 422);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) ||
    parsed.v !== DISPATCH_CURSOR_VERSION ||
    typeof parsed.runId !== "string" || parsed.runId !== runId ||
    !Number.isInteger(parsed.seq) || parsed.seq < 0) {
    throw new InputError("Invalid cursor for this run.", 422);
  }
  if (parsed.seq > latestSeq) {
    throw new InputError("Cursor is ahead of the recorded event log for this run.", 422);
  }
  return parsed.seq;
}

export function parseEventLimit(value) {
  if (value === undefined || value === null || value === "") return DISPATCH_EVENT_LIMIT_DEFAULT;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > DISPATCH_EVENT_LIMIT_MAX) {
    throw new InputError(`Limit must be a whole number from 1 to ${DISPATCH_EVENT_LIMIT_MAX}.`, 422);
  }
  return parsed;
}

export function parseReplayMode(value) {
  if (value === undefined || value === null || value === "") return false;
  if (value === "replay") return true;
  if (value === "live") return false;
  throw new InputError("Choose live or replay mode.", 422);
}

export function normalizePersistedEvent(row, { runId, seq, stageTitles = {}, replay = false } = {}) {
  const data = row?.data && typeof row.data === "object" ? row.data : {};
  const { at, ...rest } = data;
  const payload = { ...rest };
  if (typeof data.type === "string" && data.type.startsWith("stage.") && data.stage) {
    payload.taskId = data.stage;
    payload.role = stageTitles[data.stage] ?? data.stage;
  }
  return {
    schemaVersion: DISPATCH_SCHEMA_VERSION,
    runId,
    eventId: eventIdFor(runId, row.sequence),
    seq,
    timestamp: row.at ?? at ?? null,
    type: data.type ?? "unknown",
    contractType: contractTypeFor(data.type),
    // Recorded mode is immutable: persisted strategy_events are real live runs.
    // Replay reads are labeled read-only and never rerun or mutate the run.
    mode: "live",
    replay: Boolean(replay),
    readOnly: Boolean(replay),
    payload,
  };
}

const HOME_CUE = `      <section class="panel dispatch-cue" id="dispatch-cue" aria-labelledby="dispatch-cue-title">
        <div class="section-head">
          <div><p class="eyebrow">Distribution brief</p><h2 id="dispatch-cue-title">Start with your product URL.</h2></div>
          <span class="pill">Dispatch</span>
        </div>
        <p>Use one public product URL to open the private Growth Factory. Nothing is saved until you confirm your profile and source claim and start a run.</p>
        <form id="dispatch-cue-form" class="dispatch-cue-form" action="/factory" method="get">
          <label>Public product URL<input id="dispatch-product-url" name="productUrl" type="url" maxlength="800" placeholder="https://docs.fireworks.ai/nexus/quickstart" required></label>
          <p class="muted small" id="dispatch-cue-scope">Scope: the server retrieves only allowlisted public HTTPS hosts with IPv4 validation, no redirects and bounded size. Unsupported hosts are labeled and skipped; failed fetches are labeled blocked. No profile or claim is saved automatically.</p>
          <div class="actions">
            <button type="submit">Open distribution brief</button>
            <a class="text-link" id="dispatch-cue-link" href="/factory#start">Open the Factory directly →</a>
          </div>
        </form>
      </section>`;

const FACTORY_PRODUCT_URL = `          <div class="dispatch-product-url" id="dispatch-product-url-field">
            <p class="dispatch-entry-note"><strong>Distribution brief:</strong> start with one public product URL. It is validated against the same allowlist, fetched at most once across explicit sources, and never saves a profile or claim.</p>
            <label>Product URL (optional, public)
              <input id="dispatch-product-url" name="productUrl" type="url" maxlength="800" placeholder="https://docs.fireworks.ai/nexus/quickstart">
            </label>
            <label class="check"><input id="dispatch-product-url-consent" name="productUrlConsent" type="checkbox"> I confirm this is a public product URL and consent to bounded server-side retrieval. It is included at most once across explicit sources.</label>
            <p class="muted small" id="dispatch-product-url-scope">Scope: allowlisted public HTTPS hosts only; IPv4-pinned, no redirects, 512 KiB cap. Unsupported hosts are labeled and skipped; failed fetches are labeled blocked. Your confirmed profile and claim are not changed.</p>
          </div>`;

export function injectDispatchHtml(html, { pathname = "/" } = {}) {
  let output = String(html ?? "");
  if (!output.includes('data-dispatch="on"')) {
    output = output.replace(/<html\b([^>]*)>/i, '<html$1 data-dispatch="on">');
  }
  if (!output.includes('href="/dispatch.css"')) {
    output = output.replace("</head>", '  <link href="/dispatch.css" rel="stylesheet">\n</head>');
  }
  if ((pathname === "/" || pathname === "/factory") && !output.includes('src="/dispatch.js"')) {
    output = output.replace("</body>", '  <script type="module" src="/dispatch.js"></script>\n</body>');
  }
  if (pathname === "/" && !output.includes('id="dispatch-cue"')) {
    if (output.includes('<div class="editor-grid">')) {
      output = output.replace('<div class="editor-grid">', `${HOME_CUE}\n      <div class="editor-grid">`);
    } else {
      output = output.replace("</main>", `${HOME_CUE}\n    </main>`);
    }
  }
  if (pathname === "/factory" && !output.includes('id="dispatch-product-url-field"')) {
    const marker = "<label>Explicit public source URLs";
    const index = output.indexOf(marker);
    if (index >= 0) {
      output = `${output.slice(0, index)}${FACTORY_PRODUCT_URL}\n          ${output.slice(index)}`;
    } else {
      output = output.replace("</form>", `${FACTORY_PRODUCT_URL}\n        </form>`);
    }
  }
  return output;
}
