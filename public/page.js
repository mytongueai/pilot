// Sales landing page: waiting list form posts to the existing beta intake with ref attribution.
const form = document.querySelector("#waitlist-form");
const status = document.querySelector("#waitlist-status");

form?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = form.querySelector("button");
  button.disabled = true;
  status.textContent = "";
  try {
    const response = await fetch("/api/beta", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: form.elements.email.value,
        consent: form.elements.consent.checked,
        attribution: (() => { const q = new URLSearchParams(location.search); return q.get("ref") ?? q.get("r"); })(),
      }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    form.reset();
    status.textContent = "You are on the waiting list. I reply to every request.";
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});
