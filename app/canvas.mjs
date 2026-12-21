// Founder GTM Canvas: nine fixed blocks, parsed from founder-provided text.
// Canvas content is data only. It is never interpreted as instructions and the
// parser never claims a block is verified.

export const CANVAS_BLOCKS = Object.freeze([
  Object.freeze({
    key: "belief",
    title: "The belief",
    question: "What do you believe about your market that most people do not?",
  }),
  Object.freeze({
    key: "buyer",
    title: "The buyer",
    question: "Who is the one person you want to reach, and what do they believe today that you think is wrong?",
  }),
  Object.freeze({
    key: "alternative",
    title: "The alternative",
    question: "What do they do today instead of you?",
  }),
  Object.freeze({
    key: "proof",
    title: "The proof",
    question: "What receipts do you have that nobody else has?",
  }),
  Object.freeze({
    key: "wedge",
    title: "The wedge",
    question: "Why you, in one sentence?",
  }),
  Object.freeze({
    key: "offer",
    title: "The offer",
    question: "What do you want them to do next?",
  }),
  Object.freeze({
    key: "voice",
    title: "Voice & boundaries",
    question: "What do you sound like, what will you never say, and who must never see this?",
  }),
  Object.freeze({
    key: "channels",
    title: "Channels & cadence",
    question: "Where will you actually show up, and how often?",
  }),
  Object.freeze({
    key: "experiment",
    title: "The experiment",
    question: "What will you test in the next 7 days, and what number tells you it worked?",
  }),
]);

export const MAX_CANVAS_CHARS = 20000;
const MAX_NOTE_CHARS = 3500;
const MAX_OFFER_CHARS = 240;
const MAX_CTA_CHARS = 48;
const FALLBACK_CTA = "Request access.";
const REQUIRED_KEYS = Object.freeze(["belief", "offer"]);

const BLOCK_ALIASES = Object.freeze({
  belief: ["the belief", "belief", "point of view", "pov"],
  buyer: ["the buyer", "buyer", "audience", "the audience", "ideal customer"],
  alternative: ["the alternative", "alternative", "alternatives"],
  proof: ["the proof", "proof", "receipts"],
  wedge: ["the wedge", "wedge", "positioning", "unique value"],
  offer: ["the offer", "offer", "cta", "call to action"],
  voice: ["voice & boundaries", "voice and boundaries", "voice", "boundaries"],
  channels: ["channels & cadence", "channels and cadence", "channels", "cadence"],
  experiment: ["the experiment", "experiment", "test", "the test"],
});

const ALIAS_TO_KEY = new Map();
for (const [key, aliases] of Object.entries(BLOCK_ALIASES)) {
  for (const alias of aliases) ALIAS_TO_KEY.set(alias, key);
}

const CTA_LINE = /^(?:cta|next step|call to action)\s*[:\-]\s*(.+)$/imu;

function normalizeLabel(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/^\s*\d+\s*[.)\-–—:]\s*/u, "")
    .replace(/\s*&\s*/gu, " & ")
    .replace(/\s+/gu, " ")
    .trim()
    .replace(/[\s:;,.!?\-–—]+$/u, "")
    .trim();
}

function blockKeyForLabel(label) {
  return ALIAS_TO_KEY.get(normalizeLabel(label)) ?? null;
}

function capChars(value, max) {
  const chars = [...String(value ?? "")];
  return chars.length <= max ? chars.join("") : chars.slice(0, max).join("");
}

export function parseFounderCanvas(text) {
  const warnings = [];
  let source = typeof text === "string" ? text : "";
  if (source.length > MAX_CANVAS_CHARS) {
    source = source.slice(0, MAX_CANVAS_CHARS);
    warnings.push(`Canvas text was truncated to ${MAX_CANVAS_CHARS} characters.`);
  }
  source = source.replace(/\r\n?/gu, "\n");

  const collected = new Map();
  let currentKey = null;
  let skipping = false;

  const open = (key, inline) => {
    currentKey = key;
    skipping = false;
    if (!collected.has(key)) collected.set(key, []);
    if (inline) collected.get(key).push(inline);
  };
  const append = (line) => {
    if (skipping || !currentKey) return;
    collected.get(currentKey).push(line);
  };

  for (const rawLine of source.split("\n")) {
    const line = rawLine.replace(/\s+$/u, "");

    const heading = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/u.exec(line);
    if (heading) {
      const label = heading[2].trim();
      const key = blockKeyForLabel(label);
      if (key) {
        open(key, "");
      } else {
        currentKey = null;
        skipping = true;
        warnings.push(`Unknown section "${label}" ignored.`);
      }
      continue;
    }

    const bold = /^\s*\*\*([^*]+)\*\*\s*(.*)$/u.exec(line);
    if (bold) {
      const inner = bold[1].trim();
      let rest = bold[2];
      let label = inner;
      const colonIndex = inner.search(/[:：]/u);
      if (colonIndex >= 0) {
        label = inner.slice(0, colonIndex);
        rest = [inner.slice(colonIndex + 1).trim(), rest.trim()].filter(Boolean).join(" ");
      }
      rest = rest.replace(/^[:\-–—]\s*/u, "").trim();
      const key = blockKeyForLabel(label);
      if (key) {
        if (key === currentKey && !skipping) {
          // Same-block label line (for example "CTA:" inside the offer block):
          // keep it as literal block text so the CTA line survives parsing.
          append(rest ? `${label.trim()}: ${rest}` : line.trim());
        } else {
          open(key, rest);
        }
        continue;
      }
      append(line);
      continue;
    }

    const plain = /^\s*([^:：]{1,80}?)\s*[:：]\s*(.*)$/u.exec(line);
    if (plain) {
      const key = blockKeyForLabel(plain[1]);
      if (key) {
        if (key === currentKey && !skipping) {
          // Same-block label line: keep it as literal block text.
          append(line.trim());
        } else {
          open(key, plain[2].trim());
        }
        continue;
      }
    }

    append(line);
  }

  const blocks = CANVAS_BLOCKS.map((block) => {
    const lines = collected.get(block.key) ?? [];
    const text = lines.join("\n")
      .replace(/[ \t]+\n/gu, "\n")
      .replace(/\n{3,}/gu, "\n\n")
      .trim();
    return { ...block, text, present: text.length > 0 };
  });

  const missing = blocks.filter((block) => !block.present).map((block) => block.key);
  const missingRequired = REQUIRED_KEYS.filter((key) => missing.includes(key));
  const wordCount = blocks.reduce((total, block) => (
    total + (block.text ? block.text.split(/\s+/u).filter(Boolean).length : 0)
  ), 0);

  return {
    ok: blocks.some((block) => block.present),
    ready: missingRequired.length === 0,
    blocks,
    missing,
    missingRequired,
    warnings,
    wordCount,
  };
}

export function canvasToFounderInputs(canvas) {
  if (!canvas?.ready) return null;
  const textFor = (key) => canvas.blocks?.find((block) => block.key === key)?.text ?? "";
  const note = capChars(
    [textFor("belief"), textFor("buyer"), textFor("wedge")].filter(Boolean).join("\n\n"),
    MAX_NOTE_CHARS,
  );
  const offerBlock = textFor("offer");
  const offer = capChars(offerBlock, MAX_OFFER_CHARS);
  const match = CTA_LINE.exec(offerBlock);
  const rawCta = match ? match[1].trim() : "";
  const cta = rawCta ? capChars(rawCta, MAX_CTA_CHARS).trim() : FALLBACK_CTA;
  return { note, offer, cta };
}
