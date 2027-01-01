import { NextResponse } from "next/server";

type Category = "Finance" | "Logistics" | "Sales" | "Support" | "Operations";
type FlowResult = {
  mode: "workflow";
  reply: string;
  intent: string;
  title: string;
  category: Category;
  steps: { trigger: string; reader: string; checks: string; action: string };
  goodSample: Record<string, unknown>;
  badSample: Record<string, unknown>;
};
type RequestBody = {
  message?: string;
  currentIntent?: string;
  messages?: Array<{ role?: string; content?: string }>;
  inputData?: unknown;
  userApiKey?: string;
  userApiProvider?: "groq" | "gemini";
  userApiModel?: string;
};

const CHAT_REPLY = "Hey! Tell me one repetitive task you hate doing, like checking invoice totals, sorting leads, or comparing shipping weights, and I will build the 4-step workflow for you.";
const CATEGORIES: Category[] = ["Finance", "Logistics", "Sales", "Support", "Operations"];

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function clean(value: unknown, max = 500): string {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : "";
}
function isCasualMessage(message: string): boolean {
  return /^(hi|hey|hello|help|yo|hiya|good morning|good afternoon|good evening|what can you do)[.!?\s]*$/i.test(message);
}
function detectCategory(text: string): Category {
  const value = text.toLowerCase();
  if (/\b(invoice|billing|payment|expense|purchase order|tax|accounting|reconcile)\b/.test(value)) return "Finance";
  if (/\b(freight|shipment|shipping|container|bill of lading|packing list|cargo|weight|delivery|logistics)\b/.test(value)) return "Logistics";
  if (/\b(lead|sales|prospect|crm|pipeline|qualification)\b/.test(value)) return "Sales";
  if (/\b(support|ticket|customer service|complaint|sla|help desk)\b/.test(value)) return "Support";
  return "Operations";
}
function titleFor(category: Category): string {
  switch (category) {
    case "Finance": return "Invoice Total Verification";
    case "Logistics": return "Freight Record Validation";
    case "Sales": return "Lead Qualification Check";
    case "Support": return "Support Ticket Triage";
    default: return "Operations Data Check";
  }
}
function samplesFor(category: Category): { goodSample: Record<string, unknown>; badSample: Record<string, unknown> } {
  if (category === "Finance") {
    const goodSample = {
      id: "INV-2027-014", entity: "Northstar Supply", invoiceNumber: "NS-014",
      amount: 1296, subtotal: 1200, tax: 96, total: 1296, currency: "USD",
      date: "2027-01-01",
      lineItems: [
        { description: "Packing materials", quantity: 2, unitPrice: 250 },
        { description: "Freight service", quantity: 1, unitPrice: 700 }
      ]
    };
    return { goodSample, badSample: { ...goodSample, id: "INV-2027-015", amount: 1396, total: 1396 } };
  }
  if (category === "Logistics") {
    const goodSample = {
      id: "BL-2027-014", entity: "Meridian Freight", amount: 28500, currency: "USD",
      containerNumber: "MSKU1234562", grossWeightKg: 18750, netWeightKg: 17400,
      packageCount: 120, eta: "2027-01-04"
    };
    return { goodSample, badSample: { ...goodSample, id: "BL-2027-015", grossWeightKg: 16800, netWeightKg: 17400 } };
  }
  if (category === "Sales") {
    const goodSample = {
      id: "LEAD-2027-014", entity: "Aster Labs", amount: 75000, budget: 75000,
      companyDomain: "asterlabs.example", email: "buyer@asterlabs.example", source: "website"
    };
    return { goodSample, badSample: { ...goodSample, id: "LEAD-2027-015", amount: -75000, companyDomain: "not a domain" } };
  }
  if (category === "Support") {
    const goodSample = {
      id: "TICKET-2027-014", entity: "Aster Labs", amount: 0,
      message: "The shipment status has not updated. Please check the latest scan.",
      urgency: "normal", highRisk: false
    };
    return { goodSample, badSample: { ...goodSample, id: "TICKET-2027-015", highRisk: true, urgency: "high" } };
  }
  const goodSample = { id: "OPS-2027-014", entity: "Northstar Supply", amount: 120, currency: "USD", date: "2027-01-01", status: "ready" };
  return { goodSample, badSample: { ...goodSample, id: "OPS-2027-015", amount: -120, status: "invalid" } };
}
function localFallback(intent: string, message: string): FlowResult {
  const task = clean(intent || message, 3000) || "Review incoming business records";
  const category = detectCategory(task);
  const samples = samplesFor(category);
  const trigger = category === "Finance" ? "When an invoice or payment record arrives."
    : category === "Logistics" ? "When a shipment document or freight record arrives."
    : category === "Sales" ? "When a new lead enters the sales process."
    : category === "Support" ? "When a customer message or support ticket arrives."
    : "When a new business record or file is submitted.";
  const reader = category === "Finance" ? "Read invoice ID, vendor, currency, line items, subtotal, tax, and total."
    : category === "Logistics" ? "Read shipment references, container details, package counts, and gross and net weights."
    : category === "Sales" ? "Read lead ID, company, contact details, budget, and company domain."
    : category === "Support" ? "Read ticket ID, customer, message, urgency, and service details."
    : "Read the record ID, owner, date, amount, status, and source fields.";
  const checks = category === "Finance" ? "Recalculate line items, compare subtotal plus tax with the total, check currency and date, and flag missing or repeated invoice details."
    : category === "Logistics" ? "Check required shipment references, verify gross weight is not below net weight, and validate container and cargo fields."
    : category === "Sales" ? "Check the lead ID, company name, contact format, and company domain before routing."
    : category === "Support" ? "Check ticket details, identify urgent or high-risk cases, and hold uncertain cases for a human review."
    : "Check required fields, valid dates, non-negative values, and record consistency.";
  const action = "Save the result and route failed or uncertain records to Needs Approval. Send an external alert only after the checks pass and a destination is connected.";
  return {
    mode: "workflow",
    reply: "I built a four-step " + category.toLowerCase() + " workflow with sample records you can test now.",
    intent: task, title: titleFor(category), category,
    steps: { trigger, reader, checks, action },
    ...samples
  };
}
function makePrompt(body: RequestBody, intent: string, message: string): string {
  const history = Array.isArray(body.messages) ? body.messages.slice(-8).map(item => ({
    role: item.role === "assistant" ? "assistant" : "user",
    content: clean(item.content, 1600)
  })) : [];
  let inputData = "";
  if (body.inputData !== undefined) {
    try { inputData = JSON.stringify(body.inputData).slice(0, 10000); } catch { inputData = ""; }
  }
  return [
    "Current workflow request: " + intent,
    body.currentIntent && body.currentIntent !== intent ? "Existing workflow context: " + clean(body.currentIntent, 3000) : "",
    "Newest user instruction: " + message,
    history.length ? "Recent chat history: " + JSON.stringify(history) : "",
    inputData ? "Data supplied for analysis: " + inputData : "",
    "Build or update the workflow. Keep earlier requirements unless the newest instruction changes them."
  ].filter(Boolean).join("\n\n");
}
function normalizeFlow(value: unknown, intent: string): FlowResult | null {
  const item = record(value);
  const steps = record(item.steps);
  const category = CATEGORIES.includes(item.category as Category) ? item.category as Category : null;
  const goodSample = record(item.goodSample);
  const badSample = record(item.badSample);
  const reply = clean(item.reply, 280);
  const title = clean(item.title, 90);
  if (!category || !reply || !title || !Object.keys(goodSample).length || !Object.keys(badSample).length) return null;
  const stepValues = {
    trigger: clean(steps.trigger, 500),
    reader: clean(steps.reader, 500),
    checks: clean(steps.checks, 700),
    action: clean(steps.action, 500)
  };
  if (Object.values(stepValues).some(value => !value)) return null;
  const updatedIntent = clean(item.intent, 3000) || intent;
  const wordCount = title.split(/\s+/).filter(Boolean).length;
  if (wordCount < 3 || wordCount > 5) return null;
  return { mode: "workflow", reply, intent: updatedIntent, title, category, steps: stepValues, goodSample, badSample };
}
function extractJson(text: string): unknown {
  const trimmed = text.trim().replace(/^\x60{3}(?:json)?\s*/i, "").replace(/\s*\x60{3}$/, "");
  return JSON.parse(trimmed);
}

