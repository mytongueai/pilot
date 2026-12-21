// Additive Execution Swarm helpers. The feature is owner-only and disabled by
// default. These helpers are deterministic and local: no model call, network
// request, publication, deployment, paid spend, or repository access occurs.

import { createHash, randomUUID } from "node:crypto";
import { InputError } from "./validation.mjs";

export const EXECUTION_SCHEMA_VERSION = 1;
export const EXECUTION_TASK_LIMITS = Object.freeze({
  article: 20_000,
  feedback: 500,
  reason: 500,
});

const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const PRESETS = Object.freeze({
  editorial: Object.freeze({ background: "#fff8ed", foreground: "#171310", accent: "#b34000" }),
  signal: Object.freeze({ background: "#101318", foreground: "#f3f6fa", accent: "#f25c05" }),
  field: Object.freeze({ background: "#f7f8f4", foreground: "#17251f", accent: "#2563eb" }),
});
const DIRECTION_TEMPLATES = Object.freeze([
  Object.freeze({
    key: "editorial-ledger",
    name: "Editorial Ledger",
    layout: "single-column-ledger",
    typography: Object.freeze({ family: "Georgia-led serif stack", scale: Object.freeze({ headline: 36, body: 16, meta: 12 }) }),
    motif: "underlined evidence route",
    rationale: "A calm editorial column puts the founder claim and source trail before decoration.",
  }),
  Object.freeze({
    key: "signal-grid",
    name: "Signal Grid",
    layout: "modular-evidence-grid",
    typography: Object.freeze({ family: "system geometric grotesk stack", scale: Object.freeze({ headline: 32, body: 15, meta: 11 }) }),
    motif: "active route connector",
    rationale: "A compact grid separates buyer, offer and evidence so the single test variable stays visible.",
  }),
  Object.freeze({
    key: "field-contrast",
    name: "Field Contrast",
    layout: "split-panel-field-notes",
    typography: Object.freeze({ family: "system monospace stack", scale: Object.freeze({ headline: 30, body: 15, meta: 12 }) }),
    motif: "ticket-stub boundary",
    rationale: "A split panel contrasts the bottleneck and next action without implying measured traction.",
  }),
]);

const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const clean = (value) => String(value ?? "").replace(/\s+/gu, " ").trim();
const clip = (value, max) => [...clean(value)].slice(0, max).join("");

