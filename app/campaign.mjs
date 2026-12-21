// Additive v4.2 campaign board helpers. Owner-only and disabled by default.
// Everything here is deterministic and local: no model call, network request,
// publication, send, schedule, spend, or repository access occurs.

import { createHash, randomUUID } from "node:crypto";
import { InputError, text } from "./validation.mjs";
import {
  escapeXml,
  fitSvgText,
  svgTextElement,
  validateArticleContent,
} from "./execution.mjs";

export const CAMPAIGN_SCHEMA_VERSION = 1;
export const CAMPAIGN_ASSET_KINDS = Object.freeze([
  "social-x",
  "social-linkedin",
  "social-ig",
  "graphic",
  "carousel",
  "article",
]);
export const CAMPAIGN_WRITING_KINDS = Object.freeze([
  "social-x",
  "social-linkedin",
  "social-ig",
  "carousel",
  "article",
]);
export const CAMPAIGN_VISUAL_KINDS = Object.freeze(["graphic", "carousel"]);
export const CAMPAIGN_STAGE_KEYS = Object.freeze(["voice", "production", "editorial", "approval"]);
export const CAMPAIGN_LIMITS = Object.freeze({
  caption: 2200,
  voiceGuidance: 500,
  voiceExample: 2000,
  reason: 500,
  hook: 125,
  article: 20_000,
  slidesMin: 4,
  slidesMax: 6,
});

export function sha256Hex(value) {
  return createHash("sha256").update(value).digest("hex");
}

const clean = (value) => String(value ?? "").replace(/\s+/gu, " ").trim();
const clip = (value, max) => [...clean(value)].slice(0, max).join("");

export function voiceTone(guidance) {
  const value = clean(guidance).toLowerCase();
  if (/\b(direct|plain|concise|short|practical|straight|no fluff)\b/.test(value)) return "direct";
  if (/\b(warm|friendly|playful|curious|conversational|story|stories)\b/.test(value)) return "warm";
  return "standard";
}

export function voiceRevision({ version, guidance, example = null }) {
  return sha256Hex(JSON.stringify({
    voiceProfile: true,
    version,
    guidance,
    example: example ?? null,
    limitedContext: true,
  }));
}

export function validateVoiceInput(input = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new InputError("Send a JSON object for the voice profile.", 422);
  }
  if (typeof input.guidance !== "string") {
    throw new InputError("Enter the founder voice guidance.", 422);
  }
  const guidance = input.guidance.trim();
  if (guidance.length < 1 || guidance.length > CAMPAIGN_LIMITS.voiceGuidance) {
    throw new InputError(`Voice guidance must contain 1 to ${CAMPAIGN_LIMITS.voiceGuidance} characters.`, 422);
  }
  let example = null;
  if (input.example !== undefined && input.example !== null) {
    if (typeof input.example !== "string") {
      throw new InputError("Enter the optional voice example as text.", 422);
    }
    const trimmed = input.example.trim();
    if (trimmed.length > CAMPAIGN_LIMITS.voiceExample) {
      throw new InputError(`Voice example must be at most ${CAMPAIGN_LIMITS.voiceExample} characters.`, 422);
    }
    example = trimmed || null;
  }
  if (input.authorized !== undefined && input.authorized !== true) {
    throw new InputError("Confirm that you are authorized to use this voice guidance and optional example.", 422);
  }
  return { guidance, example, authorized: true };
}

export function validateCaptionContent(value) {
  const content = typeof value === "string" ? value.trim() : "";
  if (!content || content.length > CAMPAIGN_LIMITS.caption) {
    throw new InputError(`Caption text must contain 1 to ${CAMPAIGN_LIMITS.caption} characters.`, 422);
  }
  if (/<script|<iframe|\son[a-z]+\s*=|javascript:/i.test(content)) {
    throw new InputError("Caption text cannot include executable HTML or script-like markup.", 422);
  }
  return content;
}

export function validateBoardEditContent(kind, value) {
  if (kind === "social-ig" || kind === "carousel") return validateCaptionContent(value);
  if (kind === "article") return validateArticleContent(value);
  if (kind === "social-x" || kind === "social-linkedin") {
    if (typeof value !== "string") {
      throw new InputError("Enter the edited opening hook as text.", 422);
    }
    return text(value, "the opening hook", CAMPAIGN_LIMITS.hook);
  }
  throw new InputError("The graphic is rendered from the selected style and cannot be edited as text.", 422);
}

