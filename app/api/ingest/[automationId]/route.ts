import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 256 * 1024;
const MAX_CLOCK_SKEW_SECONDS = 5 * 60;

type RouteContext = {
  params: Promise<{ automationId: string }>;
};

function json(body: Record<string, unknown>, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store, max-age=0" }
  });
}

function validAutomationId(value: string) {
  return /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(value);
}

/**
 * Signed intake protocol:
 * x-lenvik-timestamp: Unix time in seconds
 * x-lenvik-signature: sha256=<hex HMAC-SHA256(secret, timestamp + "." + rawBody)>
 *
 * This receiver authenticates and receipts events. It deliberately does not
 * claim to execute workflows that are stored only in a visitor's IndexedDB.
 */
export async function GET(_request: Request, context: RouteContext) {
  const { automationId } = await context.params;
  if (!validAutomationId(automationId)) {
    return json({ ok: false, error: "Invalid automation identifier." }, 400);
  }

  const secret = process.env.LENVIK_WEBHOOK_SECRET || "";
  const configured = Buffer.byteLength(secret, "utf8") >= 32;

  return json({
    ok: configured,
    configured,
    automationId,
    accepts: "POST",
    mode: "signed-intake",
    workflowExecution: "not-connected",
    note: configured
      ? "The signed webhook receiver is available. It verifies and receipts events; it does not execute automations stored in a browser workspace."
      : "Set LENVIK_WEBHOOK_SECRET to a random value of at least 32 characters to enable signed webhook intake."
  }, configured ? 200 : 503);
}

export async function POST(request: Request, context: RouteContext) {
  const { automationId } = await context.params;
  if (!validAutomationId(automationId)) {
    return json({ ok: false, error: "Invalid automation identifier." }, 400);
  }

  const secret = process.env.LENVIK_WEBHOOK_SECRET || "";
  if (Buffer.byteLength(secret, "utf8") < 32) {
    return json({ ok: false, error: "Signed webhook intake is not configured." }, 503);
  }

  const contentType = request.headers.get("content-type") || "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return json({ ok: false, error: "Send an application/json request body." }, 415);
  }

  const declaredLength = Number(request.headers.get("content-length") || "0");
  if (declaredLength > MAX_BODY_BYTES) {
    return json({ ok: false, error: "Webhook payload exceeds the 256 KB limit." }, 413);
  }

  const rawBody = await request.text();
  if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) {
    return json({ ok: false, error: "Webhook payload exceeds the 256 KB limit." }, 413);
  }

  const timestamp = request.headers.get("x-lenvik-timestamp") || "";
  const suppliedSignature = (request.headers.get("x-lenvik-signature") || "").replace(/^sha256=/i, "").trim();
  if (!/^\d{10}$/.test(timestamp) || !/^[a-f0-9]{64}$/i.test(suppliedSignature)) {
    return json({ ok: false, error: "Missing or malformed Lenvik signature headers." }, 401);
  }

  const timestampSeconds = Number(timestamp);
  if (!Number.isSafeInteger(timestampSeconds) || Math.abs(Math.floor(Date.now() / 1000) - timestampSeconds) > MAX_CLOCK_SKEW_SECONDS) {
    return json({ ok: false, error: "Webhook timestamp is outside the allowed five-minute window." }, 401);
  }

  const expectedSignature = createHmac("sha256", secret)
    .update(timestamp + "." + rawBody, "utf8")
    .digest();
  const receivedSignature = Buffer.from(suppliedSignature, "hex");
  if (receivedSignature.length !== expectedSignature.length || !timingSafeEqual(expectedSignature, receivedSignature)) {
    return json({ ok: false, error: "Webhook signature verification failed." }, 401);
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return json({ ok: false, error: "Webhook body is not valid JSON." }, 400);
  }

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return json({ ok: false, error: "Webhook body must be a JSON object." }, 400);
  }

  const payloadHash = createHash("sha256").update(rawBody, "utf8").digest("hex");
  const eventId = createHash("sha256")
    .update(automationId + "." + timestamp + "." + payloadHash, "utf8")
    .digest("hex")
    .slice(0, 24);
  const receivedAt = new Date().toISOString();

  console.info("[Lenvik webhook intake]", JSON.stringify({
    automationId,
    eventId,
    payloadSha256: payloadHash,
    receivedAt
  }));

  return json({
    ok: true,
    accepted: true,
    automationId,
    eventId,
    payloadSha256: payloadHash,
    receivedAt,
    workflowExecution: "not-connected",
    note: "The event signature was verified and a receipt was issued. This endpoint does not execute browser-stored workflows."
  }, 202);
}
