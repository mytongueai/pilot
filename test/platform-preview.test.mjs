import assert from "node:assert/strict";
import { test } from "node:test";
import { platformPreviewModel } from "../public/campaign.js";

const group = (key, assets) => ({ key, label: key, assets, status: "passed" });
const product = "Harbor Line Dental";

test("the X and LinkedIn previews read like native posts, with handle, initials and character count", () => {
  const x = platformPreviewModel(group("x", [{
    kind: "social-x",
    content: { hook: "What I can stand behind", body: "Harbor Line Dental reviews a $1,400+ estimate.", cta: "Request a written second look." },
  }]), { product });
  assert.equal(x.kind, "x");
  assert.equal(x.name, product);
  assert.equal(x.initials, "HL");
  assert.equal(x.handle, "@harborlinedental");
  assert.match(x.text, /What I can stand behind/);
  assert.match(x.text, /Harbor Line Dental reviews/);
  assert.equal(x.cta, "Request a written second look.");
  assert.equal(x.charCount, [..."What I can stand behind\n\nHarbor Line Dental reviews a $1,400+ estimate.\n\nRequest a written second look."].length);
  assert.equal(x.previewLabel, "Preview · not published");

  const li = platformPreviewModel(group("linkedin", [{
    kind: "social-linkedin",
    content: { hook: "What I can stand behind", body: "Harbor Line Dental reviews a $1,400+ estimate.", cta: "Request a written second look." },
  }]), { product });
  assert.equal(li.kind, "linkedin");
  assert.equal(li.headline, "Founder post · 1st");
  assert.match(li.text, /Harbor Line Dental reviews/);
});

test("the Instagram, carousel and blog previews carry media, slides and a title", () => {
  const svg = "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 10 10\"><rect width=\"10\" height=\"10\"/></svg>";
  const ig = platformPreviewModel(group("instagram", [
    { kind: "social-ig", content: { caption: "What I can stand behind" } },
    { kind: "graphic", content: { svg } },
  ]), { product });
  assert.equal(ig.kind, "instagram");
  assert.equal(ig.username, "harborlinedental");
  assert.equal(ig.caption, "What I can stand behind");
  assert.equal(ig.media, svg);

  const carousel = platformPreviewModel(group("carousel", [{
    kind: "carousel",
    content: { caption: "Carousel caption", slides: [{ svg, title: "Cover" }, { svg, title: "Bottleneck" }] },
  }]), { product, slideIndex: 1 });
  assert.equal(carousel.kind, "carousel");
  assert.equal(carousel.slides.length, 2);
  assert.equal(carousel.index, 1);
  assert.equal(carousel.slideTitle, "Bottleneck");
  assert.equal(platformPreviewModel(group("carousel", [{ kind: "carousel", content: { slides: [{ svg }] } }]), { product, slideIndex: 9 }).index, 0);

  const blog = platformPreviewModel(group("blog", [{ kind: "article", content: { article: "# Proof-led invitation\n\nBody text here." } }]), { product });
  assert.equal(blog.kind, "blog");
  assert.equal(blog.title, "Proof-led invitation");
  assert.match(blog.body, /Body text here/);
  assert.equal(blog.previewLabel, "Preview · not published");
});

test("a missing deliverable returns a null model rather than inventing a preview", () => {
  assert.equal(platformPreviewModel(group("x", []), { product }), null);
  assert.equal(platformPreviewModel(null, { product }), null);
});
