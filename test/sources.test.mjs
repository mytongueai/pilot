import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import {
  extractDocument,
  isPublicIpv4,
  parseSourceHosts,
  retrievePublicSource,
  validateSourceUrl,
} from "../app/sources.mjs";

function response(statusCode, headers, chunks) {
  const res = new EventEmitter();
  res.statusCode = statusCode;
  res.headers = headers;
  res.resume = () => {};
  res.destroy = () => {};
  res.end = () => {};
  return { res, chunks };
}

function fakeRequest(buildResponse) {
  const calls = [];
  const request = (url, options, callback) => {
    const req = new EventEmitter();
    req.destroy = () => {};
    req.end = () => {
      calls.push({ url, options });
      const { res, chunks } = buildResponse(url, options);
      callback(res);
      for (const chunk of chunks ?? []) res.emit("data", Buffer.from(chunk));
      if (res.statusCode >= 200 && res.statusCode < 300) res.emit("end");
    };
    return req;
  };
  return { request, calls };
}

test("source URL validation and IPv4 checks reject private or credential-bearing destinations", () => {
  assert.equal(validateSourceUrl("https://docs.fireworks.ai/nexus/quickstart").ok, true);
  assert.equal(validateSourceUrl("https://ultra-fast-buildathon.fireworks.ai/rules").ok, true);
  assert.equal(validateSourceUrl("https://lrnrai.com/growth-lab").ok, true);

  for (const bad of [
    "http://docs.fireworks.ai/nexus/quickstart",
    "https://user:pass@docs.fireworks.ai/nexus/quickstart",
    "https://docs.fireworks.ai:8443/nexus/quickstart",
    "https://docs.fireworks.ai/nexus/quickstart?token=private",
    "https://127.0.0.1/private",
    "https://localhost/private",
    "https://[::1]/private",
    "https://docs.fireworks.ai/nexus/quickstart?email=founder@example.org",
  ]) {
    const result = validateSourceUrl(bad);
    assert.equal(result.ok, false, bad);
    assert.equal(result.code, "invalid", bad);
  }
  const unlisted = validateSourceUrl("https://unlisted.example.net/research");
  assert.equal(unlisted.ok, false);
  assert.equal(unlisted.code, "unlisted");
  assert.match(unlisted.reason, /allowed source list/i);
  const hosts = parseSourceHosts("extra.example.org, 127.0.0.1, localhost, second.example.org");
  assert.ok(hosts.includes("docs.fireworks.ai"));
  assert.ok(hosts.includes("extra.example.org"));
  assert.ok(hosts.includes("second.example.org"));
  assert.ok(!hosts.includes("127.0.0.1"));
  assert.ok(!hosts.includes("localhost"));
  assert.equal(validateSourceUrl("https://extra.example.org/page", hosts).ok, true);

  for (const address of [
    "0.0.0.0",
    "10.1.2.3",
    "100.64.0.1",
    "127.0.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "192.0.2.10",
    "192.168.1.1",
    "198.18.0.1",
    "224.0.0.1",
    "240.0.0.1",
  ]) {
    assert.equal(isPublicIpv4(address), false, address);
  }
  assert.equal(isPublicIpv4("93.184.216.34"), true);
  assert.equal(isPublicIpv4("8.8.8.8"), true);
  assert.equal(isPublicIpv4("not-an-ip"), false);
});

