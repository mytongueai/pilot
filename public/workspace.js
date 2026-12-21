const byId = (id) => document.getElementById(id);
const profileForm = byId("profile-form");
const campaignForm = byId("campaign-form");
const campaignSelect = byId("campaign-select");
const narrativeSelect = byId("narrative-select");
const receiptForm = byId("receipt-form");
const observationForm = byId("observation-form");
const reviewMessage = byId("review-message");
const observationMessage = byId("observation-message");

const channels = {
  x: ["X", "Organic post", "Impressions"],
  linkedin: ["LinkedIn", "Organic post", "Impressions"],
  tiktok: ["TikTok", "Founder-recorded video", "Views"],
  instagram: ["Instagram Reels", "Video export", "Views"],
  "youtube-shorts": ["YouTube Shorts", "Video export", "Views"],
};
const state = { profile: null, campaigns: [], current: null, summary: null, viewRequest: 0 };

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function button(label, className, action) {
  const element = node("button", label, className);
  element.type = "button";
  if (action) element.addEventListener("click", () => run(element, reviewMessage, action));
  return element;
}

function link(label, href) {
  const element = node("a", label, "text-link");
  element.href = href;
  element.target = "_blank";
  element.rel = "noreferrer";
  return element;
}

function status(element, message, failed = false) {
  element.textContent = message;
  element.classList.toggle("error", failed);
}

async function api(path, method = "GET", payload) {
  const options = { method };
  if (payload !== undefined) {
    options.headers = { "content-type": "application/json" };
    options.body = JSON.stringify(payload);
  }
  const result = await fetch(path, options);
  const body = await result.json();
  if (!result.ok) throw new Error(body.error || "The workspace could not finish the request.");
  return body;
}

async function run(control, message, work) {
  control.disabled = true;
  status(message, "");
  try {
    await work();
  } catch (error) {
    status(message, error.message, true);
  } finally {
    control.disabled = false;
  }
}

function formData(form) {
  return Object.fromEntries(new FormData(form));
}

function currentPath() {
  return `/api/campaigns/${state.current.id}`;
}

function option(value, label) {
  const item = node("option", label);
  item.value = value;
  return item;
}

function renderProfile() {
  const profile = state.profile;
  byId("profile-status").textContent = profile ? "Confirmed" : "Needs source";
  if (!profile) return;
  for (const name of ["product", "audience", "voice"]) profileForm.elements[name].value = profile[name];
  profileForm.elements.sourceUrl.value = profile.source.url;
  profileForm.elements.claim.value = profile.source.claim;
  profileForm.elements.confirmed.checked = true;
  byId("generate").disabled = false;
}

function renderLibrary() {
  const selected = narrativeSelect.value;
  const library = byId("library-list");
  campaignSelect.replaceChildren();
  narrativeSelect.replaceChildren(option("", "New founder note"));
  byId("narrative-picker").hidden = state.campaigns.length === 0;
  byId("campaign-picker").hidden = state.campaigns.length < 2;
  if (!state.campaigns.length) {
    library.replaceChildren(node("p", "Generate a campaign to save your first narrative and its drafts.", "muted"));
    return;
  }
  library.replaceChildren();
  for (const campaign of state.campaigns) {
    campaignSelect.append(option(campaign.id, campaign.goal));
    narrativeSelect.append(option(campaign.id, `${campaign.product} · ${campaign.goal}`));
    const row = node("article", undefined, "library-row");
    const description = node("div");
    description.append(node("h3", campaign.goal), node("p", campaign.note, "excerpt"));
    if (campaign.lineage?.parentId) description.append(node("span", "Reused narrative", "pill"));
    const actions = node("div", undefined, "actions");
    const open = button("Open drafts", "secondary");
    open.addEventListener("click", () => run(open, reviewMessage, async () => {
      await loadCampaign(campaign.id);
      byId("review").scrollIntoView({ block: "start" });
    }));
    const reuse = button("Reuse narrative", "secondary");
    reuse.addEventListener("click", () => {
      narrativeSelect.value = campaign.id;
      loadSavedNote();
      byId("compose").scrollIntoView({ block: "start" });
      campaignForm.elements.note.focus({ preventScroll: true });
    });
    actions.append(open, reuse);
    row.append(description, actions);
    library.append(row);
  }
  if (state.current) campaignSelect.value = state.current.id;
  if (state.campaigns.some(({ id }) => id === selected)) narrativeSelect.value = selected;
}

