// Server-side client classification for page views and link clicks.
// Reads only the request's user agent string; stores the derived app and
// device labels, never the user agent, address or any identifier.

export function detectClient(userAgent = "") {
  const ua = typeof userAgent === "string" ? userAgent : "";
  let app = "Browser";
  if (/Instagram/i.test(ua)) app = "Instagram";
  else if (/FBAN|FBAV|FB_IAB/i.test(ua)) app = "Facebook";
  else if (/LinkedInApp/i.test(ua)) app = "LinkedIn";
  else if (/musical_ly|BytedanceWebview|TikTok/i.test(ua)) app = "TikTok";
  else if (/Twitter|TwitterAndroid/i.test(ua)) app = "X";
  const device = /Mobile|Android|iPhone|iPad|iPod/i.test(ua) ? "mobile" : "desktop";
  return { app, device };
}
