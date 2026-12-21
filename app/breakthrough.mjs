// Deterministic pinch picker and breakthrough kit. No network, no model, no spend.
// The kit drafts words for the founder to send by hand; it never sends anything.

import { InputError } from "./validation.mjs";

export const PINCHES = Object.freeze([
  // Getting out the door: did anyone hear about it at all?
  Object.freeze({
    id: "blank-page",
    layer: "Getting out the door",
    label: "We didn't let anyone know",
    symptom: "No posts went out, or one post weeks ago. A system can't work if nobody hears about it.",
    aim: "Distribution: get posts out on a schedule. Done beats perfect.",
    gate: "First post published, then two full weeks posted",
  }),
  Object.freeze({
    id: "nobody-sees-it",
    layer: "Getting out the door",
    label: "We posted, nobody saw it",
    symptom: "The posts went out to an empty room.",
    aim: "Reach: one primary channel where your buyers already are.",
    gate: "First post in front of buyers",
  }),
  Object.freeze({
    id: "inconsistent",
    layer: "Getting out the door",
    label: "We posted once, then went quiet",
    symptom: "It started, then stopped after one or two posts.",
    aim: "Consistency: a queue that stays full without willpower.",
    gate: "Two full weeks posted",
  }),
  Object.freeze({
    id: "not-native",
    layer: "Getting out the door",
    label: "Our posts don't feel native",
    symptom: "Press-release tone, links that kill reach, essays on video feeds.",
    aim: "Format: platform-native shape, hook first, length and media right.",
    gate: "First post that reads like the platform",
  }),
  // They see it: attention arrives, does anything happen?
  Object.freeze({
    id: "they-scroll-past",
    layer: "They see it",
    label: "They scroll past",
    symptom: "Right message, wrong opening.",
    aim: "Hook: two openings on the same body, one variable.",
    gate: "First qualified reply from a stranger",
  }),
  Object.freeze({
    id: "likes-no-action",
    layer: "They see it",
    label: "They liked it, nobody acted",
    symptom: "Engagement without a next step.",
    aim: "Ask: one clear next step with an attributed link.",
    gate: "First click on your link",
  }),
  Object.freeze({
    id: "signups-vanish",
    layer: "They see it",
    label: "They clicked and vanished",
    symptom: "Attention arrived and nothing caught it.",
    aim: "Capture: a consented intake tied to the exact post.",
    gate: "First lead captured",
  }),
  // They reply: conversation to customer
  Object.freeze({
    id: "replies-freeze",
    layer: "They reply",
    label: "They replied and we froze",
    symptom: "The conversation stalled at the reply box.",
    aim: "Follow-up: a drafted reply in your voice and a time to talk.",
    gate: "First conversation booked",
  }),
  Object.freeze({
    id: "call-no-close",
    layer: "They reply",
    label: "They're interested but don't buy",
    symptom: "The call ends warm and nothing is agreed.",
    aim: "Close: discovery, a clear offer, risk reversal, a price and a next step.",
    gate: "First paying customer",
  }),
  // What you say: the upstream blocks behind most blank pages
  Object.freeze({
    id: "buyer-fog",
    layer: "What you say",
    label: "We don't know who it's for",
    symptom: "No named buyer and problem. It's for everyone, so it lands on no one.",
    aim: "Buyer: one buyer and one pain, in their words.",
    gate: "A named buyer you can picture",
  }),
  Object.freeze({
    id: "wedge-missing",
    layer: "What you say",
    label: "We're for everyone",
    symptom: "Broad appeal, zero resonance. No first segment to win.",
    aim: "Wedge: one narrow segment you can reach first.",
    gate: "First buyer who recognizes themselves",
  }),
  Object.freeze({
    id: "message-mismatch",
    layer: "What you say",
    label: "We explain features, people nod",
    symptom: "It describes the product, not the change it makes.",
    aim: "Message: one true line about the buyer's before and after.",
    gate: "First 'that's me' reply",
  }),
  Object.freeze({
    id: "no-proof",
    layer: "What you say",
    label: "Why would anyone believe us?",
    symptom: "No evidence, demo, numbers or receipts behind the claim.",
    aim: "Proof: one checkable claim with a public source.",
    gate: "First claim a stranger repeats",
  }),
  // Compounding: does it get easier each month?
  Object.freeze({
    id: "cant-tell",
    layer: "Compounding",
    label: "We can't tell what worked",
    symptom: "Everything changed at once, so nothing is clear.",
    aim: "Learning: one experiment at a time, zeros shown.",
    gate: "First test concluded",
  }),
  Object.freeze({
    id: "no-leverage",
    layer: "Compounding",
    label: "It's all on my back",
    symptom: "No borrowed audiences, no case studies, no repeat, no partners.",
    aim: "Leverage: customers' launches become the next distribution.",
    gate: "First customer who brings another",
  }),
]);

export function listPinches() {
  return PINCHES.map((pinch) => ({ ...pinch }));
}

export function findPinch(id) {
  return PINCHES.find((pinch) => pinch.id === id) ?? null;
}

export function validatePinchId(value) {
  const pinch = typeof value === "string" ? findPinch(value.trim()) : null;
  if (!pinch) throw new InputError("Choose one of the stuck stages.", 422);
  return pinch;
}

