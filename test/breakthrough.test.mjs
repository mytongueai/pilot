import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../server.mjs";

const ownerOrigin = "http://127.0.0.1:4173";

test("the pinch picker lists the stuck stages, persists a selection, and the breakthrough kit drafts a reply, follow-up, text and call script", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-breakthrough-"));
  const dbPath = join(folder, "workspace.sqlite");
  let app = createApp({ dbPath, origin: ownerOrigin });
  t.after(async () => { app.close(); await rm(folder, { recursive: true }); });

  const list = await app.fetch(new Request(ownerOrigin + "/api/pinches"));
  assert.equal(list.status, 200);
  const { pinches, selected } = await list.json();
  assert.equal(pinches.length, 15);
  assert.equal(selected, null);
  assert.equal(pinches[0].id, "blank-page");
  assert.match(pinches[0].label, /let anyone know/i);
  assert.ok(pinches.every((k) => typeof k.layer === "string" && k.layer.length > 0), "every pinch names its layer");
  assert.deepEqual([...new Set(pinches.map((k) => k.layer))], ["Getting out the door", "They see it", "They reply", "What you say", "Compounding"]);
  const scroll = pinches.find((k) => k.id === "they-scroll-past");
  assert.ok(scroll);
  assert.match(scroll.label, /scroll past/i);
  assert.ok(scroll.aim && scroll.gate);

  const pick = await app.fetch(new Request(ownerOrigin + "/api/pinches/select", {
    method: "POST",
    headers: { "content-type": "application/json", origin: ownerOrigin },
    body: JSON.stringify({ pinch: "they-scroll-past" }),
  }));
  assert.equal(pick.status, 200);
  assert.equal((await pick.json()).selected, "they-scroll-past");

  const bad = await app.fetch(new Request(ownerOrigin + "/api/pinches/select", {
    method: "POST",
    headers: { "content-type": "application/json", origin: ownerOrigin },
    body: JSON.stringify({ pinch: "make-me-viral" }),
  }));
  assert.equal(bad.status, 422);
  const after = await (await app.fetch(new Request(ownerOrigin + "/api/pinches"))).json();
  assert.equal(after.selected, "they-scroll-past");

  app.close();
  app = createApp({ dbPath, origin: ownerOrigin });
  const again = await (await app.fetch(new Request(ownerOrigin + "/api/pinches"))).json();
  assert.equal(again.selected, "they-scroll-past");

  const kitRes = await app.fetch(new Request(ownerOrigin + "/api/breakthrough-kit", {
    method: "POST",
    headers: { "content-type": "application/json", origin: ownerOrigin },
    body: JSON.stringify({
      pinch: "they-scroll-past",
      lead: { name: "Maya R.", product: "a CLI for Postgres backups", liveLink: "https://example.org/maya" },
      founder: { name: "Eric" },
      meeting: { slots: ["Fri 10:00 PT", "Mon 9:00 PT"] },
    }),
  }));
  assert.equal(kitRes.status, 200);
  const kit = await kitRes.json();
  assert.equal(kit.pinch.id, "they-scroll-past");
  assert.equal(kit.gate, scroll.gate);
  assert.match(kit.drafts.replyEmail.body, /Maya/);
  assert.match(kit.drafts.replyEmail.body, /Postgres backups/);
  assert.match(kit.drafts.replyEmail.body, /https:\/\/example\.org\/maya/);
  assert.match(kit.drafts.replyEmail.body, /Fri 10:00 PT/);
  assert.match(kit.drafts.replyEmail.body, /45 minutes/);
  assert.match(kit.drafts.followUpEmail.body, /Maya/);
  assert.ok(kit.drafts.textReminder.body.length < 200);
  assert.match(kit.drafts.callScript.body, /what did you ship/i);
  assert.equal(kit.meeting.source, "founder-slots");
  assert.match(kit.meeting.line, /Fri 10:00 PT/);

  const kitLink = await (await app.fetch(new Request(ownerOrigin + "/api/breakthrough-kit", {
    method: "POST",
    headers: { "content-type": "application/json", origin: ownerOrigin },
    body: JSON.stringify({ pinch: "replies-freeze", lead: { name: "Jonas", product: "an invoice tool" }, meeting: { link: "https://cal.example/eric" } }),
  }))).json();
  assert.equal(kitLink.meeting.source, "founder-link");
  assert.match(kitLink.meeting.line, /https:\/\/cal\.example\/eric/);

  const kitNone = await (await app.fetch(new Request(ownerOrigin + "/api/breakthrough-kit", {
    method: "POST",
    headers: { "content-type": "application/json", origin: ownerOrigin },
    body: JSON.stringify({ pinch: "signups-vanish", lead: { name: "Priya", product: "a docs search widget" } }),
  }))).json();
  assert.equal(kitNone.meeting.source, "ask-for-times");
  assert.match(kitNone.meeting.line, /two times/i);
  assert.doesNotMatch(kitNone.drafts.replyEmail.body, /https?:\/\//);

  const invalid = await app.fetch(new Request(ownerOrigin + "/api/breakthrough-kit", {
    method: "POST",
    headers: { "content-type": "application/json", origin: ownerOrigin },
    body: JSON.stringify({ pinch: "they-scroll-past", lead: {} }),
  }));
  assert.equal(invalid.status, 422);

  const publicApp = createApp({ dbPath, origin: "https://beta.example.org", publicOnly: true, betaIntake: true });
  const pub = await publicApp.fetch(new Request("https://beta.example.org/api/pinches"));
  assert.equal(pub.status, 404);
  publicApp.close();
});

test("the kit greets an email-named lead neutrally and never signs as The founder", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "growthlab-breakthrough-greet-"));
  const dbPath = join(folder, "workspace.sqlite");
  const app = createApp({ dbPath, origin: ownerOrigin });
  t.after(async () => { app.close(); await rm(folder, { recursive: true }); });
  const res = await app.fetch(new Request(ownerOrigin + "/api/breakthrough-kit", {
    method: "POST",
    headers: { "content-type": "application/json", origin: ownerOrigin },
    body: JSON.stringify({ pinch: "replies-freeze", lead: { name: "maya@acme.com", product: "a CLI" } }),
  }));
  assert.equal(res.status, 200);
  const kit = await res.json();
  assert.match(kit.drafts.replyEmail.body, /^Hey there,/);
  assert.match(kit.drafts.replyEmail.body, /Pilot$/);
  assert.doesNotMatch(kit.drafts.replyEmail.body, /maya@acme\.com|The founder/);
});
