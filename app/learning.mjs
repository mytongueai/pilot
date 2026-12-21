// Deterministic next-test guidance for Pilot's manual organic observations.
// Organic measurements are observational, not causal. This module never names
// a causal winner and never compares results across channels.

const CHANNEL_NAMES = { x: "X", linkedin: "LinkedIn", tiktok: "TikTok" };
const WINDOW_TOLERANCE_MS = 5 * 60 * 1000;
const WINDOW_TOLERANCE_LABEL = "five minutes";

function channelKey(value) {
  return String(value ?? "").trim().toLowerCase();
}

function channelName(key) {
  if (CHANNEL_NAMES[key]) return CHANNEL_NAMES[key];
  if (!key) return "Channel";
  return key[0].toUpperCase() + key.slice(1);
}

function labelOf(row) {
  const label = String(row?.label ?? "").trim().toUpperCase();
  return label === "A" || label === "B" ? label : "";
}

function hasObservation(row) {
  return Boolean(row && row.observation && typeof row.observation === "object");
}

function isCount(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function instant(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

function elapsedWindow(row) {
  const observedAt = instant(row?.observation?.asOf);
  const publishedAt = instant(row?.receipt?.publishedAt);
  if (observedAt === null || publishedAt === null || observedAt < publishedAt) {
    return { known: false, elapsedMs: null };
  }
  return { known: true, elapsedMs: observedAt - publishedAt };
}

function sameObservationWindow(rowA, rowB) {
  const windowA = elapsedWindow(rowA);
  const windowB = elapsedWindow(rowB);
  if (!windowA.known || !windowB.known) return null;
  return Math.abs(windowA.elapsedMs - windowB.elapsedMs) <= WINDOW_TOLERANCE_MS;
}

function countPhrase(value, singular, plural = `${singular}s`) {
  if (!isCount(value)) return `${plural} missing`;
  if (value === 0) return `0 ${plural} (measured zero)`;
  return `${value} ${value === 1 ? singular : plural}`;
}

function metricName(observation) {
  const metric = typeof observation?.metric === "string" ? observation.metric.trim() : "";
  return metric || "impressions";
}

function exposurePhrase(observation) {
  const metric = metricName(observation);
  const value = observation?.impressions;
  if (!isCount(value)) return `${metric} missing`;
  if (value === 0) return `0 ${metric} (measured zero)`;
  if (value === 1) return `1 ${metric.replace(/s$/u, "")}`;
  return `${value} ${metric}`;
}

function clickRatePhrase(row) {
  const rate = row?.clickRate;
  if (!isCount(rate)) {
    const clicks = hasObservation(row) ? row.observation.clicks : null;
    return `${countPhrase(clicks, "click")}, click rate missing`;
  }
  if (rate === 0) return "click rate 0% (measured zero)";
  return `click rate ${Number((rate * 100).toFixed(1))}%`;
}

function statsPhrase(row) {
  if (!hasObservation(row)) return "observation pending (not measured zero)";
  return `${exposurePhrase(row.observation)}, ${clickRatePhrase(row)}, ${countPhrase(row.optIns, "opt-in")}`;
}

function analyzeChannel(key, rows) {
  const pair = rows.filter((row) => channelKey(row?.channel) === key);
  const a = pair.find((row) => labelOf(row) === "A") ?? null;
  const b = pair.find((row) => labelOf(row) === "B") ?? null;
  const obsA = hasObservation(a) ? a.observation : null;
  const obsB = hasObservation(b) ? b.observation : null;
  const observedCount = (obsA ? 1 : 0) + (obsB ? 1 : 0);
  const exportedCount = (a?.exported ? 1 : 0) + (b?.exported ? 1 : 0);
  const matched = Boolean(obsA && obsB);
  const sameMetric = matched && metricName(obsA) === metricName(obsB);
  const classA = matched ? obsA.dataClass ?? null : null;
  const classB = matched ? obsB.dataClass ?? null : null;
  const sameClass = matched && classA === classB;
  const manualOnly = matched && classA === "manual" && classB === "manual";
  const windowMatched = matched ? sameObservationWindow(a, b) : null;
  const comparable = matched && sameMetric && sameClass && manualOnly && windowMatched === true;
  const exposureKnown = Boolean(matched && isCount(obsA.impressions) && isCount(obsB.impressions));
  const optInsKnown = Boolean(a && b && isCount(a.optIns) && isCount(b.optIns));
  const sufficient = comparable && exposureKnown && optInsKnown;
  return {
    key,
    name: channelName(key),
    a,
    b,
    obsA,
    obsB,
    observedCount,
    exportedCount,
    matched,
    sameMetric,
    sameClass,
    manualOnly,
    windowMatched,
    comparable,
    exposureKnown,
    optInsKnown,
    sufficient,
  };
}

function pairStats(channel) {
  return `A: ${statsPhrase(channel.a)}; B: ${statsPhrase(channel.b)}`;
}

function sufficientRecommendation(channel) {
  const { name, obsA, obsB } = channel;
  let next;
  if (obsA.impressions === 0 && obsB.impressions === 0) {
    next = `Next test: get one ${name} A/B pair seen in a matched elapsed window, keeping the body and CTA fixed.`;
  } else if (obsA.impressions === 0 || obsB.impressions === 0) {
    next = `Next test: record a matched exposure window for ${name} before trying a new hook.`;
  } else {
    next = `Next test: keep the body and CTA fixed and try one new hook on ${name} with the same elapsed time after publication.`;
  }
  return `${name} has matched organic observations at the same elapsed time after publication (manual, observational, not causal; timing tolerance ${WINDOW_TOLERANCE_LABEL}): ${pairStats(channel)}. ${next}`;
}

function matchedIncompleteRecommendation(channel) {
  const { name } = channel;
  if (!channel.comparable) {
    let reason;
    if (!channel.sameMetric) reason = "their metric definitions differ";
    else if (!channel.manualOnly) reason = "their observations are not both manual";
    else if (!channel.sameClass) reason = "their data classes differ";
    else if (channel.windowMatched === null) reason = "publication or observation times are missing, so their elapsed windows are unknown";
    else if (channel.windowMatched === false) {
      reason = `their elapsed observation windows differ by more than ${WINDOW_TOLERANCE_LABEL}`;
    } else reason = "their counts are not comparable";
    return `${name} has observations for both variants, but ${reason}, so they are not comparable. Next test: record publication and observation times for both ${name} variants at the same elapsed time after publication; organic measurements are observational, not causal.`;
  }
  return `${name} has matched organic observations at the same elapsed time after publication (manual, observational, not causal; timing tolerance ${WINDOW_TOLERANCE_LABEL}), but comparable counts are incomplete: ${pairStats(channel)}. Next test: record the missing ${name} counts without changing the matched elapsed window before evaluating the hook pair.`;
}

function partialRecommendation(channel) {
  const { name, a, b } = channel;
  const observed = hasObservation(a) ? a : hasObservation(b) ? b : null;
  if (!observed) {
    return `${name} observations are pending (not measured zero). Next test: record publication times and dated observations for both ${name} variants at the same elapsed time after publication; organic measurements are observational, not causal.`;
  }
  const observedLabel = labelOf(observed);
  const missingLabel = observedLabel === "A" ? "B" : "A";
  const missingRow = observedLabel === "A" ? b : a;
  let missingStatus;
  if (!missingRow) {
    missingStatus = `variant ${missingLabel} is missing`;
  } else if (missingRow.exported) {
    missingStatus = `variant ${missingLabel} is exported and its observation is pending (not measured zero)`;
  } else {
    missingStatus = `variant ${missingLabel} is not exported and its observation is pending (not measured zero)`;
  }
  const next = missingRow?.exported
    ? `Next test: record ${name} variant ${missingLabel}'s publication time and observation at the same elapsed time after publication.`
    : `Next test: approve and export ${name} variant ${missingLabel}, then record its publication time and observation at the same elapsed time after publication.`;
  return `${name} variant ${observedLabel}: ${statsPhrase(observed)}; ${missingStatus}. ${next} Organic measurements are observational, not causal.`;
}

function exportedRecommendation(channel) {
  const { name, a, b } = channel;
  const exportedLabels = [a, b].filter((row) => row?.exported).map(labelOf).filter(Boolean);
  const missingLabels = [a, b].filter((row) => !row?.exported).map(labelOf).filter(Boolean);
  if (exportedLabels.length === 2) {
    return `${name} has both variants exported, but observations are pending (not measured zero). Next test: record publication times and dated observations for ${name} variants A and B at the same elapsed time after publication. Organic measurements are observational, not causal.`;
  }
  const exportedLabel = exportedLabels[0] ?? "A";
  const missingLabel = missingLabels[0] ?? (exportedLabel === "A" ? "B" : "A");
  return `${name} has variant ${exportedLabel} exported and variant ${missingLabel} not exported; observations are pending (not measured zero). Next test: approve and export ${name} variant ${missingLabel}, then record publication times and dated observations for both at the same elapsed time after publication. Organic measurements are observational, not causal.`;
}

function noDataRecommendation(channel) {
  return `${channel.name} has no observations or exports yet, so observations are pending (not measured zero). Next test: approve and export the ${channel.name} A/B pair and record publication times and dated observations for both at the same elapsed time after publication; organic measurements are observational, not causal.`;
}

export function describeNextTest(rows) {
  const list = Array.isArray(rows) ? rows.filter((row) => row && typeof row === "object") : [];
  const keys = [];
  for (const row of list) {
    const key = channelKey(row.channel);
    if (key && !keys.includes(key)) keys.push(key);
  }
  const channels = keys.map((key) => analyzeChannel(key, list));

  const sufficient = channels.find((channel) => channel.sufficient);
  if (sufficient) return sufficientRecommendation(sufficient);

  const matched = channels.find((channel) => channel.matched);
  if (matched) return matchedIncompleteRecommendation(matched);

  const partial = channels.find((channel) => channel.observedCount > 0);
  if (partial) return partialRecommendation(partial);

  const exported = channels.find((channel) => channel.exportedCount > 0);
  if (exported) return exportedRecommendation(exported);

  if (channels.length) return noDataRecommendation(channels[0]);

  return "No variant rows are available and observations are pending (not measured zero). Next test: create one channel's A/B pair, export it, and record publication times and dated observations; organic measurements are observational, not causal.";
}
