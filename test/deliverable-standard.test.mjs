import assert from "node:assert/strict";
import { test } from "node:test";
import {
  auditDeliverableCopy,
  auditDeliverableModel,
  platformPreviewModel,
} from "../public/campaign.js";

test("the quality standard rejects slop in outward copy and accepts clean copy", () => {
  assert.deepEqual(auditDeliverableCopy("Harbor Line Dental reviews a $1,400+ estimate in writing before you book."), []);
  assert.ok(auditDeliverableCopy("**Pre-Dental Check.** Send your estimate.").length > 0);
  assert.ok(auditDeliverableCopy("Founder voice: Plain, warm, specific.").length > 0);
  assert.ok(auditDeliverableCopy("No public source excerpt was retrieved; keep proof limited to the founder-confirmed claim.").length > 0);
  assert.ok(auditDeliverableCopy("## Offer hypothesis").length > 0);
  assert.ok(auditDeliverableCopy("hash 598394ff572a380c3a44b2d6cbbb9e34bbed014b5797e2c1bd5743a096efb501").length > 0);
  assert.ok(auditDeliverableCopy("An em dash — in copy.").length > 0);
  assert.ok(auditDeliverableCopy("value is undefined").length > 0);
  // social-writing skill rules: no engagement bait, no stock openers
  assert.ok(auditDeliverableCopy("Comment YES below 👇").length > 0);
  assert.ok(auditDeliverableCopy("Agree?").length > 0);
  assert.ok(auditDeliverableCopy("Here's the part nobody warns you about").length > 0);
  assert.ok(auditDeliverableCopy("Humbled to announce our launch").length > 0);
});

test("a clean preview model passes the standard and a sloppy model is rejected", () => {
  const clean = platformPreviewModel({
    key: "x",
    assets: [{ kind: "social-x", content: { hook: "What I can stand behind", body: "Harbor Line Dental reviews a $1,400+ estimate in writing.", cta: "Request a written second look." } }],
  }, { product: "Harbor Line Dental" });
  assert.deepEqual(auditDeliverableModel(clean), []);

  const sloppy = platformPreviewModel({
    key: "instagram",
    assets: [
      { kind: "social-ig", content: { caption: "**Pre-Dental Check.** Send your estimate." } },
      { kind: "graphic", content: { svg: "<svg></svg>" } },
    ],
  }, { product: "Harbor Line Dental" });
  assert.ok(auditDeliverableModel(sloppy).length > 0);

  const long = platformPreviewModel({
    key: "x",
    assets: [{ kind: "social-x", content: { hook: "x".repeat(300), body: "", cta: "" } }],
  }, { product: "Harbor Line Dental" });
  assert.ok(auditDeliverableModel(long).some((message) => /280/.test(message)));

  assert.deepEqual(auditDeliverableModel(null), ["No deliverable model."]);
});
