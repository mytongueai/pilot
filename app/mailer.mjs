// Sends the one-time sign-in email through Resend. Plain text only: no pixel, no rewritten links.
export function createMailer({ apiKey, from, fetch: send = fetch }) {
  if (!apiKey || !from) throw new Error("The mailer needs an API key and a from address.");
  return async function sendSignInEmail({ to, link, minutes }) {
    const text = [
      "Open this link to sign in to your Pilot workspace:",
      "",
      link,
      "",
      `It works once and stops working after ${minutes} minutes.`,
      "If you did not ask for it, ignore this email. Nobody can sign in without the link.",
      "",
      "Eric, Pilot",
    ].join("\n");
    const response = await send("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ from, to: [to], subject: "Your Pilot sign-in link", text }),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(`The email service refused the message (${response.status}).`);
  };
}
