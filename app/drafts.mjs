// Deterministic, offline, dependency-free draft generation for Pilot.
// No network calls, publishing, receipts, or fabricated observations.

const X_LIMIT = 280;
const SHORT_LINK_RESERVE = 25; // 23-character shortened link plus a blank line.
const X_CONTENT_LIMIT = X_LIMIT - SHORT_LINK_RESERVE; // Hook + blank lines + body + CTA.

function clean(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function exact(value) {
  return typeof value === "string" ? value.trim() : "";
}

function length(value) {
  return [...value].length;
}

function stripTrailingJoiner(value) {
  return value.replace(/[\s,;:—–-]+$/u, "").trim();
}

function truncateWords(value, max) {
  if (max <= 0) return "";
  const source = clean(value);
  if (length(source) <= max) return source;
  const words = source.split(" ");
  let result = "";
  for (const word of words) {
    const next = result ? `${result} ${word}` : word;
    if (length(next) > max) break;
    result = next;
  }
  if (!result) result = [...source].slice(0, max).join("");
  return stripTrailingJoiner(result);
}

function founderOpening(note, max) {
  const source = clean(note);
  if (!source || max <= 0) return "";
  const sentences = source.split(/(?<=[.!?])\s+/u).map((part) => part.trim()).filter(Boolean);
  const sentence = sentences.find((part) => part.split(/\s+/u).length >= 3) ?? sentences[0] ?? source;
  if (length(sentence) <= max) return stripTrailingJoiner(sentence);
  const clauses = sentence
    .split(/\s*[,;:—–]\s*|\s+-\s+/u)
    .map((part) => part.trim())
    .filter(Boolean);
  for (const clause of clauses) {
    if (clause.split(/\s+/u).length >= 2 && length(clause) <= max) {
      return stripTrailingJoiner(clause);
    }
  }
  return stripTrailingJoiner(truncateWords(clauses[0] ?? sentence, max));
}

function buyerContext(brand, note) {
  const context = `${clean(brand?.audience)} ${clean(note)}`.toLowerCase();
  if (/\b(story|stories|narrative|message)\b/.test(context)) return "story";
  if (/\b(customers?|buyers?|audience|market)\b/.test(context)) return "customers";
  return "launch";
}

function lowerFirst(value) {
  return value ? value[0].toLowerCase() + value.slice(1) : value;
}

function audienceLabel(brand) {
  return clean(brand?.audience).replace(/[.!?]+$/u, "").trim();
}

function buyerOpening(brand, note, max, channel, forbidden) {
  const audience = audienceLabel(brand);
  const context = buyerContext(brand, note);
  const questions = {
    story: {
      x: "What's slowing your story down?",
      linkedin: "What's the hardest part of getting your story out?",
      tiktok: "What's the hardest part of getting your story out?",
    },
    customers: {
      x: "How are you finding your next customers?",
      linkedin: "How are you finding your next customers?",
      tiktok: "How are you finding your next customers?",
    },
    launch: {
      x: "What's the hardest part of your launch?",
      linkedin: "What's the hardest part of your launch?",
      tiktok: "What's the hardest part of your launch?",
    },
  }[context];

  const base = questions[channel] ?? questions.launch;
  const candidates = [];
  if (channel === "linkedin" && audience) {
    candidates.push(`For ${audience}: ${lowerFirst(base)}`);
  }
  candidates.push(
    base,
    "What's your biggest launch bottleneck?",
    "What's slowing your launch down?",
    "What's your biggest bottleneck?",
    "What's slowing you down?",
    "What's next?",
  );

  const forbiddenLower = clean(forbidden).toLowerCase();
  for (const candidate of candidates) {
    if (!candidate || length(candidate) > max) continue;
    if (candidate.toLowerCase() === forbiddenLower) continue;
    return candidate;
  }

  const trimmed = truncateWords("What's next?", max);
  if (trimmed && trimmed.toLowerCase() !== forbiddenLower) return trimmed;
  return truncateWords("Next?", max);
}

function channelBodies(brand) {
  const claim = exact(brand?.source?.claim);
  const audience = audienceLabel(brand);

  // X: keep the confirmed claim verbatim so the whole post fits with a short link.
  const x = claim;

  // LinkedIn: an organic text draft with a short audience line.
  const linkedin = audience ? `${claim}\n\nFor ${audience}.` : claim;

  // TikTok: a human-read script with short spoken lines.
  const tiktok = [
    "Here's the short version.",
    claim,
    audience ? `It's for ${audience}.` : "",
  ].filter(Boolean).join("\n\n");

  return { x, linkedin, tiktok };
}

export function draftCampaign({ brand, note, cta } = {}) {
  const callToAction = exact(cta);
  const bodies = channelBodies(brand);

  // 280 - 23-character link - 2 newline characters = 255 for hook/body/CTA with blank lines.
  const xAvailable = X_CONTENT_LIMIT - length(bodies.x) - length(callToAction) - 4;
  const xHookMax = Math.max(0, Math.min(72, xAvailable));

  const channels = [
    { channel: "x", body: bodies.x, hookMax: xHookMax },
    { channel: "linkedin", body: bodies.linkedin, hookMax: 120 },
    { channel: "tiktok", body: bodies.tiktok, hookMax: 80 },
  ];

  const drafts = [];
  for (const { channel, body, hookMax } of channels) {
    const founderHook = founderOpening(note, hookMax) || truncateWords("Founder update", hookMax);
    const buyerHook = buyerOpening(brand, note, hookMax, channel, founderHook);
    drafts.push(
      { channel, label: "A", hook: founderHook, body, cta: callToAction },
      { channel, label: "B", hook: buyerHook, body, cta: callToAction },
    );
  }
  return drafts;
}