function loadSavedNote() {
  const parent = state.campaigns.find(({ id }) => id === narrativeSelect.value);
  if (!parent) return;
  campaignForm.elements.note.value = parent.note;
  status(byId("campaign-message"), "This campaign will retain the original source.");
}

function renderReview() {
  const campaign = state.current;
  const container = byId("drafts");
  container.replaceChildren();
  byId("export-button").disabled = !campaign || !campaign.variants.some(({ status }) => status === "approved");
  if (!campaign) return;

  const intro = byId("review-intro");
  intro.replaceChildren(
    document.createTextNode("Offline drafts. The opening is the test variable. "),
    link("View source ↗", campaign.source.url),
  );
  const grouped = Object.groupBy(campaign.variants, (draft) => draft.channel);
  for (const [key, variants] of Object.entries(grouped)) {
    const [name, format] = channels[key];
    const section = node("section", undefined, "channel");
    const heading = node("div", undefined, "channel-heading");
    heading.append(node("h3", name), node("span", format, "muted"));
    const cards = node("div", undefined, "draft-grid");
    for (const draft of variants) cards.append(draftCard(draft));
    section.append(heading, cards);
    container.append(section);
  }
  const events = campaign.approvals ?? [];
  byId("approval-history").hidden = events.length === 0;
  byId("history-list").replaceChildren(...events.slice().reverse().map((event) => {
    const name = channels[event.channel][0];
    const time = new Date(event.at).toLocaleString();
    const action = { edit: "Edited hook", approve: "Approved", reject: "Rejected" }[event.action];
    return node("li", `${action} · ${name} ${event.label} · ${event.revision.slice(0, 8)} · ${time}`);
  }));
}

function draftCard(draft) {
  const card = node("article", undefined, "draft");
  const header = node("div", undefined, "draft-head");
  header.append(node("strong", draft.label === "A" ? "A · Founder hook" : "B · Buyer hook"));
  header.append(node("span", draft.status, `pill ${draft.status}`));

  const form = node("form");
  const hook = node("label", "Opening hook");
  const input = node("textarea");
  input.name = "hook";
  input.rows = 2;
  input.maxLength = 125;
  input.required = true;
  input.value = draft.hook;
  hook.append(input);
  const fixed = node("div", undefined, "fixed-copy");
  fixed.append(node("p", draft.body), node("p", draft.cta, "copy-cta"));

  const update = button("Save hook", "secondary");
  update.type = "submit";
  update.disabled = true;
  const approve = button(draft.status === "approved" ? "Approved" : "Approve", "compact", async () => {
    await reviewDraft(draft, "approve");
  });
  const reject = button("Reject", "secondary", async () => {
    await reviewDraft(draft, "reject");
  });
  function refreshActions() {
    const changed = input.value.trim() !== draft.hook;
    update.disabled = !changed;
    approve.disabled = changed || draft.status === "approved";
    reject.disabled = changed || draft.status === "rejected";
  }
  input.addEventListener("input", refreshActions);
  refreshActions();
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void run(update, reviewMessage, async () => {
      await api(`/api/variants/${draft.id}`, "PATCH", { revision: draft.revision, hook: input.value });
      await loadCampaign(state.current.id, { keepExport: false });
      status(reviewMessage, "Hook updated. Review the new revision before export.");
    });
  });
  const actions = node("div", undefined, "actions");
  actions.append(update, approve, reject);
  form.append(hook, fixed, actions);
  card.append(header, form);
  return card;
}

async function reviewDraft(draft, action) {
  const current = state.current.id;
  await api(`/api/variants/${draft.id}/${action}`, "POST", { revision: draft.revision });
  await loadCampaign(current, { keepExport: false });
  status(reviewMessage, action === "approve" ? "Draft approved for manual export." : "Draft rejected.");
}

function availableRevisions() {
  return state.summary?.rows.flatMap((row) => {
    const current = row.exported ? [{ ...row, older: false }] : [];
    const prior = row.history.map((revision) => ({ ...row, ...revision, older: true }));
    return [...current, ...prior];
  }) ?? [];
}

