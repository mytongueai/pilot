import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createApp } from "../server.mjs";
import { buildSvg } from "../app/execution.mjs";

const origin = "http://127.0.0.1:4174";
const betaOrigin = "https://beta.example.org";
const sourceUrl = "https://docs.fireworks.ai/nexus/quickstart";
const sourceExcerpt = "Install Nexus and connect a coding agent to your project.";
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const longAudience = "technical founders & small product teams <pre-launch> preparing a first launch who need a reviewable organic campaign without a growth team";
const profile = {
  product: "Pilot",
  audience: longAudience,
  voice: "direct, practical, curious",
  sourceUrl: "https://lrnrai.com/growth-lab",
  claim: "Pilot turns a founder note into a reviewable organic campaign.",
  confirmed: true,
};

async function call(app, path, method = "GET", payload, expected = 200) {
  const response = await app.fetch(new Request(origin + path, {
    method,
    headers: payload === undefined ? {} : { "content-type": "application/json", origin },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  }));
  const body = await response.json();
  assert.equal(response.status, expected, `${method} ${path}: ${JSON.stringify(body)}`);
  return body;
}

async function waitFor(app, path, predicate, { attempts = 300, delay = 5 } = {}) {
  let last;
  for (let index = 0; index < attempts; index += 1) {
    last = await call(app, path);
    if (predicate(last)) return last;
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
  throw new Error(`Timed out waiting for ${path}: ${JSON.stringify(last?.status)}`);
}

async function fixture(t) {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-execution-fix-"));
  const dbPath = join(folder, "workspace.sqlite");
  const sourceBody = `<p>${sourceExcerpt}</p>`;
  const fixtures = {
    [sourceUrl]: {
      status: "fetched",
      title: "Nexus quickstart",
      excerpt: sourceExcerpt,
      receipt: {
        url: sourceUrl,
        fetchedAt: "2026-12-17T08:00:00.000Z",
        httpStatus: 200,
        contentType: "text/html; charset=utf-8",
        bytes: Buffer.byteLength(sourceBody),
        contentHash: sha256(sourceBody),
      },
    },
  };
  const retrieveSource = async (url) => fixtures[url] ?? { status: "blocked", reason: "Unexpected URL in fixture." };
  const app = createApp({ dbPath, origin, betaOrigin, dispatchEnabled: true, executionEnabled: true, retrieveSource });
  t.after(async () => {
    app.close();
    await rm(folder, { recursive: true, force: true });
  });

  await call(app, "/api/profile", "POST", profile, 201);
  const created = await call(app, "/api/strategies", "POST", {
    objective: "paying-customers",
    note: "I can build a release fast, but turning it into a clear offer takes me hours.",
    offer: "A private launch workspace for founders; pricing is not yet set.",
    cta: "Request beta access.",
    sources: [sourceUrl],
  }, 201);
  const strategyId = created.id;
  const complete = await waitFor(app, `/api/strategies/${strategyId}`, (strategy) => strategy.status !== "running");
  assert.equal(complete.status, "complete");
  const chosen = complete.artifacts.concepts[0];
  const selected = await call(app, `/api/strategies/${strategyId}/select`, "POST", {
    revision: complete.revision,
    conceptId: chosen.id,
  });
  const approved = await call(app, `/api/strategies/${strategyId}/approve`, "POST", {
    revision: selected.revision,
  });
  const anchorRevision = approved.approval.revision;
  const campaignId = approved.approval.campaignId;
  const campaign = await call(app, `/api/campaigns/${campaignId}`);
  const xPreferred = campaign.variants.find((variant) => variant.channel === "x" && variant.label === "A");
  const xAlternate = campaign.variants.find((variant) => variant.channel === "x" && variant.id !== xPreferred.id);
  assert.ok(xPreferred && xAlternate, "the campaign should contain two X drafts");
  const creative = await call(app, `/api/strategies/${strategyId}/execution/creative-options`, "POST", {
    revision: anchorRevision,
  }, 201);
  const option = creative.options[0];
  await call(app, `/api/strategies/${strategyId}/execution/creative-select`, "POST", {
    revision: anchorRevision,
    generationId: creative.generationId,
    optionId: option.id,
    creativeRevision: creative.revision,
  });
  const produced = await call(app, `/api/strategies/${strategyId}/execution/produce`, "POST", {
    revision: anchorRevision,
    creativeRevision: creative.revision,
  }, 201);
  const passed = await call(app, `/api/strategies/${strategyId}/execution/review`, "POST", {
    revision: anchorRevision,
    packageRevision: produced.package.revision,
    decision: "pass",
    reason: "Claims, CTA, rights and source lineage are owner-reviewed.",
  });
  return {
    app, dbPath, strategyId, anchorRevision, campaignId, xPreferred, xAlternate,
    creative, option, produced, passed, chosen,
  };
}

const decodeXml = (value) => value
  .replace(/&lt;/g, "<")
  .replace(/&gt;/g, ">")
  .replace(/&quot;/g, "\"")
  .replace(/&apos;/g, "'")
  .replace(/&amp;/g, "&");

const svgTexts = (svg) => [...svg.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/gi)]
  .map((match) => ({ attrs: match[1], text: decodeXml(match[2]) }));