function srgbChannel(value) {
  const channel = value / 255;
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(color) {
  const value = color.toLowerCase();
  return 0.2126 * srgbChannel(Number.parseInt(value.slice(1, 3), 16)) +
    0.7152 * srgbChannel(Number.parseInt(value.slice(3, 5), 16)) +
    0.0722 * srgbChannel(Number.parseInt(value.slice(5, 7), 16));
}

export function contrastRatio(foreground, background) {
  const first = relativeLuminance(foreground);
  const second = relativeLuminance(background);
  const lighter = Math.max(first, second);
  const darker = Math.min(first, second);
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
}

function measuredContrast(palette) {
  const foregroundOnBackground = contrastRatio(palette.foreground, palette.background);
  const accentOnBackground = contrastRatio(palette.accent, palette.background);
  return {
    foregroundOnBackground: { ratio: foregroundOnBackground, passes: foregroundOnBackground >= 4.5 },
    accentOnBackground: { ratio: accentOnBackground, passes: accentOnBackground >= 3 },
    method: "WCAG 2.x relative-luminance contrast ratio",
  };
}

export function validatePaletteInput(input = {}) {
  const preset = input.preset === undefined || input.preset === null || input.preset === ""
    ? null
    : clean(input.preset).toLowerCase();
  if (preset && !PRESETS[preset]) throw new InputError("Choose a supported creative preset.", 422);
  const rawColors = input.colors ?? null;
  if (rawColors != null) {
    if (preset) throw new InputError("Choose either a preset or custom colors, not both.", 422);
    if (!rawColors || typeof rawColors !== "object" || Array.isArray(rawColors)) {
      throw new InputError("Send custom colors as an object.", 422);
    }
    const palette = {};
    for (const key of ["background", "foreground", "accent"]) {
      const value = rawColors[key];
      if (typeof value !== "string" || !HEX_COLOR.test(value.trim())) {
        throw new InputError(`${key} must be a strict six-digit hex color such as #fff8ed.`, 422);
      }
      palette[key] = value.trim().toLowerCase();
    }
    if (new Set(Object.values(palette)).size !== 3) {
      throw new InputError("Custom background, foreground and accent colors must differ.", 422);
    }
    if (contrastRatio(palette.foreground, palette.background) < 4.5) {
      throw new InputError("Custom foreground/background colors must measure at least 4.5:1 contrast.", 422);
    }
    return { preset: null, palette };
  }
  return { preset: preset ?? "editorial", palette: null };
}

const PRESET_ORDER = Object.freeze(["editorial", "signal", "field"]);

export function buildCreativeGeneration({ strategy, concept, preset = "editorial", customPalette = null, parentGenerationId = null, feedback = null }) {
  const generationId = randomUUID();
  const createdAt = new Date().toISOString();
  const requestedPreset = customPalette ? (preset ?? "editorial") : preset;
  const presetOrder = [
    requestedPreset,
    ...PRESET_ORDER.filter((key) => key !== requestedPreset),
  ];
  const templates = presetOrder.map((key) => DIRECTION_TEMPLATES[PRESET_ORDER.indexOf(key)]);
  const paletteOrder = customPalette
    ? [customPalette, ...presetOrder.slice(1).map((key) => PRESETS[key])]
    : presetOrder.map((key) => PRESETS[key]);
  const options = templates.map((template, index) => {
    const palette = paletteOrder[index % paletteOrder.length];
    const optionId = `creative_${randomUUID()}`;
    return {
      id: optionId,
      generationId,
      templateKey: template.key,
      name: template.name,
      palette: { ...palette },
      typography: JSON.parse(JSON.stringify(template.typography)),
      layout: template.layout,
      motif: template.motif,
      rationale: template.rationale,
      preview: {
        kind: "template",
        label: "Template preview",
        headline: clip(`${strategy.profileSnapshot?.product ?? "Founder campaign"}: ${concept?.title ?? "Founder campaign"}`, 100),
        audienceLine: clip(strategy.profileSnapshot?.audience ?? "Founders", 120),
        offerLine: clip(concept?.offer ?? strategy.founderInputs?.offer ?? strategy.profileSnapshot?.source?.claim ?? "", 180),
        cta: clip(concept?.cta ?? strategy.founderInputs?.cta ?? "Request access.", 80),
        sourceRefs: [...(concept?.sourceRefs ?? [])],
      },
      contrast: measuredContrast(palette),
      sourceRefs: [...(concept?.sourceRefs ?? [])],
      createdAt,
    };
  });
  if (new Set(options.map((option) => option.layout)).size !== 3 ||
    new Set(options.map((option) => option.typography.family)).size !== 3 ||
    new Set(options.map((option) => JSON.stringify(option.palette))).size !== 3) {
    throw new InputError("The three creative directions are not sufficiently distinct.", 500);
  }
  return {
    id: generationId,
    generationId,
    revision: digest({ generationId, options: options.map((option) => [option.id, option.palette, option.layout, option.typography.family]) }),
    parentGenerationId,
    feedback,
    createdAt,
    options,
  };
}

export function buildChallengeView(strategy) {
  const sources = strategy.sources ?? {};
  const concepts = strategy.artifacts?.concepts ?? [];
  const offer = strategy.artifacts?.offerConversion?.offer ?? {};
  const measurement = strategy.artifacts?.measurementPlan ?? {};
  const fetched = (sources.items ?? []).filter((item) => item.status === "fetched");
  const timing = fetched.filter((item) => /launch|deadline|date|december|timeline|now/i.test(`${item.title ?? ""} ${item.excerpt ?? ""}`));
  return {
    schemaVersion: EXECUTION_SCHEMA_VERSION,
    independent: true,
    deterministic: true,
    evidenceClass: "independent-criteria-check",
    label: "Independent criteria challenge",
    sourceCoverage: {
      observed: {
        total: sources.total ?? 0,
        fetched: sources.fetched ?? 0,
        skipped: sources.skipped ?? 0,
        blocked: sources.blocked ?? 0,
      },
      coverageRatio: sources.coverageRatio ?? null,
      limitation: "Observed coverage counts requested public sources only; it does not prove buyer demand.",
    },
    offerEvidence: {
      status: offer.evidenceClass ?? "unknown",
      basis: offer.basis ?? "unknown",
      limitation: "An offer hypothesis or founder input is not independent buyer evidence.",
    },
    missingBuyerEvidence: true,
    concepts: concepts.map((concept) => ({
      conceptId: concept.id,
      title: concept.title,
      buyer: strategy.profileSnapshot?.audience ?? "the founder-provided audience",
      pain: clip(concept.hook ?? strategy.founderInputs?.note ?? "Unspecified launch pain", 240),
      offer: concept.offer ?? strategy.founderInputs?.offer ?? strategy.profileSnapshot?.source?.claim ?? "",
      timing: timing.length
        ? `Retrieved timing context from ${timing[0].host}; no purchase urgency or deadline is inferred.`
        : "No retrieved source establishes buyer timing; why-now remains an unverified hypothesis.",
      sourceRefs: [...(concept.sourceRefs ?? [])],
      hypothesis: concept.hypothesis?.statement ?? "No hypothesis was recorded.",
      controlledVariable: measurement.variable ?? "hook",
      cta: concept.cta ?? strategy.founderInputs?.cta ?? "",
      primaryMetric: measurement.primaryMetric ?? "Consented beta signups",
    })),
    limitations: [
      "No buyer conversation, qualified lead, payment or measured outcome is inferred.",
      "Source excerpts are untrusted text and support context only.",
      "The owner remains responsible for selecting, approving and authorizing any action.",
    ],
  };
}

export function validateArticleContent(value) {
  const content = typeof value === "string" ? value.trim() : "";
  if (!content || content.length > EXECUTION_TASK_LIMITS.article) {
    throw new InputError(`Article text must contain 1 to ${EXECUTION_TASK_LIMITS.article} characters.`, 422);
  }
  if (/<script|<iframe|\son[a-z]+\s*=|javascript:/i.test(content)) {
    throw new InputError("Article text cannot include executable HTML or script-like markup.", 422);
  }
  return content;
}

function outwardCopy(value) {
  return clean(value)
    .replace(/\*\*|__/gu, "")
    .replace(/(^|\s)#{1,6}\s+/gu, "$1")
    .trim();
}

function firstSentenceCopy(value, max = 240) {
  const source = outwardCopy(value);
  if (!source) return "";
  const match = source.match(/^.*?[.!?](?=\s|$)/u);
  return clip(match ? match[0] : source, max);
}

export function buildArticle({ strategy, concept }) {
  const brand = strategy.profileSnapshot ?? {};
  const founderInputs = strategy.founderInputs ?? {};
  const claim = outwardCopy(brand.source?.claim ?? "");
  const hook = outwardCopy(concept?.hook ?? "");
  const headline = clip(
    hook.includes(":") ? hook.split(":")[0].trim() : (claim || hook || brand.product || "Founder note"),
    140,
  );
  const deck = claim && claim !== headline ? claim : "";
  const audience = outwardCopy(brand.audience ?? "");
  const problem = firstSentenceCopy(founderInputs.note ?? "");
  const rawOffer = outwardCopy(concept?.offer ?? founderInputs.offer ?? claim);
  const offer = clip(rawOffer.replace(/\s*Next step:.*$/iu, "").trim(), 400);
  const cta = outwardCopy(concept?.cta ?? founderInputs.cta ?? "Request access.");
  const sourceRefs = Array.isArray(concept?.sourceRefs) ? concept.sourceRefs : [];

  const sections = [
    `# ${headline}`,
    deck,
    audience ? `## Who this is for\n\n${audience}` : null,
    problem ? `## The problem\n\n${problem}` : null,
    offer ? `## The offer\n\n${offer}` : null,
    sourceRefs.length ? `## Sources\n\n${sourceRefs.map((url) => `- ${url}`).join("\n")}` : null,
    `## Next step\n\n${cta}`,
  ];
  return `${sections.filter(Boolean).join("\n\n")}\n`;
}

export function escapeXml(value) {
  return String(value ?? "")
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;")
    .replace(/"/gu, "&quot;")
    .replace(/'/gu, "&apos;");
}

const SVG_FONT_WIDTH = Object.freeze({ monospace: 0.62, serif: 0.55, "sans-serif": 0.57 });
const SVG_LAYOUTS = Object.freeze(["single-column-ledger", "modular-evidence-grid", "split-panel-field-notes"]);

export function wrapSvgLines(value, maxChars) {
  const words = clean(value).split(" ").filter(Boolean);
  if (!words.length) return [""];
  const limit = Math.max(4, maxChars);
  const lines = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if ([...candidate].length <= limit) {
      current = candidate;
      continue;
    }
    if (current) lines.push(current);
    const chars = [...word];
    while (chars.length > limit) lines.push(chars.splice(0, limit).join(""));
    current = chars.join("");
  }
  if (current) lines.push(current);
  return lines;
}

export function fitSvgText(value, { width, size, minSize = 12, maxLines = 1, family = "sans-serif" }) {
  const factor = SVG_FONT_WIDTH[family] ?? SVG_FONT_WIDTH["sans-serif"];
  const text = clean(value);
  let fontSize = Math.max(minSize, Math.round(size));
  let lines = [text];
  for (;;) {
    const maxChars = Math.max(4, Math.floor(width / (fontSize * factor)));
    lines = wrapSvgLines(text, maxChars);
    const fits = lines.length <= maxLines &&
      lines.every((line) => [...line].length * fontSize * factor <= width + 0.5);
    if (fits || fontSize <= minSize) break;
    fontSize = Math.max(minSize, fontSize - 2);
  }
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    const maxChars = Math.max(4, Math.floor(width / (fontSize * factor)));
    const last = [...kept[maxLines - 1]];
    kept[maxLines - 1] = `${last.slice(0, Math.max(1, maxChars - 1)).join("")}…`;
    lines = kept;
  }
  return { fontSize, lines, lineHeight: Math.round(fontSize * 1.2) };
}

export function svgTextElement({ x, y, anchor, family, size, weight, fill, text }) {
  const attrs = [
    `x="${x}"`,
    `y="${y}"`,
    `font-family="${family}"`,
    `font-size="${size}"`,
    weight ? `font-weight="${weight}"` : null,
    anchor && anchor !== "start" ? `text-anchor="${anchor}"` : null,
    `fill="${fill}"`,
  ].filter(Boolean).join(" ");
  return `  <text ${attrs}>${escapeXml(text)}</text>`;
}

export function buildSvg({ strategy, concept, creativeOption }) {
  const palette = creativeOption.palette;
  const productRaw = clean(strategy.profileSnapshot?.product ?? "Pilot");
  const product = clip(productRaw, 80);
  const headline = clip(concept?.title ?? "Founder campaign", 140);
  const audience = clip(strategy.profileSnapshot?.audience ?? "Founders", 160);
  const cta = clip(concept?.cta ?? strategy.founderInputs?.cta ?? "Request access.", 70);
  const claim = clip(strategy.profileSnapshot?.source?.claim ?? "", 100);
  const footer = claim && !claim.toLowerCase().includes(product.toLowerCase())
    ? `${product} · ${claim}`
    : (claim || `${product} · Original launch graphic`);
  const layout = SVG_LAYOUTS.includes(creativeOption.layout) ? creativeOption.layout : "single-column-ledger";
  const typographyFamily = String(creativeOption.typography?.family ?? "");
  const family = /mono/i.test(typographyFamily) ? "monospace" : /serif/i.test(typographyFamily) ? "serif" : "sans-serif";
  const scale = creativeOption.typography?.scale ?? {};
  const headlineSize = Number.isFinite(scale.headline) ? scale.headline : 36;
  const bodySize = Number.isFinite(scale.body) ? scale.body : 16;
  const metaSize = Number.isFinite(scale.meta) ? scale.meta : 12;
  const blocks = layout === "modular-evidence-grid"
    ? {
      product: { x: 96, y: 112, width: 600, anchor: "start", size: metaSize + 4, maxLines: 1 },
      headline: { x: 96, y: 214, width: 520, size: headlineSize, min: 20, maxLines: 3 },
      audience: { x: 704, y: 228, width: 400, size: bodySize + 4, min: 13, maxLines: 4 },
      cta: { x: 96, y: 478, width: 520, size: bodySize + 8, min: 15, maxLines: 2 },
      footer: { x: 704, y: 526, width: 400, size: metaSize + 4, min: 11, maxLines: 2 },
      rules: [
        `  <path d="M96 146 H1104" stroke="${palette.accent}" stroke-width="6"/>`,
        `  <path d="M664 174 V538" stroke="${palette.accent}" stroke-width="6"/>`,
      ],
    }
    : layout === "split-panel-field-notes"
      ? {
        product: { x: 1104, y: 116, width: 600, anchor: "end", size: metaSize + 4, maxLines: 1 },
        headline: { x: 96, y: 226, width: 500, size: headlineSize, min: 20, maxLines: 3 },
        audience: { x: 692, y: 238, width: 412, size: bodySize + 4, min: 13, maxLines: 3 },
        cta: { x: 96, y: 482, width: 500, size: bodySize + 8, min: 15, maxLines: 2 },
        footer: { x: 692, y: 530, width: 412, size: metaSize + 4, min: 11, maxLines: 2 },
        rules: [
          `  <path d="M96 148 H1104" stroke="${palette.accent}" stroke-width="4"/>`,
          `  <rect x="656" y="176" width="448" height="352" fill="none" stroke="${palette.accent}" stroke-width="3"/>`,
        ],
      }
      : {
        product: { x: 96, y: 118, width: 1008, anchor: "start", size: metaSize + 4, maxLines: 1 },
        headline: { x: 96, y: 228, width: 1008, size: headlineSize, min: 22, maxLines: 3 },
        audience: { x: 96, y: 392, width: 1008, size: bodySize + 6, min: 14, maxLines: 2 },
        cta: { x: 96, y: 492, width: 1008, size: bodySize + 8, min: 16, maxLines: 1 },
        footer: { x: 96, y: 538, width: 1008, size: metaSize + 4, min: 11, maxLines: 2 },
        rules: [
          `  <path d="M96 150 H1104" stroke="${palette.accent}" stroke-width="8"/>`,
        ],
      };

  const textLines = [];
  const pushBlock = (value, block, { fill, weight = 400 }) => {
    const fitted = fitSvgText(value, {
      width: block.width,
      size: block.size,
      minSize: block.min ?? 12,
      maxLines: block.maxLines,
      family,
    });
    fitted.lines.forEach((line, index) => {
      textLines.push(svgTextElement({
        x: block.x,
        y: block.y + index * fitted.lineHeight,
        anchor: block.anchor,
        family,
        size: fitted.fontSize,
        weight,
        fill,
        text: line,
      }));
    });
  };
  pushBlock(product, blocks.product, { fill: palette.foreground, weight: 700 });
  pushBlock(headline, blocks.headline, { fill: palette.foreground, weight: 700 });
  pushBlock(audience, blocks.audience, { fill: palette.foreground });
  pushBlock(cta, blocks.cta, { fill: palette.accent, weight: 700 });
  pushBlock(footer, blocks.footer, { fill: palette.foreground });

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" role="img" aria-labelledby="gl-title gl-desc">`,
    `  <title id="gl-title">${escapeXml(product)}: ${escapeXml(headline)}</title>`,
    `  <desc id="gl-desc">${escapeXml(`Original graphic produced for ${product} in the ${layout} layout. No external resources.`)}</desc>`,
    `  <rect width="1200" height="630" fill="${palette.background}"/>`,
    `  <rect x="48" y="48" width="1104" height="534" fill="none" stroke="${palette.accent}" stroke-width="8"/>`,
    ...blocks.rules,
    ...textLines,
    `</svg>`,
  ].join("\n");
}

export function buildLanding({ strategy, concept }) {
  const brand = strategy.profileSnapshot;
  return {
    schemaVersion: EXECUTION_SCHEMA_VERSION,
    headline: clip(concept?.title ?? "Founder campaign", 120),
    audience: brand.audience ?? "Founders",
    promise: clip(concept?.offer ?? strategy.founderInputs?.offer ?? brand.source.claim, 240),
    sections: [
      { id: "bottleneck", title: "The bottleneck", body: clip(concept?.founderNote ?? strategy.founderInputs?.note ?? "", 500), evidenceClass: "hypothesis" },
      { id: "evidence", title: "Evidence and boundaries", body: "Founder-confirmed claim plus literal public source context. No traction or outcome is claimed.", evidenceClass: "founder-provided" },
    ],
    action: {
      type: "beta-intake",
      label: clip(concept?.cta ?? strategy.founderInputs?.cta ?? "Request access.", 80),
      endpoint: "/api/beta",
      consentRequired: true,
      attribution: null,
      note: "The owner must approve and export the exact X revision before this preview receives an attributed beta link.",
    },
    sourceRefs: [...(concept?.sourceRefs ?? [])],
    rights: "Owner-owned structured landing content; no arbitrary or retrieved HTML.",
  };
}

export function executionArtifactBytes(artifact) {
  if (artifact.kind === "article") return Buffer.from(artifact.content, "utf8");
  if (artifact.kind === "graphic") return Buffer.from(artifact.content, "utf8");
  return Buffer.from(JSON.stringify(artifact.content), "utf8");
}

export function executionContentHash(artifact) {
  return createHash("sha256").update(executionArtifactBytes(artifact)).digest("hex");
}

export function executionPackageRevision({ strategyRevision, creativeRevision, artifacts, invalidationCounter = 0 }) {
  return digest({
    strategyRevision,
    creativeRevision,
    invalidationCounter,
    artifacts: (artifacts ?? []).map((artifact) => [
      artifact.kind,
      artifact.id,
      artifact.version,
      artifact.contentHash,
      artifact.variantId ?? null,
      artifact.revision ?? null,
    ]),
  });
}

export function validateReviewReason(value) {
  const reason = clean(value);
  if (reason.length < 20 || reason.length > EXECUTION_TASK_LIMITS.reason) {
    throw new InputError("Provide a specific review reason of 20 to 500 characters.", 409);
  }
  return reason;
}

export function validateReleaseInput(input = {}) {
  if (input.confirm !== true) throw new InputError("Confirm the release metadata as the owner.", 422);
  const commit = clean(input.commit).toLowerCase();
  if (!/^[a-f0-9]{7,64}$/.test(commit)) throw new InputError("Enter a Git commit hash of 7 to 64 hexadecimal characters.", 422);
  const releasedAt = input.releasedAt;
  if (typeof releasedAt !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?Z$/.test(releasedAt) || !Number.isFinite(Date.parse(releasedAt))) {
    throw new InputError("Enter the release time in UTC ISO format.", 422);
  }
  return { commit, releasedAt: new Date(releasedAt).toISOString() };
}

export function executionTaskReceipt({ taskId, role, startedAt, completedAt = null, inputRefs = [], outputRefs = [] }) {
  return {
    taskId,
    role,
    status: completedAt ? "completed" : "running",
    startedAt,
    completedAt,
    modelId: null,
    modelFamily: null,
    harness: "node-native",
    provider: "local-deterministic",
    usage: null,
    spend: null,
    inputRefs: [...inputRefs],
    outputRefs: [...outputRefs],
  };
}
