export type ConnectorId = "slack" | "discord" | "telegram" | "teams" | "sheets" | "airtable" | "notion" | "hubspot" | "resend" | "custom";
export type ConnectorTemplate = {
  id: ConnectorId;
  name: string;
  description: string;
  method: "GET" | "POST" | "PATCH";
  urlHint: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  notes: string;
};
export const connectorTemplates: ConnectorTemplate[] = [
  { id: "slack", name: "Slack Incoming Webhook", description: "Post a Block Kit summary to a Slack channel.", method: "POST", urlHint: "https://hooks.slack.com/services/...", headers: { "Content-Type": "application/json" }, body: { text: "Lenvik test event", blocks: [{ type: "section", text: { type: "mrkdwn", text: "*Lenvik test event*\nConnector delivery check." } }] }, notes: "Paste the Slack incoming webhook URL. Sending the test posts a real message to that channel." },
  { id: "discord", name: "Discord Webhook", description: "Send an embed card to a Discord channel.", method: "POST", urlHint: "https://discord.com/api/webhooks/...", headers: { "Content-Type": "application/json" }, body: { content: "Lenvik test event", embeds: [{ title: "Connector delivery check", description: "A real test message sent by Lenvik." }] }, notes: "Paste the Discord webhook URL. Sending the test posts a real message to that channel." },
  { id: "telegram", name: "Telegram Bot API", description: "Send a message using your bot endpoint.", method: "POST", urlHint: "https://api.telegram.org/bot.../sendMessage", headers: { "Content-Type": "application/json" }, body: { chat_id: "REPLACE_WITH_CHAT_ID", text: "Lenvik connector test" }, notes: "The bot token is part of the endpoint URL. Replace the chat_id placeholder before sending." },
  { id: "teams", name: "Microsoft Teams Webhook", description: "Post an Adaptive Card through a Teams workflow webhook.", method: "POST", urlHint: "https://...", headers: { "Content-Type": "application/json" }, body: { type: "message", attachments: [{ contentType: "application/vnd.microsoft.card.adaptive", content: { "$schema": "http://adaptivecards.io/schemas/adaptive-card.json", type: "AdaptiveCard", version: "1.4", body: [{ type: "TextBlock", text: "Lenvik connector test", weight: "Bolder", size: "Medium" }, { type: "TextBlock", text: "The outbound relay is reachable.", wrap: true }] } }] }, notes: "Use a Teams Workflows webhook URL configured to accept an Adaptive Card request." },
  { id: "sheets", name: "Google Sheets Apps Script", description: "Send a JSON row to an Apps Script web app.", method: "POST", urlHint: "https://script.google.com/macros/s/.../exec", headers: { "Content-Type": "application/json" }, body: { source: "lenvik", event: "connector_test", sentAt: "ISO_TIMESTAMP" }, notes: "Deploy your Apps Script web app to accept POST requests. The test creates a real row only if your script is written to do so." },
  { id: "airtable", name: "Airtable REST API", description: "Create a test record in a configured table.", method: "POST", urlHint: "https://api.airtable.com/v0/BASE_ID/TABLE_ID", headers: { "Content-Type": "application/json", Authorization: "Bearer YOUR_AIRTABLE_TOKEN" }, body: { records: [{ fields: { Name: "Lenvik connector test", Status: "Test" } }] }, notes: "Replace the token and endpoint, and map fields to your table. This test creates a real record." },
  { id: "notion", name: "Notion API", description: "Create a page in a selected database.", method: "POST", urlHint: "https://api.notion.com/v1/pages", headers: { "Content-Type": "application/json", Authorization: "Bearer YOUR_NOTION_TOKEN", "Notion-Version": "2022-06-28" }, body: { parent: { database_id: "REPLACE_WITH_DATABASE_ID" }, properties: { Name: { title: [{ text: { content: "Lenvik connector test" } }] } } }, notes: "Replace the token and database ID. This test creates a real Notion page." },
  { id: "hubspot", name: "HubSpot CRM", description: "Create a test contact in your CRM.", method: "POST", urlHint: "https://api.hubapi.com/crm/v3/objects/contacts", headers: { "Content-Type": "application/json", Authorization: "Bearer YOUR_PRIVATE_APP_TOKEN" }, body: { properties: { email: "replace-with-test-address@example.com", firstname: "Lenvik", lastname: "Connector Test" } }, notes: "Replace the endpoint and token. This test creates a real contact, so use a dedicated test address." },
  { id: "resend", name: "Resend Email API", description: "Send a test email through Resend.", method: "POST", urlHint: "https://api.resend.com/emails", headers: { "Content-Type": "application/json", Authorization: "Bearer YOUR_RESEND_API_KEY" }, body: { from: "Lenvik Test <onboarding@resend.dev>", to: ["replace-with-your-address@example.com"], subject: "Lenvik connector test", text: "This is a real test message from Lenvik." }, notes: "Replace the destination address and API key. Sending creates a real email." },
  { id: "custom", name: "Custom HTTPS REST", description: "Send your own JSON request to a public HTTPS endpoint.", method: "POST", urlHint: "https://api.example.com/endpoint", headers: { "Content-Type": "application/json" }, body: { event: "lenvik.connector_test", sentAt: "ISO_TIMESTAMP" }, notes: "Use a public HTTPS endpoint. Redirects to other hosts are not followed." }
];
export type RelayRequest = { targetUrl: string; method?: string; headers?: Record<string, string>; body?: string | Record<string, unknown> | unknown[] | null };
export type RelayResult = { status: number; latencyMs: number; body: unknown };
export async function relayRequest(request: RelayRequest): Promise<RelayResult> {
  const response = await fetch("/api/proxy", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request)
  });
  if (response.status === 204 || response.status === 205 || response.status === 304) {
    return {
      status: Number(response.headers.get("X-Lenvik-Upstream-Status") || response.status),
      latencyMs: Number(response.headers.get("X-Lenvik-Latency-Ms") || 0),
      body: null
    };
  }
  let result: Record<string, unknown>;
  try { result = await response.json() as Record<string, unknown>; }
  catch { throw new Error("The Lenvik relay returned an unreadable response."); }
  const body = result.body;
  if (!response.ok) {
    const detail = typeof body === "string" ? body : JSON.stringify(body ?? result.error ?? {});
    throw new Error("Relay or upstream HTTP " + response.status + ": " + detail.slice(0, 400));
  }
  return { status: Number(result.status ?? response.status), latencyMs: Number(result.latencyMs ?? 0), body: parseBody(body) };
}
function parseBody(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try { return JSON.parse(value); } catch { return value; }
}
export function connectorTestBody(template: ConnectorTemplate, now = new Date()): Record<string, unknown> {
  const body = JSON.parse(JSON.stringify(template.body)) as Record<string, unknown>;
  const replace = (value: unknown): unknown => {
    if (typeof value === "string") return value.replace(/ISO_TIMESTAMP/g, now.toISOString());
    if (Array.isArray(value)) return value.map(replace);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, replace(item)]));
    return value;
  };
  return replace(body) as Record<string, unknown>;
}
