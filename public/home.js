const $ = (s) => document.querySelector(s);
const state = { pinches: [], selected: null, queue: null, funnel: null, leads: [] };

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
function timeOf(iso) {
  if (!iso) return "no date";
  const d = new Date(iso);
  return d.toLocaleDateString([], { month: "short", day: "numeric" }) + " " + d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function renderPinch() {
  const strip = $("#pinch-strip"); strip.innerHTML = "";
  state.pinches.forEach((k) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "kchip" + (k.id === state.selected ? " sel" : "");
    b.textContent = k.label;
    b.addEventListener("click", async () => {
      await api("/api/pinches/select", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pinch: k.id }) });
      state.selected = k.id; renderPinch(); toast("Pinch set: " + k.label);
    });
    strip.appendChild(b);
  });
  const pinch = state.pinches.find((k) => k.id === state.selected);
  if (pinch) {
    $("#pinch-gate").textContent = pinch.gate;
    $("#pinch-aim").textContent = "Aim: " + pinch.aim;
    $("#subline").textContent = "Your pinch: " + pinch.label.toLowerCase() + ". " + pinch.aim;
  } else {
    $("#pinch-gate").textContent = "";
    $("#pinch-aim").textContent = "Pick the one that is stuck this week. The campaign aims at it.";
    $("#subline").textContent = "Pick your pinch and work today's next actions.";
  }
}

function renderToday() {
  const box = $("#today"); box.innerHTML = "";
  const q = state.queue;
  const due = [...q.overdue, ...q.today];
  $("#today-count").textContent = due.length ? due.length + " due" : "";
  if (!due.length) {
    box.appendChild(Object.assign(document.createElement("p"), { className: "empty", textContent: "Nothing due today. Upcoming: " + q.upcoming.length + " · unscheduled: " + q.unscheduled.length + "." }));
  }
  for (const lead of due) {
    const item = document.createElement("div"); item.className = "item";
    const when = lead.nextActionAt && lead.nextActionAt.slice(0, 10) < q.date ? "Overdue" : "Today";
    item.innerHTML = "<b>" + lead.name + "</b><small>" + when + " · " + (lead.nextAction || "no next action") + " · " + (lead.source || "manual") + "</small>";
    const row = document.createElement("div"); row.className = "row";
    const open = document.createElement("a"); open.className = "btn"; open.href = "/leads"; open.textContent = "Open lead";
    row.appendChild(open);
    if (lead.nextAction) {
      const done = document.createElement("button"); done.className = "btn green"; done.type = "button"; done.textContent = "Mark done";
      done.addEventListener("click", async () => {
        const nextAt = new Date(Date.now() + 2 * 24 * 3600 * 1000).toISOString();
        await api("/api/leads/" + encodeURIComponent(lead.id) + "/events", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "next_action", nextAction: "Follow up", nextActionAt: nextAt }) });
        item.classList.add("done"); done.disabled = true; toast("Done. Next action set for " + timeOf(nextAt) + ".");
      });
      row.appendChild(done);
    }
    item.appendChild(row);
    box.appendChild(item);
  }
}

function renderGates() {
  const leads = state.leads;
  const total = state.funnel ? state.funnel.total : { views: 0, clicks: 0, leads: 0 };
  const hasLead = leads.length > 0;
  const hasConversation = leads.some((l) => ["sprint_booked", "sprint_done", "paying"].includes(l.status));
  const hasCustomer = leads.some((l) => l.status === "paying");
  const gates = [
    ["First post out", null],
    ["First lead", hasLead],
    ["First conversation", hasConversation],
    ["First customer", hasCustomer],
  ];
  const box = $("#gates"); box.innerHTML = "";
  let nextShown = false;
  for (const [name, ok] of gates) {
    const g = document.createElement("span");
    if (ok === null) { g.className = "gate"; g.textContent = "· " + name + " (log posts to confirm)"; }
    else if (ok) { g.className = "gate open"; g.textContent = "✓ " + name; }
    else if (!nextShown) { g.className = "gate next"; g.textContent = "Next: " + name; nextShown = true; }
    else { g.className = "gate"; g.textContent = name; }
    box.appendChild(g);
  }
  const tot = $("#funnel-totals"); tot.innerHTML = "";
  for (const [label, value] of [["Views", total.views], ["Clicks", total.clicks], ["Leads", total.leads]]) {
    const s = document.createElement("span"); s.className = "pill"; s.textContent = label + " " + value; tot.appendChild(s);
  }
}

async function load() {
  const [pinches, queue, funnel, leads] = await Promise.all([
    api("/api/pinches"), api("/api/leads/queue"), api("/api/founder-page/funnel"), api("/api/leads"),
  ]);
  state.pinches = pinches.pinches; state.selected = pinches.selected;
  state.queue = queue; state.funnel = funnel; state.leads = leads.leads;
  renderPinch(); renderToday(); renderGates();
}
load().catch((error) => { $("#subline").textContent = error.message; });
