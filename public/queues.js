const $ = (s) => document.querySelector(s);
const state = { tab: "email", leads: [], pinch: null };

async function api(path, options) {
  const res = await fetch(path, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "Request failed.");
  return data;
}
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toast.timer); toast.timer = setTimeout(() => t.classList.remove("show"), 1800);
}
const post = (path, body) => api(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

function inTab(lead) {
  const status = lead.status;
  if (state.tab === "email") return ["new", "replied"].includes(status);
  if (state.tab === "text") return status === "sprint_booked";
  if (state.tab === "alert") return status === "new" && !lead.nextAction;
  if (state.tab === "booking") return /book|invite|time/i.test(lead.nextAction || "") || status === "sprint_booked";
  return false;
}

function renderTabs() {
  document.querySelectorAll("#q-tabs .tab").forEach((b) => {
    const n = state.leads.filter((l) => {
      const keep = state.tab; state.tab = b.dataset.q; const ok = inTab(l); state.tab = keep; return ok;
    }).length;
    b.textContent = ({ email: "Email", text: "Text / DM", alert: "Alerts", publish: "Publish", booking: "Booking" })[b.dataset.q] + (n ? " · " + n : "");
    b.setAttribute("aria-selected", String(b.dataset.q === state.tab));
  });
}

function render() {
  renderTabs();
  const box = $("#queue-list"); box.innerHTML = "";
  if (state.tab === "publish") {
    box.appendChild(Object.assign(document.createElement("p"), { className: "empty", textContent: "No approved posts waiting here yet. Approved drafts live in the review board and are posted by hand." }));
    return;
  }
  const leads = state.leads.filter(inTab);
  if (!leads.length) {
    const msg = { email: "No leads waiting for a reply.", text: "No sprint reminders due. Book a sprint to fill this queue.", alert: "No new leads without a next action.", booking: "No booking requests waiting. Leads who ask for a time appear here." }[state.tab];
    box.appendChild(Object.assign(document.createElement("p"), { className: "empty", textContent: msg }));
    return;
  }
  for (const lead of leads) {
    const item = document.createElement("div"); item.className = "item";
    item.innerHTML = "<b>" + lead.name + "</b><small>" + (lead.source || "manual") + (lead.nextAction ? " · " + lead.nextAction : "") + (lead.nextActionAt ? " · " + lead.nextActionAt.slice(0, 10) : "") + "</small>";
    const draftBox = document.createElement("pre"); draftBox.className = "draft"; draftBox.hidden = true;
    const row = document.createElement("div"); row.className = "row";
    const draft = document.createElement("button"); draft.className = "btn"; draft.type = "button"; draft.textContent = state.tab === "text" ? "Draft text" : "Draft";
    draft.addEventListener("click", async () => {
      draft.disabled = true;
      try {
        const kit = await post("/api/breakthrough-kit", {
          pinch: state.pinch || "replies-freeze",
          lead: { name: lead.name.includes("@") ? "there" : lead.name, product: lead.note || "what you shipped", liveLink: "" },
          founder: { name: "" }, meeting: { slots: [] },
        });
        const body = state.tab === "text" ? kit.drafts.textReminder.body : kit.drafts.replyEmail.body;
        draftBox.textContent = body; draftBox.hidden = false;
      } catch (error) { toast(error.message); }
      draft.disabled = false;
    });
    row.appendChild(draft);
    const copy = document.createElement("button"); copy.className = "btn"; copy.type = "button"; copy.textContent = "Copy";
    copy.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(draftBox.textContent); copy.textContent = "Copied"; } catch { copy.textContent = "Select text"; }
      setTimeout(() => { copy.textContent = "Copy"; }, 1400);
    });
    row.appendChild(copy);
    const sent = document.createElement("button"); sent.className = "btn green"; sent.type = "button"; sent.textContent = "Mark sent";
    sent.addEventListener("click", async () => {
      try {
        const nextAt = new Date(Date.now() + 48 * 3600 * 1000).toISOString();
        await post("/api/leads/" + encodeURIComponent(lead.id) + "/events", { type: "reply", detail: "Reply sent by the founder" });
        await post("/api/leads/" + encodeURIComponent(lead.id) + "/events", { type: "next_action", nextAction: "Follow up", nextActionAt: nextAt });
        item.classList.add("done"); item.querySelectorAll("button").forEach((b) => { b.disabled = true; });
        toast("Marked sent. Next action set for 48 hours from now.");
      } catch (error) { toast(error.message); }
    });
    row.appendChild(sent);
    item.appendChild(draftBox); item.appendChild(row);
    box.appendChild(item);
  }
}

document.querySelectorAll("#q-tabs .tab").forEach((b) => b.addEventListener("click", () => { state.tab = b.dataset.q; render(); }));

async function load() {
  const [leads, pinches] = await Promise.all([api("/api/leads"), api("/api/pinches")]);
  state.leads = leads.leads; state.pinch = pinches.selected;
  render();
}
load().catch((error) => { $("#queue-list").textContent = error.message; });
