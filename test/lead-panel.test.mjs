import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../server.mjs";
import { kitRequestFromLead } from "../public/lead-kit.js";

const ownerOrigin = "http://127.0.0.1:4173";
const betaOrigin = "https://beta.example.org";

async function request(app, origin, path, method = "GET", data) {
  return app.fetch(new Request(origin + path, {
    method,
    headers: data === undefined ? {} : { "content-type": "application/json", origin },
    body: data === undefined ? undefined : JSON.stringify(data),
  }));
}

test("the owner leads page serves the list and detail panel with a kit button, and the payload the button sends is accepted by the kit route", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-lead-panel-"));
  const dbPath = join(folder, "workspace.sqlite");
  const owner = createApp({ dbPath, origin: ownerOrigin, betaOrigin });
  const pub = createApp({ dbPath, origin: betaOrigin, publicOnly: true, betaIntake: true });
  t.after(async () => { pub.close(); owner.close(); await rm(folder, { recursive: true }); });

  const page = await request(owner, ownerOrigin, "/leads");
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-type") ?? "", /^text\/html/);
  const html = await page.text();
  assert.match(html, /id="lead-list"/);
  assert.match(html, /id="lead-detail"/);
  assert.match(html, /id="draft-reply"/);
  assert.match(html, /id="kit-output"/);
  assert.match(html, /src="\/leads\.js"/);
  assert.match(html, /href="\/leads\.css"/);
  assert.doesNotMatch(html, /\sstyle=/i);

  for (const asset of ["/leads.js", "/lead-kit.js", "/leads.css"]) {
    const res = await request(owner, ownerOrigin, asset);
    assert.equal(res.status, 200, asset + " is served to the owner");
  }
  const js = await (await request(owner, ownerOrigin, "/leads.js")).text();
  assert.match(js, /\/api\/leads\/queue/);
  assert.match(js, /\/api\/breakthrough-kit/);
  assert.match(js, /\/api\/pinches/);

  for (const path of ["/leads", "/leads.js", "/lead-kit.js", "/leads.css", "/api/leads", "/api/leads/queue"]) {
    const res = await request(pub, betaOrigin, path);
    assert.equal(res.status, 404, path + " stays owner-only");
  }

  await request(owner, ownerOrigin, "/api/pinches/select", "POST", { pinch: "they-scroll-past" });
  const lead = await (await request(owner, ownerOrigin, "/api/leads", "POST", {
    name: "Maya R.", source: "reply", note: "Shipped a CLI for Postgres backups",
    nextAction: "Reply and book the sprint", nextActionAt: "2026-12-18T17:00:00.000Z",
  })).json();
  await request(owner, ownerOrigin, `/api/leads/${lead.id}/events`, "POST", { type: "reply", detail: "how much?" });
  const detail = await (await request(owner, ownerOrigin, `/api/leads/${lead.id}`)).json();
  const pinches = await (await request(owner, ownerOrigin, "/api/pinches")).json();

  const payload = kitRequestFromLead(detail, { pinch: pinches.selected, founderName: "Eric" });
  assert.deepEqual(payload, {
    pinch: "they-scroll-past",
    lead: { name: "Maya R.", product: "Shipped a CLI for Postgres backups", liveLink: "" },
    founder: { name: "Eric" },
    meeting: { slots: [] },
  });
  const kitRes = await request(owner, ownerOrigin, "/api/breakthrough-kit", "POST", payload);
  assert.equal(kitRes.status, 200);
  const kit = await kitRes.json();
  assert.equal(kit.pinch.id, "they-scroll-past");
  assert.match(kit.drafts.replyEmail.body, /Maya/);
  assert.match(kit.drafts.replyEmail.body, /Postgres backups/);
  assert.equal(kit.meeting.source, "ask-for-times");

  const fallback = kitRequestFromLead({ name: "Jonas", note: "" }, { pinch: "replies-freeze", founderName: "" });
  assert.equal(fallback.lead.product, "what you shipped");
  assert.equal(fallback.founder.name, "");
  assert.equal(fallback.pinch, "replies-freeze");
});
