import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../server.mjs";
import { MAX_SOURCE_BYTES, retrievePublicSource } from "../app/sources.mjs";

const origin = "http://127.0.0.1:4173";
const quickstart = "https://docs.fireworks.ai/nexus/quickstart";
const rules = "https://ultra-fast-buildathon.fireworks.ai/rules";

const profile = {
  product: "Pilot",
  audience: "technical founders preparing a first launch",
  voice: "direct, practical, curious",
  sourceUrl: "https://lrnrai.com/growth-lab",
  claim: "Pilot turns a founder note into a reviewable organic campaign.",
  confirmed: true,
};

function fakeHtmlRequest(html) {
  const calls = [];
  const request = (url, options, callback) => {
    const req = new EventEmitter();
    req.destroy = () => {};
    req.end = () => {
      calls.push({ url, options });
      const res = new EventEmitter();
      res.statusCode = 200;
      res.headers = { "content-type": "text/html; charset=utf-8" };
      res.resume = () => {};
      res.destroy = () => {};
      callback(res);
      res.emit("data", Buffer.from(html));
      res.emit("end");
    };
    return req;
  };
  return { request, calls };
}

function largeOfficialPage() {
  const filler = `<!-- ${"x".repeat(300 * 1024)} -->`;
  return `<!doctype html><html><head><title>Nexus quickstart</title></head><body>` +
    `<nav>Docs Home Pricing Login Sign up</nav>` +
    `<main><article><h1>Nexus quickstart</h1>` +
    `<p>Install Nexus and connect it to your project.</p>` +
    `<p>Run the first command to verify the connection before continuing.</p>` +
    `</article></main>` +
    `<footer>Copyright Fireworks. All rights reserved.</footer>` +
    `<script>window.tracker = "ignore this script";</script>${filler}</body></html>`;
}

async function call(app, base, path, method = "GET", payload, expected = 200) {
  const response = await app.fetch(new Request(base + path, {
    method,
    headers: payload === undefined ? {} : { "content-type": "application/json", origin: base },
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
    last = await call(app, origin, path);
    if (predicate(last)) return last;
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
  throw new Error(`Timed out waiting for ${path}: ${JSON.stringify(last?.status)}`);
}

test("default source retrieval accepts a 326729-byte official page under the bounded 512 KiB cap and extracts main/article paragraphs", async () => {
  assert.equal(MAX_SOURCE_BYTES, 512 * 1024);
  const html = largeOfficialPage();
  const htmlBytes = Buffer.byteLength(html);
  assert.ok(htmlBytes > 256 * 1024, `fixture must exceed the old 256 KiB cap (got ${htmlBytes})`);
  assert.ok(htmlBytes < 512 * 1024, `fixture must fit the new 512 KiB cap (got ${htmlBytes})`);

  const lookup = async () => [{ address: "93.184.216.34", family: 4 }];
  const fetched = await retrievePublicSource(quickstart, {
    lookup,
    request: fakeHtmlRequest(html).request,
    timeoutMs: 1000,
  });
  assert.equal(fetched.status, "fetched");
  assert.equal(fetched.title, "Nexus quickstart");
  assert.equal(fetched.receipt.bytes, htmlBytes);
  assert.match(fetched.excerpt, /Install Nexus and connect it to your project/);
  assert.match(fetched.excerpt, /Run the first command to verify the connection/);
  assert.doesNotMatch(fetched.excerpt, /Docs Home|Pricing Login|Copyright Fireworks|tracker/i);

  const fallbackHtml = `<html><head><title>Rules</title></head><body>` +
    `<nav>Home Rules Submit</nav>` +
    `<div><p>Build something useful before the deadline.</p><p>Submit your entry with a public link.</p></div>` +
    `<footer>Footer furniture</footer></body></html>`;
  const fallback = await retrievePublicSource(rules, {
    lookup,
    request: fakeHtmlRequest(fallbackHtml).request,
    timeoutMs: 1000,
  });
  assert.equal(fallback.status, "fetched");
  assert.match(fallback.excerpt, /Build something useful before the deadline/);
  assert.match(fallback.excerpt, /Submit your entry with a public link/);
  assert.doesNotMatch(fallback.excerpt, /Home Rules Submit|Footer furniture/);

  const oversized = await retrievePublicSource(quickstart, {
    lookup,
    request: fakeHtmlRequest("a".repeat(512 * 1024 + 1)).request,
    timeoutMs: 1000,
  });
  assert.equal(oversized.status, "blocked");
  assert.match(oversized.reason, /download limit/);
});

test("a request-backed strategy run through createApp stores the large official source and its paragraph excerpt", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-source-research-"));
  const dbPath = join(folder, "workspace.sqlite");
  const html = largeOfficialPage();
  const htmlBytes = Buffer.byteLength(html);
  const fake = fakeHtmlRequest(html);
  const lookup = async () => [{ address: "93.184.216.34", family: 4 }];
  const retrieveSource = (url, options) => retrievePublicSource(url, {
    ...options,
    lookup,
    request: fake.request,
  });
  const app = createApp({ dbPath, origin, retrieveSource });
  t.after(async () => {
    app.close();
    await rm(folder, { recursive: true });
  });

  await call(app, origin, "/api/profile", "POST", profile, 201);
  const created = await call(app, origin, "/api/strategies", "POST", {
    objective: "paying-customers",
    note: "I can build a release fast, but turning it into a clear offer takes me hours.",
    offer: "A private launch workspace for founders; pricing is not yet set.",
    cta: "Request beta access.",
    sources: [quickstart],
  }, 201);

  const complete = await waitFor(app, `/api/strategies/${created.id}`, (strategy) => strategy.status !== "running");
  assert.equal(complete.status, "complete");
  assert.equal(complete.sources.fetched, 1);
  const item = complete.sources.items[0];
  assert.equal(item.status, "fetched");
  assert.equal(item.receipt.bytes, htmlBytes);
  assert.ok(item.receipt.bytes > 256 * 1024);
  assert.match(item.excerpt, /Install Nexus and connect it to your project/);
  assert.match(item.excerpt, /Run the first command to verify the connection/);
  assert.doesNotMatch(item.excerpt, /Docs Home|Pricing Login|Copyright Fireworks|tracker/i);
  assert.ok(complete.events.some((event) => event.type === "source.fetched" && event.url === quickstart));
});
