import { NextRequest, NextResponse } from "next/server";
export const runtime = "edge";
const MAX_REQUEST_BYTES = 256 * 1024;
const MAX_RESPONSE_BYTES = 1024 * 1024;
const TIMEOUT_MS = 15000;
const allowedMethods = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);
const blockedSuffixes = [".localhost", ".local", ".internal", ".lan", ".home", ".test", ".invalid"];
function isPrivateIpv4(address: string): boolean {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some(value => !Number.isInteger(value) || value < 0 || value > 255)) return true;
  const [a, b, c] = parts;
  return a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && (b === 168 || (b === 0 && c === 0) || (b === 0 && c === 2) || (b === 88 && c === 99) || (b === 168)))
    || (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100)))
    || (a === 203 && b === 0 && c === 113);
}
function isPublicIpv6(address: string): boolean {
  const value = address.toLowerCase().split("%")[0];
  const first = parseInt(value.split(":")[0] || "0", 16);
  if (!Number.isFinite(first) || first < 0x2000 || first > 0x3fff) return false;
  if (value.startsWith("2001:db8") || value.startsWith("2001:0000") || value.startsWith("2002:")) return false;
  return true;
}
function isIpLiteral(hostname: string): boolean {
  return hostname.startsWith("[") || /^[0-9.]+$/.test(hostname) || hostname.includes(":");
}
async function validatePublicDns(hostname: string): Promise<void> {
  const [aResponse, aaaaResponse] = await Promise.all([
    fetch("https://dns.google/resolve?name=" + encodeURIComponent(hostname) + "&type=A", { cache: "no-store" }),
    fetch("https://dns.google/resolve?name=" + encodeURIComponent(hostname) + "&type=AAAA", { cache: "no-store" })
  ]);
  if (!aResponse.ok || !aaaaResponse.ok) throw new Error("Public DNS validation failed. The relay refused the destination.");
  const [aData, aaaaData] = await Promise.all([aResponse.json(), aaaaResponse.json()]) as [{ Answer?: { type: number; data: string }[] }, { Answer?: { type: number; data: string }[] }];
  const records = [...(aData.Answer || []), ...(aaaaData.Answer || [])].filter(record => record.type === 1 || record.type === 28);
  if (!records.length) throw new Error("The destination hostname did not resolve to a public IP address.");
  for (const record of records) {
    const publicAddress = record.type === 1 ? !isPrivateIpv4(record.data) : isPublicIpv6(record.data);
    if (!publicAddress) throw new Error("The destination resolves to a private or reserved network address. The relay refused it.");
  }
}
function safeHeaders(input: unknown): Headers {
  const headers = new Headers();
  if (!input || typeof input !== "object" || Array.isArray(input)) return headers;
  const blocked = new Set(["host", "connection", "content-length", "transfer-encoding", "cookie", "set-cookie", "origin", "referer", "accept-encoding", "forwarded", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto"]);
  for (const [name, value] of Object.entries(input as Record<string, unknown>)) {
    if (blocked.has(name.toLowerCase()) || name.toLowerCase().startsWith("proxy-") || name.toLowerCase().startsWith("sec-")) continue;
    if (typeof value !== "string" || value.length > 4096 || /[\r\n]/.test(name + value)) continue;
    headers.set(name, value);
  }
  return headers;
}
function isAllowedOrigin(origin: string | null): origin is string {
  if (!origin) return false;
  return origin === "https://lenvik-swart.vercel.app"
    || origin === "http://localhost:3000"
    || origin === "http://127.0.0.1:3000";
}
function corsHeaders(origin: string): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin",
    "Cache-Control": "no-store"
  };
}
export async function OPTIONS(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!isAllowedOrigin(origin)) return new Response(null, { status: 403, headers: { "Cache-Control": "no-store" } });
  return new Response(null, { status: 204, headers: corsHeaders(origin) });
}
export async function POST(request: NextRequest) {
  const started = Date.now();
  try {
    const length = Number(request.headers.get("content-length") || 0);
    if (length > MAX_REQUEST_BYTES) return NextResponse.json({ error: "Request body exceeds the relay limit." }, { status: 413, headers: corsHeaders() });
    const input = await request.json() as { targetUrl?: unknown; method?: unknown; headers?: unknown; body?: unknown };
    if (typeof input.targetUrl !== "string" || input.targetUrl.length > 2048) return NextResponse.json({ error: "A targetUrl string is required." }, { status: 400, headers: corsHeaders() });
    let target: URL;
    try { target = new URL(input.targetUrl); } catch { return NextResponse.json({ error: "targetUrl must be a valid URL." }, { status: 400, headers: corsHeaders() }); }
    const hostname = target.hostname.toLowerCase().replace(/\.$/, "");
    if (target.protocol !== "https:" || target.username || target.password || target.port && target.port !== "443" || target.hash) {
      return NextResponse.json({ error: "Only public HTTPS destinations on port 443 are accepted." }, { status: 400, headers: corsHeaders() });
    }
    if (!hostname || isIpLiteral(hostname) || hostname === "localhost" || blockedSuffixes.some(suffix => hostname.endsWith(suffix)) || !hostname.includes(".")) {
      return NextResponse.json({ error: "Local, private, reserved, and IP-literal destinations are not accepted." }, { status: 403, headers: corsHeaders() });
    }
    const method = typeof input.method === "string" ? input.method.toUpperCase() : "POST";
    if (!allowedMethods.has(method)) return NextResponse.json({ error: "Unsupported HTTP method." }, { status: 405, headers: corsHeaders() });
    let body: string | undefined;
    if (input.body !== undefined && input.body !== null) body = typeof input.body === "string" ? input.body : JSON.stringify(input.body);
    if (body && new TextEncoder().encode(body).byteLength > MAX_REQUEST_BYTES) return NextResponse.json({ error: "Upstream request body exceeds the relay limit." }, { status: 413, headers: corsHeaders() });
    await validatePublicDns(hostname);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let upstream: Response;
    try {
      upstream = await fetch(target.toString(), { method, headers: safeHeaders(input.headers), body: ["GET", "DELETE"].includes(method) ? undefined : body, redirect: "manual", cache: "no-store", signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
    const responseBody = await upstream.text();
    if (new TextEncoder().encode(responseBody).byteLength > MAX_RESPONSE_BYTES) return NextResponse.json({ error: "Upstream response exceeded the 1 MB relay limit.", status: upstream.status, latencyMs: Date.now() - started }, { status: 502, headers: corsHeaders() });
    const latencyMs = Date.now() - started;
    const headers = { ...corsHeaders(), "X-Lenvik-Upstream-Status": String(upstream.status), "X-Lenvik-Latency-Ms": String(latencyMs) };
    if (upstream.status === 204 || upstream.status === 304) return new Response(null, { status: upstream.status, headers });
    return NextResponse.json({ status: upstream.status, latencyMs, body: responseBody }, { status: upstream.status, headers });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Relay request failed.";
    const status = detail.includes("aborted") ? 504 : detail.includes("private or reserved") || detail.includes("did not resolve") ? 403 : 502;
    return NextResponse.json({ error: detail, latencyMs: Date.now() - started }, { status, headers: corsHeaders() });
  }
}export async function POST(request: NextRequest) {
  const started = Date.now();
  const origin = request.headers.get("origin");
  if (!isAllowedOrigin(origin)) {
    return NextResponse.json({ error: "This relay only accepts requests from the Lenvik application origin." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  const headers = corsHeaders(origin);
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > MAX_REQUEST_BYTES) {
      return NextResponse.json({ error: "Request body exceeds the relay limit." }, { status: 413, headers });
    }
    let input: { targetUrl?: unknown; method?: unknown; headers?: unknown; body?: unknown };
    try { input = JSON.parse(raw) as typeof input; }
    catch { return NextResponse.json({ error: "The relay body must be valid JSON." }, { status: 400, headers }); }
    if (typeof input.targetUrl !== "string" || input.targetUrl.length > 2048) return NextResponse.json({ error: "A targetUrl string is required." }, { status: 400, headers });
    let target: URL;
    try { target = new URL(input.targetUrl); }
    catch { return NextResponse.json({ error: "targetUrl must be a valid URL." }, { status: 400, headers }); }
    const hostname = target.hostname.toLowerCase().replace(/\.$/, "");
    if (target.protocol !== "https:" || target.username || target.password || target.port && target.port !== "443" || target.hash) {
      return NextResponse.json({ error: "Only public HTTPS destinations on port 443 are accepted." }, { status: 400, headers });
    }
    if (!hostname || isIpLiteral(hostname) || hostname === "localhost" || blockedSuffixes.some(suffix => hostname.endsWith(suffix)) || !hostname.includes(".")) {
      return NextResponse.json({ error: "Local, private, reserved, and IP-literal destinations are not accepted." }, { status: 403, headers });
    }
    const method = typeof input.method === "string" ? input.method.toUpperCase() : "POST";
    if (!allowedMethods.has(method)) return NextResponse.json({ error: "Unsupported HTTP method." }, { status: 405, headers });
    let body: string | undefined;
    if (input.body !== undefined && input.body !== null) body = typeof input.body === "string" ? input.body : JSON.stringify(input.body);
    if (body && new TextEncoder().encode(body).byteLength > MAX_REQUEST_BYTES) {
      return NextResponse.json({ error: "Upstream request body exceeds the relay limit." }, { status: 413, headers });
    }
    await validatePublicDns(hostname);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let upstream: Response;
    try {
      upstream = await fetch(target.toString(), {
        method,
        headers: safeHeaders(input.headers),
        body: ["GET", "DELETE"].includes(method) ? undefined : body,
        redirect: "manual",
        cache: "no-store",
        signal: controller.signal
      });
    } finally {
      clearTimeout(timer);
    }
    const responseBody = await upstream.text();
    if (new TextEncoder().encode(responseBody).byteLength > MAX_RESPONSE_BYTES) {
      return NextResponse.json({
        error: "Upstream response exceeded the 1 MB relay limit.",
        status: upstream.status,
        latencyMs: Date.now() - started
      }, { status: 502, headers });
    }
    const latencyMs = Date.now() - started;
    const responseHeaders = {
      ...headers,
      "X-Lenvik-Upstream-Status": String(upstream.status),
      "X-Lenvik-Latency-Ms": String(latencyMs)
    };
    if (upstream.status === 204 || upstream.status === 205 || upstream.status === 304) {
      return new Response(null, { status: upstream.status, headers: responseHeaders });
    }
    return NextResponse.json({ status: upstream.status, latencyMs, body: responseBody }, { status: upstream.status, headers: responseHeaders });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Relay request failed.";
    const status = detail.includes("aborted") ? 504 : detail.includes("private or reserved") || detail.includes("did not resolve") ? 403 : 502;
    return NextResponse.json({ error: detail, latencyMs: Date.now() - started }, { status, headers });
  }
}
