import { kitRequestFromLead } from "./lead-kit.js";

const $ = (s) => document.querySelector(s);
let selectedId = null;

async function api(path, options) {
  const res = await fetch(path, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "Request failed.");
  return data;
}

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === "text") node.textContent = value;
    else if (key === "class") node.className = value;
    else node.setAttribute(key, value);
  }
  for (const child of children) node.appendChild(child);
  return node;
}

function timeOf(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  return d.toLocaleDateString([], { month: "short", day: "numeric" }) + " " + d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

async function loadQueue() {
  const queue = await api("/api/leads/queue");
  $("#queue-date").textContent = "as of " + queue.date;
  const list = $("#lead-list");
  list.innerHTML = "";
  const buckets = [
    ["Overdue", queue.overdue],
    ["Today", queue.today],
    ["Upcoming", queue.upcoming],
    ["Unscheduled", queue.unscheduled],
  ];
  let any = false;
  for (const [label, leads] of buckets) {
    if (!leads.length) continue;
    any = true;
    list.appendChild(el("div", { class: "bucket", text: label + " · " + leads.length }));
    for (const lead of leads) {
      const button = el("button", { class: "lead" + (lead.id === selectedId ? " sel" : ""), type: "button" }, [
        el("span", {}, [
          el("b", { text: lead.name }),
          el("small", { text: (lead.source || "manual") + (lead.nextAction ? " · " + lead.nextAction : "") }),
        ]),
        el("span", { class: "when", text: lead.nextActionAt ? timeOf(lead.nextActionAt) : "no date" }),
      ]);
      button.addEventListener("click", () => selectLead(lead.id));
      list.appendChild(button);
    }
  }
  if (!any) list.appendChild(el("p", { class: "empty", text: "No leads yet. A beta signup or a new lead appears here." }));
}

async function selectLead(id) {
  selectedId = id;
  const lead = await api("/api/leads/" + encodeURIComponent(id));
  $("#detail-empty").hidden = true;
  $("#detail-body").hidden = false;
  $("#detail-name").textContent = lead.name;
  $("#detail-status").textContent = lead.status.replaceAll("_", " ");
  $("#detail-meta").textContent = [lead.email, lead.source, lead.ref ? "ref " + lead.ref.slice(0, 10) : ""].filter(Boolean).join(" · ");
  $("#detail-next").textContent = lead.nextAction ? "Next: " + lead.nextAction + (lead.nextActionAt ? " · " + timeOf(lead.nextActionAt) : "") : "No next action yet.";
  const timeline = $("#detail-timeline");
  timeline.innerHTML = "";
  for (const event of lead.timeline) {
    timeline.appendChild(el("li", {}, [el("time", { text: timeOf(event.at) }), el("span", { text: event.type + ": " + event.detail })]));
  }
  $("#kit-output").hidden = true;
  $("#kit-output").innerHTML = "";
  $("#kit-status").textContent = "";
  await loadQueue();
}

async function draftReply() {
  const button = $("#draft-reply");
  button.disabled = true;
  $("#kit-status").textContent = "Drafting…";
  try {
    const [lead, pinches] = await Promise.all([api("/api/leads/" + encodeURIComponent(selectedId)), api("/api/pinches")]);
    const payload = kitRequestFromLead(lead, { pinch: pinches.selected ?? "replies-freeze", founderName: "" });
    const kit = await api("/api/breakthrough-kit", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const out = $("#kit-output");
    out.innerHTML = "";
    out.hidden = false;
    const blocks = [
      ["Reply email", kit.drafts.replyEmail.subject, kit.drafts.replyEmail.body],
      ["Follow-up · 48h", kit.drafts.followUpEmail.subject, kit.drafts.followUpEmail.body],
      ["Text reminder", kit.drafts.textReminder.body.length + " chars", kit.drafts.textReminder.body],
      [kit.drafts.callScript.title, kit.drafts.callScript.duration, kit.drafts.callScript.body],
      ["Meeting line", kit.meeting.source, kit.meeting.line],
    ];
    for (const [title, meta, body] of blocks) {
      const copy = el("button", { class: "copy", type: "button", text: "Copy" });
      copy.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(body); copy.textContent = "Copied"; } catch { copy.textContent = "Select text"; }
      });
      out.appendChild(el("div", { class: "draft" }, [
        el("h3", {}, [el("span", { text: title }), el("span", { text: meta })]),
        el("pre", { text: body }),
        copy,
      ]));
    }
    $("#kit-status").textContent = "Drafts only. You send by hand.";
  } catch (error) {
    $("#kit-status").textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

$("#draft-reply").addEventListener("click", draftReply);
loadQueue().catch((error) => { $("#lead-list").textContent = error.message; });
