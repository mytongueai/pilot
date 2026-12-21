import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCarouselCaption, buildInstagramCaption } from "../app/campaign.mjs";
import { buildArticle } from "../app/execution.mjs";

const strategy = {
  profileSnapshot: {
    product: "Harbor Line Dental",
    audience: "adults holding a big dental estimate",
    voice: "Plain, warm, specific",
    source: { claim: "Harbor Line Dental reviews a $1,400+ treatment estimate line by line in writing before you book (synthetic)." },
  },
  founderInputs: {
    note: "The biggest leak is not lead volume; it is unscheduled treatment already sitting in the practice's estimates. Second sentence stays out.",
    offer: "**Pre-Dental Check.** Send your estimate. In 72 hrs: a one-page brief. Next step: Request a written second look.",
    cta: "Request a written second look.",
  },
};

const concept = {
  title: "Proof-led invitation",
  hook: "What I can stand behind: Harbor Line Dental reviews a $1,400+ treatment estimate line by line in wri",
  founderNote: "What I can stand behind: Harbor Line Dental reviews a $1,400+ treatment estimate line by line in writing before you book (synthetic). No public source excerpt was retrieved; keep proof limited to the founder-confirmed claim. For adults holding a big dental estimate, the problem to test is The biggest leak is not lead volume; it is unscheduled treatment already sitting in the practice's estimates.",
  offer: "**Pre-Dental Check.** Send your estimate. In 72 hrs: a one-page brief. Next step: Request a written second look.",
  cta: "Request a written second look.",
  sourceRefs: [],
};

test("outward captions strip markdown from the offer", () => {
  const ig = buildInstagramCaption({ strategy, concept, voice: { guidance: "Plain, warm, specific" } });
  assert.ok(!ig.includes("**"), ig);
  assert.match(ig, /Pre-Dental Check\./);
  const carousel = buildCarouselCaption({ strategy, concept, voice: { guidance: "Plain, warm, specific" } });
  assert.ok(!carousel.includes("**"), carousel);
});

test("the article reads as outward copy without internal notes or the internal concept title", () => {
  const article = buildArticle({ strategy, concept });
  assert.ok(!article.includes("**"), article);
  assert.ok(!/Founder voice/i.test(article), article);
  assert.ok(!/No public source excerpt/i.test(article), article);
  assert.ok(!/Offer hypothesis/i.test(article), article);
  assert.ok(!/Evidence and boundaries/i.test(article), article);
  assert.ok(!/Proof-led invitation/.test(article), article);
  assert.match(article, /^# What I can stand behind/m);
  assert.match(article, /## The offer/);
  assert.match(article, /## Next step/);
  assert.match(article, /Request a written second look\./);
});