function assertSvgFits(svg) {
  for (const { attrs, text } of svgTexts(svg)) {
    const x = Number(/x="([^"]+)"/.exec(attrs)?.[1] ?? 0);
    const y = Number(/y="([^"]+)"/.exec(attrs)?.[1] ?? 0);
    const size = Number(/font-size="([^"]+)"/.exec(attrs)?.[1] ?? 16);
    const family = /font-family="([^"]+)"/.exec(attrs)?.[1] ?? "sans-serif";
    const anchor = /text-anchor="([^"]+)"/.exec(attrs)?.[1] ?? "start";
    const factor = family === "monospace" ? 0.62 : family === "serif" ? 0.55 : 0.57;
    const width = [...text].length * size * factor;
    const available = anchor === "end" ? x - 48 : 1152 - x;
    assert.ok(width <= available + 1, `text overflows the canvas: ${text} (${width} > ${available})`);
    assert.ok(y > 48 && y < 582, `text baseline is outside the frame: ${text} at y=${y}`);
  }
}

test("handoff requires the exact reviewed X artifact and exports only that variant", async (t) => {
  const fx = await fixture(t);
  const { app, dbPath, strategyId, anchorRevision, campaignId, xPreferred, xAlternate, passed } = fx;
  const pkg = passed.package;
  assert.equal(pkg.ready, true);
  const reviewedX = pkg.artifacts.find((artifact) => artifact.kind === "social-x");
  assert.equal(reviewedX.variantId, xPreferred.id);
  assert.equal(reviewedX.revision, xPreferred.revision);

  // An approved alternate X draft in the same campaign is not the reviewed artifact.
  await call(app, `/api/variants/${xAlternate.id}/approve`, "POST", { revision: xAlternate.revision });
  await call(app, `/api/strategies/${strategyId}/execution/handoff`, "POST", {
    revision: anchorRevision,
    packageRevision: pkg.revision,
    xVariantId: xAlternate.id,
    xRevision: xAlternate.revision,
    authorize: true,
  }, 409);
  assert.equal((await call(app, `/api/strategies/${strategyId}/execution`)).handoff, null);
  assert.equal((await call(app, `/api/strategies/${strategyId}`)).events
    .filter((event) => event.type === "launch.handoff").length, 0);
  const beforeDb = new DatabaseSync(dbPath, { readOnly: true });
  try {
    assert.equal(beforeDb.prepare("SELECT COUNT(*) AS count FROM exports").get().count, 0);
  } finally {
    beforeDb.close();
  }

  // The exact reviewed variant is still gated on its own approval, then exports only itself.
  await call(app, `/api/variants/${xPreferred.id}/approve`, "POST", { revision: xPreferred.revision });
  const handoff = await call(app, `/api/strategies/${strategyId}/execution/handoff`, "POST", {
    revision: anchorRevision,
    packageRevision: pkg.revision,
    xVariantId: xPreferred.id,
    xRevision: xPreferred.revision,
    authorize: true,
  });
  assert.equal(handoff.delivery, "manual-composer");
  assert.equal(handoff.sent, false);
  assert.equal(handoff.xVariantId, xPreferred.id);
  const repeated = await call(app, `/api/strategies/${strategyId}/execution/handoff`, "POST", {
    revision: anchorRevision,
    packageRevision: pkg.revision,
    xVariantId: xPreferred.id,
    xRevision: xPreferred.revision,
    authorize: true,
  });
  assert.equal(repeated.handoffId, handoff.handoffId);
  assert.equal(repeated.sent, false);
  assert.equal((await call(app, `/api/strategies/${strategyId}`)).events
    .filter((event) => event.type === "launch.handoff").length, 1);
  const afterDb = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const rows = afterDb.prepare("SELECT campaign_id, variant_id, revision FROM exports").all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].campaign_id, campaignId);
    assert.equal(rows[0].variant_id, xPreferred.id);
    assert.equal(rows[0].revision, xPreferred.revision);
  } finally {
    afterDb.close();
  }

  // The approved alternate still cannot reuse the recorded exact handoff.
  await call(app, `/api/strategies/${strategyId}/execution/handoff`, "POST", {
    revision: anchorRevision,
    packageRevision: pkg.revision,
    xVariantId: xAlternate.id,
    xRevision: xAlternate.revision,
    authorize: true,
  }, 409);
});