function targetKey(row) {
  return `${row.id}.${row.revision}`;
}

function selectedRevision(form) {
  const key = form.elements.variant.value;
  return availableRevisions().find((row) => targetKey(row) === key);
}

function syncObservationFields() {
  const row = selectedRevision(observationForm);
  byId("exposure-label").textContent = row ? channels[row.channel][2] : "Exposure";
  observationForm.elements.url.value = row?.receipt?.url ?? row?.observation?.url ?? "";
}

function syncReceiptFields() {
  const row = selectedRevision(receiptForm);
  if (!row) return;
  receiptForm.elements.url.value = row.receipt?.url ?? row.observation?.url ?? "";
  if (row.receipt) {
    const value = new Date(row.receipt.publishedAt);
    const local = new Date(value.getTime() - value.getTimezoneOffset() * 60_000);
    receiptForm.elements.publishedAt.value = local.toISOString().slice(0, 16);
  } else {
    receiptForm.elements.publishedAt.value = "";
  }
}

function renderSummary() {
  if (!state.summary) return;
  byId("learning-intro").textContent = state.summary.nextTest;
  const table = node("table");
  const head = node("thead");
  const headings = node("tr");
  for (const name of ["Draft", "Publication", "Exposure", "Link clicks", "Beta signups"]) headings.append(node("th", name));
  head.append(headings);
  const body = node("tbody");
  for (const row of state.summary.rows) {
    for (const view of [row, ...row.history.map((record) => ({ ...row, ...record, older: true }))]) {
      const tr = node("tr");
      const name = `${channels[view.channel][0]} ${view.label}${view.older ? ` · ${view.revision.slice(0, 8)}` : ""}`;
      const publication = node("td");
      if (view.receipt) publication.append(link("Owner-reported ↗", view.receipt.url));
      else if (view.observation) publication.append(link("Observation URL ↗", view.observation.url));
      else publication.textContent = "Pending";
      const exposure = view.observation?.impressions;
      const exposureText = exposure == null ? "Unknown" : `${exposure} ${view.observation.metric}`;
      tr.append(
        node("th", name), publication,
        node("td", exposureText),
        node("td", view.observation?.clicks ?? "Unknown"),
        node("td", view.optIns ?? "Unknown"),
      );
      body.append(tr);
    }
  }
  table.append(head, body);
  const wrapper = node("div", undefined, "table-wrap");
  wrapper.append(table);
  byId("metrics").replaceChildren(wrapper);

  const revisions = availableRevisions();
  for (const form of [receiptForm, observationForm]) {
    const previous = form.elements.variant.value;
    form.hidden = revisions.length === 0;
    form.elements.variant.replaceChildren(...revisions.map((row) => option(
      targetKey(row),
      `${channels[row.channel][0]} ${row.label}${row.older ? ` · prior ${row.revision.slice(0, 8)}` : ""}`,
    )));
    if (revisions.some((row) => targetKey(row) === previous)) form.elements.variant.value = previous;
  }
  syncObservationFields();
  syncReceiptFields();
}

async function loadCampaign(id, { keepExport = false } = {}) {
  const request = ++state.viewRequest;
  const [campaign, summary] = await Promise.all([
    api(`/api/campaigns/${id}`),
    api(`/api/campaigns/${id}/summary`),
  ]);
  if (request !== state.viewRequest) return;
  state.current = campaign;
  state.summary = summary;
  campaignSelect.value = campaign.id;
  const preview = byId("exported-copy");
  if (!keepExport) {
    preview.hidden = true;
    preview.replaceChildren();
  }
  renderReview();
  renderSummary();
}

function exportPreview(pack) {
  const preview = byId("exported-copy");
  preview.hidden = false;
  preview.replaceChildren(node("h3", "Ready for manual publishing"));
  for (const draft of pack.variants) {
    const item = node("details");
    item.append(node("summary", `${channels[draft.channel][0]} ${draft.label}`));
    item.append(node("pre", [draft.hook, draft.body, draft.cta, draft.betaUrl].join("\n\n"), "export-copy"));
    item.append(link("Open attributed beta link ↗", draft.betaUrl));
    if (draft.composerUrl) {
      item.append(document.createTextNode(" · "), link("Open X composer ↗", draft.composerUrl));
    } else if (draft.channel === "x") {
      item.append(node("p", "Set a public beta URL to include this link in the X composer.", "muted"));
    }
    preview.append(item);
  }
}

