import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../server.mjs";
import {
  CANVAS_CONNECTOR_HOSTS,
  importFounderCanvas,
} from "../app/canvas-connector.mjs";
import { InputError } from "../app/validation.mjs";

const CANVAS_TEXT = `## The belief
Trust is the product.

## The buyer
The practice owner who thinks ads are marketing.

## The offer
Book a 20-minute growth audit.
Next step: Book the audit`;

const DOC_URL = "https://docs.google.com/document/d/abc123/edit";

function fakeRetrieve(excerpt, { status = "fetched", reason = "" } = {}) {
  const calls = [];
  const retrieve = async (url, options) => {
    calls.push({ url, options });
    if (status !== "fetched") return { status, reason };
    return {
      status: "fetched",
      title: "Founder GTM Canvas",
      excerpt,
      excerptSource: "visible-primary-content",
      excerptLabel: "Visible primary page text (untrusted text)",
      receipt: {
        url,
        fetchedAt: "2026-12-17T00:00:00.000Z",
        httpStatus: 200,
        contentType: "text/html; charset=utf-8",
        bytes: 512,
        contentHash: "a".repeat(64),
      },
    };
  };
  return { retrieve, calls };
}

test("text import parses directly without a source", async () => {
  const { retrieve, calls } = fakeRetrieve(CANVAS_TEXT);
  const result = await importFounderCanvas({ text: CANVAS_TEXT }, { retrieve });
  assert.equal(calls.length, 0);
  assert.equal(result.source, null);
  assert.equal(result.canvas.ready, true);
  assert.equal(result.canvas.missingRequired.length, 0);
  assert.deepEqual(result.founderInputs, {
    note: "Trust is the product.\n\nThe practice owner who thinks ads are marketing.",
    offer: "Book a 20-minute growth audit.\nNext step: Book the audit",
    cta: "Book the audit",
  });
});

test("url import retrieves a connector host through the injected retriever and returns the source", async () => {
  const { retrieve, calls } = fakeRetrieve(CANVAS_TEXT);
  const result = await importFounderCanvas(
    { url: DOC_URL },
    { allowedHosts: ["lrnrai.com"], retrieve },
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, DOC_URL);
  assert.equal(calls[0].options.allowedHosts.includes("docs.google.com"), true);
  assert.equal(calls[0].options.allowedHosts.includes("notion.site"), true);
  assert.equal(calls[0].options.allowedHosts.includes("lrnrai.com"), true);
  assert.deepEqual(result.source, { url: DOC_URL, host: "docs.google.com", status: "fetched" });
  assert.equal(result.canvas.ready, true);
  assert.equal(result.founderInputs.cta, "Book the audit");

  const notion = fakeRetrieve(CANVAS_TEXT);
  const notionUrl = "https://notion.site/Founder-Canvas-abc123";
  const notionResult = await importFounderCanvas({ url: notionUrl }, { retrieve: notion.retrieve });
  assert.deepEqual(notionResult.source, { url: notionUrl, host: "notion.site", status: "fetched" });
  assert.equal(notionResult.canvas.ready, true);
});

test("a URL on a non-allowed host is rejected with a 422 InputError", async () => {
  const { retrieve, calls } = fakeRetrieve(CANVAS_TEXT);
  await assert.rejects(
    importFounderCanvas({ url: "https://evil.example.org/canvas" }, { retrieve }),
    (error) => error instanceof InputError &&
      error.status === 422 &&
      /^Canvas URL rejected: /.test(error.message),
  );
  assert.equal(calls.length, 0);

  await assert.rejects(
    importFounderCanvas({ url: "http://docs.google.com/document/d/abc123/edit" }, { retrieve }),
    (error) => error instanceof InputError && error.status === 422 && /Canvas URL rejected: /.test(error.message),
  );
  assert.equal(calls.length, 0);
});

test("missing both text and url is a 422 InputError", async () => {
  await assert.rejects(
    importFounderCanvas({}),
    (error) => error instanceof InputError &&
      error.status === 422 &&
      error.message === "Paste the canvas text or a public Google Doc or Notion page URL.",
  );
  await assert.rejects(
    importFounderCanvas({ text: "   " }),
    (error) => error instanceof InputError && error.status === 422,
  );
});

test("a retrieved page without a ready canvas returns null founderInputs instead of throwing", async () => {
  const { retrieve } = fakeRetrieve("Just a page with no canvas sections.");
  const result = await importFounderCanvas({ url: DOC_URL }, { retrieve });
  assert.equal(result.canvas.ok, false);
  assert.equal(result.canvas.ready, false);
  assert.equal(result.founderInputs, null);
  assert.deepEqual(result.source, { url: DOC_URL, host: "docs.google.com", status: "fetched" });
});

test("a blocked retrieval is a 422 InputError", async () => {
  const { retrieve } = fakeRetrieve("", { status: "blocked", reason: "The source returned HTTP 403." });
  await assert.rejects(
    importFounderCanvas({ url: DOC_URL }, { retrieve }),
    (error) => error instanceof InputError && error.status === 422,
  );
});

test("POST /api/canvas/import parses pasted text on the owner workspace and stays owner-only", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-canvas-"));
  const dbPath = join(folder, "workspace.sqlite");
  const origin = "http://127.0.0.1:4173";
  const publicOrigin = "https://beta.example.org";
  const owner = createApp({ dbPath, origin });
  const publicApp = createApp({ dbPath, origin: publicOrigin, publicOnly: true });
  t.after(async () => {
    publicApp.close();
    owner.close();
    await rm(folder, { recursive: true });
  });

  const post = (app, base, payload, requestOrigin = base) => app.fetch(new Request(base + "/api/canvas/import", {
    method: "POST",
    headers: { "content-type": "application/json", origin: requestOrigin },
    body: JSON.stringify(payload),
  }));

  assert.equal(CANVAS_CONNECTOR_HOSTS.includes("docs.google.com"), true);
  assert.equal(CANVAS_CONNECTOR_HOSTS.includes("notion.site"), true);

  const ok = await post(owner, origin, { text: CANVAS_TEXT });
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.equal(body.canvas.ready, true);
  assert.equal(body.source, null);
  assert.equal(body.founderInputs.cta, "Book the audit");

  const wrongOrigin = await post(owner, origin, { text: CANVAS_TEXT }, "http://127.0.0.1:9999");
  assert.equal(wrongOrigin.status, 403);

  const publicResponse = await post(publicApp, publicOrigin, { text: CANVAS_TEXT });
  assert.equal(publicResponse.status, 404);

  const badInput = await post(owner, origin, {});
  assert.equal(badInput.status, 422);
  const badBody = await badInput.json();
  assert.equal(badBody.error, "Paste the canvas text or a public Google Doc or Notion page URL.");
});