test("stored graphic is the produced artifact without a preview footer and follows the selected layout", async (t) => {
  const fx = await fixture(t);
  const { app, strategyId, passed, creative, chosen } = fx;

  // Template preview records remain unchanged.
  assert.ok(creative.options.every((option) => option.preview.kind === "template" && option.preview.label === "Template preview"));

  const graphicArtifact = passed.package.artifacts.find((artifact) => artifact.kind === "graphic");
  const response = await app.fetch(new Request(`${origin}/api/strategies/${strategyId}/execution/artifacts/${graphicArtifact.id}/download`));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/svg+xml; charset=utf-8");
  assert.match(response.headers.get("x-growthlab-rights") ?? "", /owner-owned original template/i);
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(response.headers.get("x-growthlab-content-hash"), sha256(bytes));
  const svg = bytes.toString("utf8");

  // The finished artifact is not labeled as a template preview and uses no external resources.
  assert.doesNotMatch(svg, /template preview|not a measured result|preview/i);
  assert.doesNotMatch(svg, /<script|href=["']https?:|<image|xlink:href/i);
  assert.doesNotMatch(svg.replace('xmlns="http://www.w3.org/2000/svg"', ""), /https?:\/\//i);
  const tags = new Set([...svg.matchAll(/<([a-z][a-z0-9-]*)[\s>]/gi)].map((match) => match[1].toLowerCase()));
  for (const tag of tags) {
    assert.ok(["svg", "title", "desc", "rect", "path", "text"].includes(tag), `unexpected SVG element <${tag}>`);
  }

  // It is visibly the produced artifact, with escaped dynamic text and fitted lines.
  const texts = svgTexts(svg);
  const joined = texts.map((entry) => entry.text).join(" ").replace(/\s+/g, " ");
  assert.ok(joined.includes("Pilot"));
  assert.ok(joined.includes(chosen.title));
  assert.ok(joined.includes("Request beta access."));
  assert.ok(joined.includes(longAudience));
  assert.ok(svg.includes("&amp;"));
  assert.ok(svg.includes("&lt;pre-launch&gt;"));
  const productLine = texts.find((entry) => entry.text === "Pilot");
  assert.ok(productLine);
  assert.ok(Number(/font-size="([^"]+)"/.exec(productLine.attrs)?.[1]) <= 20, "product typography should stay small");
  assertSvgFits(svg);

  // The three selected layout variants render distinct positions using the same SVG elements.
  const positionSets = creative.options.map((option) => {
    const output = buildSvg({
      strategy: { profileSnapshot: profile },
      concept: { title: chosen.title, cta: "Request beta access." },
      creativeOption: option,
    });
    return svgTexts(output).map((entry) => `${/x="([^"]+)"/.exec(entry.attrs)?.[1]},${/y="([^"]+)"/.exec(entry.attrs)?.[1]}`).join("|");
  });
  assert.equal(new Set(positionSets).size, 3);

  // Long headline and audience text are escaped, wrapped and still fit.
  const longTitle = "Founder launch bottleneck & reviewable campaign <without> a growth team: what actually blocks a first paying customer";
  const longSvg = buildSvg({
    strategy: { profileSnapshot: profile },
    concept: { title: longTitle, cta: "Request beta access." },
    creativeOption: creative.options[1],
  });
  const longJoined = svgTexts(longSvg).map((entry) => entry.text).join(" ").replace(/\s+/g, " ");
  assert.ok(longJoined.includes(longTitle));
  assert.ok(longJoined.includes(longAudience));
  assert.ok(longSvg.includes("&amp;"));
  assert.ok(longSvg.includes("&lt;without&gt;"));
  assertSvgFits(longSvg);
});