// Outward-facing copy must be deterministic, local and audience-safe: strip raw
// URLs before text reaches a rendered asset, and never reuse the internal
// strategy concept title or hidden voice guidance as public copy.
function outwardText(value, max = 260) {
  const stripped = clean(value)
    .replace(/\*\*|__/gu, "")
    .replace(/(^|\s)#{1,6}\s+/gu, "$1")
    .replace(/\(?\s*https?:\/\/[^\s)]+\s*\)?/giu, " ")
    .replace(/\(\s*\)/gu, " ")
    .replace(/\s+([.,;:])/gu, "$1")
    .replace(/\s+/gu, " ")
    .trim();
  return clip(stripped, max);
}

function firstSentence(value) {
  const source = clean(value);
  if (!source) return "";
  const match = source.match(/^.*?[.!?](?=\s|$)/u);
  return (match ? match[0] : source).trim();
}

export function campaignHeadline({ strategy, concept, socialHook = null }) {
  const brand = strategy?.profileSnapshot ?? {};
  const internal = clean(concept?.title ?? "").toLowerCase();
  const hook = outwardText(socialHook, 140);
  if (hook && hook.toLowerCase() !== internal) return hook;
  const claim = outwardText(brand.source?.claim ?? "", 140);
  if (claim && claim.toLowerCase() !== internal) return claim;
  return clip(brand.product ?? "Founder launch", 140);
}

// True when the offer already states the exact call to action as its own sentence
// (optionally after a "Next step:" label, any case, with or without its final period).
// A longer sentence that merely starts with the CTA words is not the CTA.
function offerStatesCta(offer, cta) {
  const wanted = clean(cta).toLowerCase().replace(/[.!?]+$/u, "");
  if (!wanted) return false;
  const escaped = wanted.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const pattern = new RegExp(`(?:^|[.!?:;]\\s)${escaped}(?:[.!?](?=\\s|$)|$)`, "u");
  return pattern.test(clean(offer).toLowerCase());
}

export function buildInstagramCaption({ strategy, concept, voice, socialHook = null }) {
  const brand = strategy.profileSnapshot ?? {};
  const headline = campaignHeadline({ strategy, concept, socialHook });
  const claim = outwardText(brand.source?.claim ?? "", 240);
  const offer = outwardText(concept?.offer ?? strategy.founderInputs?.offer ?? claim, 240);
  const cta = outwardText(concept?.cta ?? strategy.founderInputs?.cta ?? "Request access.", 120);
  const audience = outwardText(brand.audience ?? "founders", 140);
  const tone = voiceTone(voice?.guidance);
  const closing = offerStatesCta(offer, cta) ? null : cta;
  const lines = tone === "direct"
    ? [headline, offer, closing]
    : tone === "warm"
      ? [`A note for ${audience}: ${headline}`, offer, claim && claim !== offer ? claim : null, closing]
      : [headline, claim && claim !== offer ? claim : null, offer, closing];
  return [...new Set(lines.filter(Boolean))].join("\n\n");
}

export function buildCarouselCaption({ strategy, concept, voice, socialHook = null }) {
  const headline = campaignHeadline({ strategy, concept, socialHook });
  const offer = outwardText(concept?.offer ?? strategy.founderInputs?.offer ?? strategy.profileSnapshot?.source?.claim ?? "", 240);
  const cta = outwardText(concept?.cta ?? strategy.founderInputs?.cta ?? "Request access.", 120);
  const tone = voiceTone(voice?.guidance);
  const alreadyStated = offerStatesCta(offer, cta);
  const lines = tone === "direct"
    ? [headline, offer, alreadyStated ? "Swipe for the short version." : `${cta} Swipe for the short version.`]
    : tone === "warm"
      ? [headline, offer, alreadyStated ? null : cta, "Swipe through the short version."]
      : [headline, offer, alreadyStated ? null : cta, "Swipe through the slides."];
  return [...new Set(lines.filter(Boolean))].join("\n\n");
}