test("default retrieval path pins a validated public IPv4, labels excerpts, refuses private resolution and does not follow redirects", async () => {
  const html = "<html><head><title>Nexus quickstart</title></head><body><p>Install Nexus &amp; connect an agent.</p><script>alert('ignore')</script></body></html>";
  const { request, calls } = fakeRequest(() => {
    const { res } = response(200, { "content-type": "text/html; charset=utf-8" }, []);
    return { res, chunks: [html] };
  });
  const fetched = await retrievePublicSource("https://docs.fireworks.ai/nexus/quickstart", {
    lookup: async () => [{ address: "93.184.216.34", family: 4 }],
    request,
    timeoutMs: 1000,
  });
  assert.equal(fetched.status, "fetched");
  assert.equal(fetched.title, "Nexus quickstart");
  assert.match(fetched.excerpt, /Install Nexus & connect an agent/);
  assert.doesNotMatch(fetched.excerpt, /alert|ignore/);
  assert.equal(fetched.receipt.httpStatus, 200);
  assert.match(fetched.receipt.contentType, /text\/html/);
  assert.equal(fetched.receipt.contentHash.length, 64);
  assert.equal(fetched.receipt.bytes, Buffer.byteLength(html));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.headers.cookie, undefined);
  assert.equal(calls[0].options.headers.authorization, undefined);
  assert.equal(calls[0].options.rejectUnauthorized, undefined);
  let pinned;
  calls[0].options.lookup("docs.fireworks.ai", { all: true }, (error, addresses) => {
    assert.equal(error, null);
    pinned = addresses;
  });
  assert.deepEqual(pinned, [{ address: "93.184.216.34", family: 4 }]);
  let wrongHostError = null;
  calls[0].options.lookup("evil.example", { all: true }, (error) => { wrongHostError = error; });
  assert.ok(wrongHostError);

  let requested = false;
  const privateResult = await retrievePublicSource("https://docs.fireworks.ai/nexus/quickstart", {
    lookup: async () => [{ address: "127.0.0.1", family: 4 }],
    request: () => { requested = true; throw new Error("must not request"); },
    timeoutMs: 1000,
  });
  assert.equal(privateResult.status, "blocked");
  assert.match(privateResult.reason, /non-public IPv4/);
  assert.equal(requested, false);

  const redirect = fakeRequest(() => {
    const { res } = response(302, { location: "https://unlisted.example.net/", "content-type": "text/html" }, []);
    return { res, chunks: [] };
  });
  const redirected = await retrievePublicSource("https://docs.fireworks.ai/nexus/quickstart", {
    lookup: async () => [{ address: "93.184.216.34", family: 4 }],
    request: redirect.request,
    timeoutMs: 1000,
  });
  assert.equal(redirected.status, "blocked");
  assert.match(redirected.reason, /Redirects are not followed/);
  assert.equal(redirect.calls.length, 1);

  const extracted = extractDocument(html, "text/html; charset=utf-8");
  assert.equal(extracted.title, "Nexus quickstart");
  assert.match(extracted.excerpt, /Install Nexus & connect an agent/);
});

test("retrieval enforces text-only content, the download limit and a hard timeout", async () => {
  const lookup = async () => [{ address: "93.184.216.34", family: 4 }];
  const json = fakeRequest(() => {
    const { res } = response(200, { "content-type": "application/json" }, []);
    return { res, chunks: ["{}"] };
  });
  const wrongType = await retrievePublicSource("https://docs.fireworks.ai/nexus/quickstart", {
    lookup,
    request: json.request,
    timeoutMs: 1000,
  });
  assert.equal(wrongType.status, "blocked");
  assert.match(wrongType.reason, /plain-text or HTML/);

  const large = fakeRequest(() => {
    const { res } = response(200, { "content-type": "text/plain" }, []);
    return { res, chunks: ["0123456789abcdef"] };
  });
  const oversized = await retrievePublicSource("https://docs.fireworks.ai/nexus/quickstart", {
    lookup,
    request: large.request,
    maxBytes: 8,
    timeoutMs: 1000,
  });
  assert.equal(oversized.status, "blocked");
  assert.match(oversized.reason, /download limit/);

  const timedOut = await retrievePublicSource("https://docs.fireworks.ai/nexus/quickstart", {
    lookup: () => new Promise(() => {}),
    timeoutMs: 15,
  });
  assert.equal(timedOut.status, "blocked");
  assert.match(timedOut.reason, /timed out/);
});
