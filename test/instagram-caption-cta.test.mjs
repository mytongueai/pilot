import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../server.mjs";
import { buildCarouselCaption, buildInstagramCaption } from "../app/campaign.mjs";

const origin = "http://127.0.0.1:4175";
const betaOrigin = "https://beta.example.org";
const sourceUrl = "https://docs.fireworks.ai/nexus/quickstart";
const sourceExcerpt = "Install Nexus and connect a coding agent to your project.";
const CTA = "Request a written second look.";

const normalize = (value) => String(value ?? "").toLowerCase().replace(/[.!?]+$/u, "").replace(/\s+/gu, " ").trim();

// Count the call to action where it stands as its own sentence (optionally after a "Next step:" label).
function standaloneCtaCount(text, cta = CTA) {
  const wanted = normalize(cta);
  return String(text ?? "")
    .split(/\n+/u)
    .flatMap((line) => line.split(/(?<=[.!?])\s+/u))
    .map((sentence) => normalize(sentence).replace(/^next step:\s*/u, ""))
    .filter((sentence) => sentence === wanted).length;
}

async function call(app, path, method = "GET", payload, expected = 200) {
  const response = await app.fetch(new Request(origin + path, {
    method,
    headers: payload === undefined ? {} : { "content-type": "application/json", origin },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  }));
  const contentType = response.headers.get("content-type") ?? "";
  const body = contentType.includes("application/json") ? await response.json() : await response.text();
  assert.equal(response.status, expected, `${method} ${path}: ${typeof body === "string" ? body : JSON.stringify(body)}`);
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

test("the produced Instagram and carousel captions state an offer's own call to action exactly once", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-caption-cta-"));
  const dbPath = join(folder, "workspace.sqlite");
  const sourceBody = `<p>${sourceExcerpt}</p>`;
  const retrieveSource = async () => ({
    status: "fetched",
    title: "Harbor Line Dental",
    excerpt: sourceExcerpt,
    receipt: { url: sourceUrl, fetchedAt: "2026-12-17T08:00:00.000Z", httpStatus: 200, contentType: "text/html; charset=utf-8", bytes: Buffer.byteLength(sourceBody), contentHash: "0".repeat(64) },
  });
  const owner = createApp({ dbPath, origin, betaOrigin, dispatchEnabled: true, executionEnabled: true, campaignEnabled: true, retrieveSource });
  t.after(async () => {
    owner.close();
    await rm(folder, { recursive: true, force: true });
  });

  await call(owner, "/api/profile", "POST", {
    product: "Harbor Line Dental",
    audience: "adults holding a big dental estimate",
    voice: "Plain, warm, specific",
    sourceUrl,
    claim: "Harbor Line Dental reviews a $1,400+ treatment estimate line by line in writing before you book.",
    confirmed: true,
  }, 201);
  const created = await call(owner, "/api/strategies", "POST", {
    objective: "paying-customers",
    note: "The biggest leak is unscheduled treatment already sitting in the practice's estimates.",
    offer: `Pre-Dental Check. Send your estimate. In 72 hrs: a one-page brief. Next step: ${CTA}`,
    cta: CTA,
    sources: [sourceUrl],
  }, 201);
  const strategyId = created.id;
  const complete = await waitFor(owner, `/api/strategies/${strategyId}`, (strategy) => strategy.status !== "running");
  assert.equal(complete.status, "complete");
  const chosen = complete.artifacts.concepts[0];
  const selected = await call(owner, `/api/strategies/${strategyId}/select`, "POST", { revision: complete.revision, conceptId: chosen.id });
  const approved = await call(owner, `/api/strategies/${strategyId}/approve`, "POST", { revision: selected.revision });
  const anchorRevision = approved.approval.revision;
  const creative = await call(owner, `/api/strategies/${strategyId}/execution/creative-options`, "POST", { revision: anchorRevision }, 201);
  await call(owner, `/api/strategies/${strategyId}/execution/creative-select`, "POST", {
    revision: anchorRevision,
    generationId: creative.generationId,
    optionId: creative.options[0].id,
    creativeRevision: creative.revision,
  });
  await call(owner, `/api/strategies/${strategyId}/campaign-board/voice`, "POST", {
    guidance: "Plain, warm, specific",
    authorized: true,
  });
  const produced = await call(owner, `/api/strategies/${strategyId}/campaign-board/produce`, "POST", {
    revision: anchorRevision,
    creativeRevision: creative.revision,
  }, 201);
  const byKind = new Map(produced.assets.map((asset) => [asset.kind, asset]));
  const igCaption = byKind.get("social-ig").content.caption;
  const carouselCaption = byKind.get("carousel").content.caption;

  assert.equal(standaloneCtaCount(igCaption), 1, `Instagram caption states the CTA once:\n${igCaption}`);
  assert.equal(standaloneCtaCount(carouselCaption), 1, `Carousel caption states the CTA once:\n${carouselCaption}`);
  assert.match(carouselCaption, /Swipe (for the short version|through the slides|through the short version)\.$/u);
});

test("caption CTA dedupe handles case, missing period and a longer sentence that only starts with the CTA words", () => {
  const base = {
    profileSnapshot: {
      product: "Harbor Line Dental",
      audience: "adults holding a big dental estimate",
      source: { claim: "Harbor Line Dental reviews a $1,400+ treatment estimate line by line in writing before you book." },
    },
    founderInputs: { offer: `Send your estimate. ${CTA}`, cta: CTA },
  };
  const conceptWith = (offer) => ({ title: "Internal concept", offer, cta: CTA, founderNote: "" });
  const voice = { guidance: "Plain, warm, specific" };

  const noPeriod = buildInstagramCaption({ strategy: base, concept: conceptWith("Send your estimate. Next step: request a written second look"), voice });
  assert.equal(standaloneCtaCount(noPeriod), 1, noPeriod);

  const longer = buildInstagramCaption({ strategy: base, concept: conceptWith("Request a written second look at your estimate before you book."), voice });
  assert.equal(standaloneCtaCount(longer), 1, `longer sentence is not the CTA, the real CTA is still appended:\n${longer}`);
  assert.match(longer, /Request a written second look\.$/u);

  const plain = buildInstagramCaption({ strategy: base, concept: conceptWith("Send your estimate."), voice });
  assert.equal(standaloneCtaCount(plain), 1, plain);

  const carousel = buildCarouselCaption({ strategy: base, concept: conceptWith(`Send your estimate. Next step: ${CTA}`), voice });
  assert.equal(standaloneCtaCount(carousel), 1, carousel);
  assert.match(carousel, /Swipe for the short version\.$/u);
});