function slideGeometry(layout, { cover = false } = {}) {
  const headingY = cover ? 300 : 280;
  const bodyY = cover ? 660 : 560;
  if (layout === "modular-evidence-grid") {
    return {
      eyebrow: { x: 96, y: 140, width: 888, anchor: "start", maxLines: 1 },
      heading: { x: 96, y: headingY, width: 888, maxLines: cover ? 4 : 3 },
      body: { x: 96, y: bodyY, width: 888, maxLines: cover ? 4 : 6 },
      cta: { x: 96, y: 880, width: 888, maxLines: 1 },
      footer: { x: 96, y: 984, width: 888, anchor: "start", maxLines: 1 },
      rules: (accent) => [
        `  <path d="M96 184 H984" stroke="${accent}" stroke-width="8"/>`,
        `  <path d="M96 812 H984" stroke="${accent}" stroke-width="4"/>`,
      ],
    };
  }
  if (layout === "split-panel-field-notes") {
    return {
      eyebrow: { x: 984, y: 140, width: 888, anchor: "end", maxLines: 1 },
      heading: { x: 96, y: headingY, width: 640, maxLines: cover ? 5 : 3 },
      body: { x: 96, y: bodyY, width: 640, maxLines: cover ? 4 : 6 },
      cta: { x: 96, y: 880, width: 640, maxLines: 1 },
      footer: { x: 96, y: 984, width: 888, anchor: "start", maxLines: 1 },
      rules: (accent) => [
        `  <path d="M96 184 H984" stroke="${accent}" stroke-width="4"/>`,
        `  <rect x="784" y="204" width="200" height="640" fill="none" stroke="${accent}" stroke-width="4"/>`,
      ],
    };
  }
  return {
    eyebrow: { x: 96, y: 140, width: 888, anchor: "start", maxLines: 1 },
    heading: { x: 96, y: headingY, width: 888, maxLines: cover ? 4 : 3 },
    body: { x: 96, y: bodyY, width: 888, maxLines: cover ? 4 : 6 },
    cta: { x: 96, y: 880, width: 888, maxLines: 1 },
    footer: { x: 96, y: 984, width: 888, anchor: "start", maxLines: 1 },
    rules: (accent) => [`  <path d="M96 184 H984" stroke="${accent}" stroke-width="12"/>`],
  };
}

function buildCampaignSvg({
  palette, typography, layout, eyebrow, heading, body, cta = "", footer = "",
  cover = false, titleId = "gl-slide-title", descId = "gl-slide-desc", title, description,
}) {
  const familyName = String(typography?.family ?? "");
  const family = /mono/i.test(familyName) ? "monospace" : /serif/i.test(familyName) ? "serif" : "sans-serif";
  const scale = typography?.scale ?? {};
  const baseHeadline = Number.isFinite(scale.headline) ? scale.headline : 36;
  const baseBody = Number.isFinite(scale.body) ? scale.body : 16;
  const baseMeta = Number.isFinite(scale.meta) ? scale.meta : 12;
  const headingSize = Math.round(baseHeadline * (cover ? 2.1 : 1.5));
  const bodySize = Math.round(baseBody * 1.7);
  const metaSize = Math.round(baseMeta * 1.5);
  const ctaSize = Math.round(baseBody * 1.6);
  const geometry = slideGeometry(layout, { cover });
  const textLines = [];
  const push = (value, block, { fill, weight = 400, size, minSize = 16 }) => {
    if (!value || !block) return;
    const fitted = fitSvgText(value, {
      width: block.width,
      size,
      minSize,
      maxLines: block.maxLines,
      family,
    });
    fitted.lines.forEach((line, lineIndex) => {
      textLines.push(svgTextElement({
        x: block.x,
        y: block.y + lineIndex * fitted.lineHeight,
        anchor: block.anchor,
        family,
        size: fitted.fontSize,
        weight,
        fill,
        text: line,
      }));
    });
  };
  push(eyebrow, geometry.eyebrow, { fill: palette.accent, weight: 700, size: metaSize, minSize: 12 });
  push(heading, geometry.heading, { fill: palette.foreground, weight: 700, size: headingSize, minSize: cover ? 44 : 34 });
  push(body, geometry.body, { fill: palette.foreground, size: bodySize, minSize: 18 });
  push(cta, geometry.cta, { fill: palette.accent, weight: 700, size: ctaSize, minSize: 18 });
  push(footer, geometry.footer, { fill: palette.accent, weight: 700, size: metaSize, minSize: 12 });

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1080" viewBox="0 0 1080 1080" role="img" aria-labelledby="${titleId} ${descId}">`,
    `  <title id="${titleId}">${escapeXml(title)}</title>`,
    `  <desc id="${descId}">${escapeXml(description)}</desc>`,
    `  <rect width="1080" height="1080" fill="${palette.background}"/>`,
    `  <rect x="48" y="48" width="984" height="984" fill="none" stroke="${palette.accent}" stroke-width="8"/>`,
    ...geometry.rules(palette.accent),
    ...textLines,
    `</svg>`,
  ].join("\n");
}