function downloadPack(pack) {
  const href = URL.createObjectURL(new Blob([JSON.stringify(pack, null, 2) + "\n"], { type: "application/json" }));
  const anchor = node("a");
  anchor.href = href;
  anchor.download = `growth-lab-${pack.campaignId.slice(0, 8)}.json`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

profileForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const message = byId("profile-message");
  void run(event.submitter, message, async () => {
    const data = formData(profileForm);
    state.profile = await api("/api/profile", "POST", { ...data, confirmed: profileForm.elements.confirmed.checked });
    renderProfile();
    status(message, "Profile and source saved.");
    status(byId("campaign-message"), "");
  });
});

campaignForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const message = byId("campaign-message");
  void run(event.submitter, message, async () => {
    const data = new FormData(campaignForm);
    const campaign = await api("/api/campaigns", "POST", {
      note: data.get("note"),
      goal: data.get("goal"),
      cta: data.get("cta"),
      parentId: data.get("parentId"),
      additionalChannels: data.getAll("video"),
    });
    state.campaigns = (await api("/api/workspace")).campaigns;
    await loadCampaign(campaign.id);
    renderLibrary();
    status(message, "Campaign ready for review.");
    byId("review").scrollIntoView({ block: "start" });
  });
});

narrativeSelect.addEventListener("change", loadSavedNote);
campaignSelect.addEventListener("change", () => run(campaignSelect, reviewMessage, () => loadCampaign(campaignSelect.value)));
byId("export-button").addEventListener("click", (event) => {
  void run(event.currentTarget, reviewMessage, async () => {
    const pack = await api(`${currentPath()}/export`);
    downloadPack(pack);
    await loadCampaign(pack.campaignId, { keepExport: true });
    exportPreview(pack);
    status(reviewMessage, `Exported ${pack.variants.length} approved ${pack.variants.length === 1 ? "draft" : "drafts"}.`);
  });
});

receiptForm.elements.variant.addEventListener("change", syncReceiptFields);
observationForm.elements.variant.addEventListener("change", syncObservationFields);

receiptForm.addEventListener("submit", (event) => {
  event.preventDefault();
  void run(event.submitter, observationMessage, async () => {
    const data = formData(receiptForm);
    const row = selectedRevision(receiptForm);
    await api("/api/receipts", "POST", {
      variantId: row.id, revision: row.revision, url: data.url,
      publishedAt: new Date(data.publishedAt).toISOString(),
    });
    await loadCampaign(state.current.id, { keepExport: true });
    status(observationMessage, "Publication recorded from your link.");
  });
});

observationForm.addEventListener("submit", (event) => {
  event.preventDefault();
  void run(event.submitter, observationMessage, async () => {
    const data = formData(observationForm);
    const row = selectedRevision(observationForm);
    await api("/api/observations", "POST", {
      variantId: row.id,
      revision: row.revision,
      url: data.url,
      asOf: new Date(data.asOf).toISOString(),
      impressions: data.impressions === "" ? null : Number(data.impressions),
      clicks: data.clicks === "" ? null : Number(data.clicks),
    });
    await loadCampaign(state.current.id, { keepExport: true });
    observationForm.elements.impressions.value = "";
    observationForm.elements.clicks.value = "";
    status(observationMessage, "Metrics snapshot recorded.");
  });
});

try {
  const saved = await api("/api/workspace");
  state.profile = saved.profile;
  state.campaigns = saved.campaigns;
  renderProfile();
  renderLibrary();
  if (state.profile) status(byId("campaign-message"), "");
  const requestedCampaign = new URLSearchParams(location.search).get("campaign");
  if (state.campaigns.length) {
    const target = state.campaigns.find(({ id }) => id === requestedCampaign) ?? state.campaigns[0];
    await loadCampaign(target.id);
    if (requestedCampaign && location.hash) {
      document.getElementById(location.hash.slice(1))?.scrollIntoView({ block: "start" });
    }
  }
} catch (error) {
  status(byId("profile-message"), error.message, true);
}