function cleanText(value, label, max, { required = false } = {}) {
  if (value === undefined || value === null) {
    if (required) throw new InputError(label, 422);
    return "";
  }
  if (typeof value !== "string") throw new InputError(label, 422);
  const trimmed = value.trim();
  if (required && !trimmed) throw new InputError(label, 422);
  if (trimmed.length > max) throw new InputError(label + " is too long.", 422);
  return trimmed;
}

function cleanLink(value, label) {
  const link = cleanText(value, label, 500);
  if (!link) return "";
  let url;
  try {
    url = new URL(link);
  } catch {
    throw new InputError(label + " must be a full http or https link.", 422);
  }
  if (!/^https?:$/.test(url.protocol)) throw new InputError(label + " must be a full http or https link.", 422);
  return url.toString();
}

function resolveMeeting(meeting) {
  if (meeting === undefined || meeting === null) return { source: "ask-for-times", line: "Reply with two times that work this week and I will send the invite.", link: "", slots: [] };
  if (typeof meeting !== "object" || Array.isArray(meeting)) throw new InputError("Send the meeting as an object.", 422);
  const link = cleanLink(meeting.link, "The meeting link");
  if (link) return { source: "founder-link", line: "Book a time here: " + link, link, slots: [] };
  const rawSlots = meeting.slots === undefined ? [] : meeting.slots;
  if (!Array.isArray(rawSlots)) throw new InputError("Send the meeting slots as a list.", 422);
  const slots = rawSlots.slice(0, 6).map((slot) => cleanText(slot, "Each meeting slot needs a time.", 80, { required: true }));
  if (slots.length) return { source: "founder-slots", line: "Pick a time that works: " + slots.join(" or "), link: "", slots };
  return { source: "ask-for-times", line: "Reply with two times that work this week and I will send the invite.", link: "", slots: [] };
}

export function buildBreakthroughKit(input = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new InputError("Send a JSON object.", 400);
  const pinch = validatePinchId(input.pinch);
  const lead = input.lead && typeof input.lead === "object" && !Array.isArray(input.lead) ? input.lead : {};
  const founder = input.founder && typeof input.founder === "object" && !Array.isArray(input.founder) ? input.founder : {};

  const name = cleanText(lead.name, "Add the lead's name.", 80, { required: true });
  const firstName = name.includes("@") ? "there" : name.split(/\s+/)[0];
  const product = cleanText(lead.product, "The product line is too long.", 200) || "what you shipped";
  const liveLink = cleanLink(lead.liveLink, "The live link");
  const founderName = cleanText(founder.name, "The founder name is too long.", 80);
  const signoff = founderName || "Pilot";
  const meeting = resolveMeeting(input.meeting);

  const linkLine = liveLink
    ? "I checked your live link: " + liveLink
    : "When you have a live link, send it over and I will look at it before we talk.";

  const replyEmail = {
    subject: "45 minutes on your launch this week",
    body: [
      "Hey " + firstName + ",",
      "",
      "I saw " + product + ". " + linkLine,
      "",
      "I run a free launch sprint for the first three founders this week: 45 minutes, done with you. You bring the live link; you leave with a campaign you approve and a post you can ship the same day.",
      "",
      meeting.line,
      "",
      signoff,
    ].join("\n"),
  };

  const followUpEmail = {
    subject: "Following up on your launch",
    body: [
      "Hey " + firstName + ",",
      "",
      "Quick nudge on the launch sprint. We would look at " + product + " together, and you would leave with a campaign ready to post.",
      "",
      meeting.line,
      "",
      "If now is not the time, just say so and I will close the loop.",
      "",
      signoff,
    ].join("\n"),
  };

  const textReminder = {
    body: liveLink && meeting.source !== "ask-for-times"
      ? "Hey " + firstName + ", " + signoff + " here. Your launch sprint is set. " + meeting.line
      : "Hey " + firstName + ", " + signoff + " here about your launch sprint. " + meeting.line,
  };

  const callScript = {
    title: "Launch Sprint call script · " + firstName,
    duration: "45 minutes",
    body: [
      "OPENER (2 minutes)",
      "Thanks for making the time. We have 45 minutes. I will ask four short questions, then we run your launch campaign together and you leave with drafts you can post today.",
      "",
      "DISCOVERY (10 minutes)",
      "1. What did you ship, in one sentence?",
      "2. Who buys it, and where do they already spend time?",
      "3. What have you tried so far, and what happened?",
      "4. What does a win this week look like?",
      "",
      "THE RUN (25 minutes)",
      "Build the campaign live from their answers: the big idea, three angles, the claims with their sources, the platform focus, and one experiment.",
      "If the stuck stage is " + pinch.label.toLowerCase() + ": " + pinch.aim,
      "",
      "THE OFFER (3 minutes)",
      "First three founders this week are free: a testimonial and permission to show your launch page as a Founding Builder. After that, Pilot is $149/mo.",
      "",
      "THE CLOSE (5 minutes)",
      meeting.source === "ask-for-times"
        ? "Ask for two times this week and send the invite."
        : meeting.line,
      "",
      "AFTER THE CALL",
      "Send the recap email with the next step and the date. Nothing posts without their approval.",
    ].join("\n"),
  };

  return {
    pinch: { ...pinch },
    gate: pinch.gate,
    lead: { name, firstName, product, liveLink },
    founder: { name: founderName },
    meeting: { source: meeting.source, line: meeting.line },
    drafts: { replyEmail, followUpEmail, textReminder, callScript },
    note: "Drafts only. Nothing here is sent; the founder sends each message by hand.",
  };
}