export function buildInstagramGraphic({ strategy, concept, creativeOption, socialHook = null }) {
  const brand = strategy.profileSnapshot ?? {};
  const product = clip(brand.product ?? "Pilot", 80);
  const headline = campaignHeadline({ strategy, concept, socialHook });
  const claim = outwardText(brand.source?.claim ?? "", 260);
  const offer = outwardText(concept?.offer ?? strategy.founderInputs?.offer ?? claim, 260);
  const cta = outwardText(concept?.cta ?? strategy.founderInputs?.cta ?? "Request access.", 120);
  const body = claim && claim !== headline ? claim : (offer || claim);
  return buildCampaignSvg({
    palette: creativeOption.palette,
    typography: creativeOption.typography,
    layout: creativeOption.layout,
    eyebrow: product,
    heading: headline,
    body,
    cta,
    footer: "",
    cover: true,
    titleId: "gl-graphic-title",
    descId: "gl-graphic-desc",
    title: `${product}: ${headline}`,
    description: `Original 1080x1080 Instagram graphic for ${product}.`,
  });
}

export function buildCarousel({ strategy, concept, creativeOption, voice, socialHook = null }) {
  const brand = strategy.profileSnapshot ?? {};
  const product = clip(brand.product ?? "Pilot", 80);
  const headline = campaignHeadline({ strategy, concept, socialHook });
  const claim = outwardText(brand.source?.claim ?? "", 260);
  const offer = outwardText(concept?.offer ?? strategy.founderInputs?.offer ?? claim, 260);
  const cta = outwardText(concept?.cta ?? strategy.founderInputs?.cta ?? "Request access.", 120);
  const audience = outwardText(brand.audience ?? "Founders", 180);
  const pain = outwardText(
    firstSentence(strategy.founderInputs?.note ?? "") || (concept?.founderNote ?? ""),
    220,
  ) || audience;
  const sources = [...new Set(concept?.sourceRefs ?? [])];
  const hosts = sources.map((url) => {
    try {
      return new URL(url).host;
    } catch {
      return "public source";
    }
  });
  const evidence = sources.length
    ? `Public source context: ${hosts.join(", ")}. No traction or outcome is claimed.`
    : "Founder-confirmed claim only; no public source was retrieved. No traction or outcome is claimed.";
  const coverBody = claim && claim !== headline ? claim : (offer || claim);
  const specs = [
    { title: "Cover", eyebrow: product, heading: headline, body: coverBody, cta, cover: true },
    { title: "Bottleneck", eyebrow: "Bottleneck", heading: pain, body: audience, cta: "" },
    { title: "Offer", eyebrow: "Offer", heading: offer || claim, body: claim && claim !== offer ? claim : audience, cta: "" },
    { title: "Evidence", eyebrow: "Evidence", heading: "What is verified", body: evidence, cta: "" },
    { title: "Next step", eyebrow: "Next step", heading: cta, body: audience, cta: "" },
  ];
  const total = specs.length;
  const slides = specs.map((spec, index) => {
    const svg = buildCampaignSvg({
      palette: creativeOption.palette,
      typography: creativeOption.typography,
      layout: creativeOption.layout,
      eyebrow: spec.eyebrow,
      heading: spec.heading,
      body: spec.body,
      cta: spec.cta,
      footer: `${index + 1} / ${total}`,
      cover: spec.cover === true,
      titleId: "gl-slide-title",
      descId: "gl-slide-desc",
      title: `${product}: ${spec.heading}`,
      description: `Original carousel slide ${index + 1} of ${total} for ${product}.`,
    });
    return {
      id: randomUUID(),
      title: spec.title,
      svg,
      contentHash: sha256Hex(Buffer.from(svg, "utf8")),
    };
  });
  return {
    caption: buildCarouselCaption({ strategy, concept, voice, socialHook }),
    slides,
  };
}

export function boardAssetRevision({
  kind,
  contentHash,
  strategyRevision,
  voiceRevision: voice = null,
  creativeRevision = null,
  variantRevision = null,
}) {
  const writing = CAMPAIGN_WRITING_KINDS.includes(kind);
  const visual = CAMPAIGN_VISUAL_KINDS.includes(kind);
  return sha256Hex(JSON.stringify({
    boardAsset: true,
    kind,
    contentHash,
    strategyRevision,
    voiceRevision: writing ? (voice ?? null) : null,
    creativeRevision: visual ? (creativeRevision ?? null) : null,
    variantRevision: kind === "social-x" || kind === "social-linkedin" ? (variantRevision ?? null) : null,
  }));
}

export function boardPackageRevision({ strategyRevision, creativeRevision, voiceRevision: voice = null, artifacts = [] }) {
  return sha256Hex(JSON.stringify({
    boardPackage: true,
    strategyRevision,
    creativeRevision: creativeRevision ?? null,
    voiceRevision: voice ?? null,
    artifacts: artifacts.map((artifact) => [
      artifact.kind,
      artifact.id,
      artifact.version,
      artifact.revision,
      artifact.contentHash,
    ]),
  }));
}