const SYSTEM_PROMPT = [
  "You are Lenvik, a precise business workflow builder. Use short, plain English.",
  "Return one JSON object only. Do not include markdown or code.",
  "The response must have exactly these fields: mode, reply, intent, title, category, steps, goodSample, badSample.",
  "intent must be a complete updated instruction that keeps earlier requirements and applies the newest change.",
  'mode must be "workflow". reply must be one short human sentence describing the build or update.',
  "title must contain 3 to 5 words. category must be exactly one of Finance, Logistics, Sales, Support, Operations.",
  "steps must contain four concise strings named trigger, reader, checks, and action.",
  "goodSample and badSample must be realistic JSON objects tailored to the user's exact task. Both need a stable id, an entity name, and a finite non-negative amount when relevant. The good record must pass the described checks. The bad record must contain one clear, realistic mistake that the checks will catch.",
  "For invoice work, line items must add up to subtotal and subtotal plus tax must equal total in goodSample. Make one total or line-item mismatch in badSample.",
  "For shipping or freight work, include grossWeightKg and netWeightKg when weights matter. For support work, use ticket fields. For sales work, use lead and company fields.",
  "Never claim an external action has been sent, never invent a connected service, and never include API keys, secrets, URLs with credentials, or executable code."
].join("\n");

export async function POST(request: Request) {
  let reqBody: RequestBody;
  try { reqBody = record(await request.json()) as RequestBody; }
  catch { return NextResponse.json({ error: "Send a valid JSON request." }, { status: 400 }); }

  const message = clean(reqBody.message, 4000);
  const currentIntent = clean(reqBody.currentIntent, 3000);
  const previousUserTurn = Array.isArray(reqBody.messages) && reqBody.messages.slice(0, -1).some(item => item.role === "user");
  const intent = previousUserTurn && currentIntent && message
    ? currentIntent + " Follow-up: " + message
    : message || currentIntent || "Review the supplied business data";
  if (!message && !reqBody.inputData && !currentIntent) {
    return NextResponse.json({ error: "Describe the task or add data to review." }, { status: 400 });
  }
  if (isCasualMessage(message)) return NextResponse.json({ mode: "chat", reply: CHAT_REPLY });

  const userApiKey = clean(reqBody.userApiKey, 2048);
  const provider = reqBody.userApiProvider === "gemini" ? "gemini" : "groq";
  const prompt = makePrompt(reqBody, intent, message || "Build the workflow for the supplied data");
  const fallback = () => NextResponse.json(localFallback(intent, message));

  if (provider === "gemini" && userApiKey) {
    const model = clean(reqBody.userApiModel, 120) || "gemini-2.5-flash";
    try {
      const response = await fetch(
        "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent",
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": userApiKey },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: "application/json", temperature: 0.2, maxOutputTokens: 1600 }
          }),
          cache: "no-store"
        }
      );
      if (response.status === 429) return fallback();
      if (!response.ok) return NextResponse.json({ error: "Gemini could not build this flow. Check the key, model name, and provider limits." }, { status: 502 });
      const payload = await response.json() as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
      const text = payload.candidates?.[0]?.content?.parts?.map(part => part.text || "").join("") || "";
      const normalized = normalizeFlow(extractJson(text), intent);
      if (!normalized) return NextResponse.json({ error: "Gemini returned an incomplete workflow. Please send the request again." }, { status: 502 });
      return NextResponse.json(normalized);
    } catch {
      return NextResponse.json({ error: "Gemini could not be reached. Check the connection and try again." }, { status: 502 });
    }
  }

  const apiKey = reqBody.userApiKey || process.env.GROQ_API_KEY;
  if (!apiKey) return fallback();

  try {
    const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + apiKey },
      body: JSON.stringify({
        model: "llama-3.3-70b-versatile",
        temperature: 0.2,
        max_tokens: 1800,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: prompt }
        ]
      }),
      cache: "no-store"
    });
    if (response.status === 429) return fallback();
    if (!response.ok) return NextResponse.json({ error: "Groq could not build this flow. Check the key and provider limits." }, { status: 502 });
    const payload = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
    const content = payload.choices?.[0]?.message?.content || "";
    const normalized = normalizeFlow(extractJson(content), intent);
    if (!normalized) return NextResponse.json({ error: "Groq returned an incomplete workflow. Please send the request again." }, { status: 502 });
    return NextResponse.json(normalized);
  } catch {
    return NextResponse.json({ error: "The workflow service could not be reached. Please try again." }, { status: 502 });
  }
}
