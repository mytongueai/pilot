import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { extractDocument, normalizeSourceItem } from "../app/sources.mjs";

const quickstart = "https://docs.fireworks.ai/nexus/quickstart";
const meaningful = "Connect Nexus to Claude Code, ChatGPT, or another AI tool you already use, in a few minutes.";

const visibleHtml = `<!doctype html>
<html><head><title>Nexus quickstart</title>
<meta name="description" content="${meaningful}">
</head><body>
<nav>Docs pricing sign in</nav>
<header>Fireworks documentation</header>
<main><article>
<header><h1>Nexus quickstart</h1><p>${meaningful}</p></header>
<p>Choose a supported client, install Nexus, and verify the connection.</p>
</article></main>
<section>
<p>Fetch the complete documentation index at: /llms.txt</p>
<p>Use this file to discover all available pages before exploring further.</p>
</section>
<footer><p>Was this page helpful?</p></footer>
</body></html>`;

test("extractDocument preserves a meaningful paragraph in a primary-content header and skips page chrome", () => {
  const result = extractDocument(visibleHtml, "text/html; charset=utf-8");

  assert.equal(result.title, "Nexus quickstart");
  assert.equal(result.excerptSource, "visible-primary-content");
  assert.equal(result.excerptLabel, "Visible primary page text (untrusted text)");
  assert.match(result.excerpt, new RegExp(meaningful));
  assert.match(result.excerpt, /Choose a supported client, install Nexus, and verify the connection\./);
  assert.doesNotMatch(result.excerpt, /llms\.txt|discover all available pages|Was this page helpful|Docs pricing sign in|Fireworks documentation/i);
});

test("an absent primary paragraph can fall back only to the explicit publisher meta description, clearly labeled", () => {
  const html = visibleHtml
    .replace(`<header><h1>Nexus quickstart</h1><p>${meaningful}</p></header>`, "<header><h1>Nexus quickstart</h1></header>")
    .replace("<p>Choose a supported client, install Nexus, and verify the connection.</p>", "");
  const result = extractDocument(html, "text/html; charset=utf-8");

  assert.equal(result.excerptSource, "publisher-meta-description");
  assert.equal(result.excerptLabel, "Publisher-provided meta description (untrusted text)");
  assert.equal(result.excerpt, meaningful);
  assert.doesNotMatch(result.excerpt, /llms\.txt|discover all available pages|Was this page helpful/i);

  const source = { url: quickstart, host: "docs.fireworks.ai" };
  const fetched = {
    status: "fetched",
    title: result.title,
    excerpt: result.excerpt,
    excerptSource: result.excerptSource,
    excerptLabel: result.excerptLabel,
    receipt: {
      url: quickstart,
      fetchedAt: "2026-12-17T00:00:00.000Z",
      httpStatus: 200,
      contentType: "text/html; charset=utf-8",
      bytes: 1234,
      contentHash: createHash("sha256").update("1234").digest("hex"),
    },
  };
  const normalized = normalizeSourceItem(source, fetched);

  assert.equal(normalized.status, "fetched");
  assert.equal(normalized.excerptSource, "publisher-meta-description");
  assert.equal(normalized.excerptLabel, "Publisher-provided meta description (untrusted text)");
  assert.equal(normalized.label, "Source-verified excerpt (untrusted text)");
  assert.equal(normalized.excerpt, meaningful);
});
