// Pure mapping from a lead record to the breakthrough kit request.
// Shared by the owner leads page and its test. No DOM, no network.

export function kitRequestFromLead(lead, { pinch, founderName = "" } = {}) {
  const name = typeof lead?.name === "string" ? lead.name : "";
  const note = typeof lead?.note === "string" ? lead.note.trim() : "";
  return {
    pinch,
    lead: { name, product: note || "what you shipped", liveLink: "" },
    founder: { name: typeof founderName === "string" ? founderName : "" },
    meeting: { slots: [] },
  };
}
