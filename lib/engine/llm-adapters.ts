import { deleteRecord, getRecords, putRecord } from "@/lib/storage/db";
export type ModelProvider = "openai" | "anthropic" | "gemini" | "groq" | "openrouter" | "ollama";
export type ProviderSettings = { provider: ModelProvider; apiKey?: string; model: string; baseUrl?: string };
const defaults: Record<ModelProvider, string> = {
  openai: "gpt-4o-mini",
  anthropic: "claude-3-5-haiku-latest",
  gemini: "gemini-2.0-flash",
  groq: "llama-3.3-70b-versatile",
  openrouter: "openai/gpt-4o-mini",
  ollama: "llama3.2"
};
type KeyRecord = { id: string; key: CryptoKey };
type EncryptedSettings = { id: string; iv: string; ciphertext: string };
const legacyKeyName = (provider: ModelProvider) => "lenvik.byok." + provider;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
function fromBase64(value: string): ArrayBuffer {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes.buffer;
}
async function encryptionKey(): Promise<CryptoKey> {
  const existing = await getRecords<KeyRecord>("providerKeyMaterial");
  const stored = existing.find(record => record.id === "local-aes-gcm-key");
  if (stored?.key) return stored.key;
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  await putRecord("providerKeyMaterial", { id: "local-aes-gcm-key", key });
  return key;
}
export async function saveProviderSettings(settings: ProviderSettings): Promise<void> {
  if (typeof indexedDB === "undefined" || !globalThis.crypto?.subtle) throw new Error("Encrypted browser storage is not available.");
  const key = await encryptionKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(JSON.stringify(settings)));
  await putRecord("providerKeys", { id: settings.provider, iv: toBase64(iv), ciphertext: toBase64(new Uint8Array(encrypted)) });
  if (typeof localStorage !== "undefined") localStorage.removeItem(legacyKeyName(settings.provider));
}
export async function loadProviderSettings(provider: ModelProvider): Promise<ProviderSettings> {
  const fallback: ProviderSettings = { provider, model: defaults[provider] };
  try {
    const stored = (await getRecords<EncryptedSettings>("providerKeys")).find(item => item.id === provider);
    if (stored) {
      const key = await encryptionKey();
      const decrypted = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(stored.iv) }, key, fromBase64(stored.ciphertext));
      const value = JSON.parse(decoder.decode(decrypted)) as ProviderSettings;
      return { ...fallback, ...value, provider };
    }
    if (typeof localStorage !== "undefined") {
      const legacy = localStorage.getItem(legacyKeyName(provider));
      if (legacy) {
        try {
          const value = { ...fallback, ...JSON.parse(legacy) } as ProviderSettings;
          await saveProviderSettings(value);
          localStorage.removeItem(legacyKeyName(provider));
          return value;
        } catch {
          localStorage.removeItem(legacyKeyName(provider));
        }
      }
    }
  } catch {
    return fallback;
  }
  return fallback;
}
export async function deleteProviderSettings(provider: ModelProvider): Promise<void> {
  await deleteRecord("providerKeys", provider);
  if (typeof localStorage !== "undefined") localStorage.removeItem(legacyKeyName(provider));
}
function apiBase(settings: ProviderSettings): string {
  if (settings.baseUrl?.trim()) return settings.baseUrl.replace(/\/$/, "");
  switch (settings.provider) {
    case "ollama": return "http://localhost:11434";
    case "anthropic": return "https://api.anthropic.com";
    case "gemini": return "https://generativelanguage.googleapis.com";
    case "groq": return "https://api.groq.com";
    case "openrouter": return "https://openrouter.ai";
    default: return "https://api.openai.com";
  }
}
async function request(url: string, init: RequestInit, timeoutMs = 15000): Promise<any> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    const localOllama = url.startsWith("http://localhost:11434") || url.startsWith("http://127.0.0.1:11434") || url.startsWith("http://[::1]:11434");
    let response: Response;
    if (localOllama) {
      response = await fetch(url, { ...init, signal: controller.signal });
      const text = await response.text();
      let body: any;
      try { body = text ? JSON.parse(text) : {}; } catch { body = { raw: text }; }
      if (!response.ok) throw new Error("Ollama returned HTTP " + response.status + ": " + String(body.error || body.message || text.slice(0, 240)));
      return body;
    }
    if (!url.startsWith("https://")) throw new Error("Remote model providers must use HTTPS.");
    response = await fetch("/api/proxy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({ targetUrl: url, method: init.method || "GET", headers, body: typeof init.body === "string" ? init.body : undefined })
    });
    const envelope = await response.json() as { status?: number; body?: string; error?: string };
    const upstreamText = typeof envelope.body === "string" ? envelope.body : JSON.stringify(envelope.body ?? envelope.error ?? "");
    let body: any;
    try { body = upstreamText ? JSON.parse(upstreamText) : {}; } catch { body = { raw: upstreamText }; }
    const status = Number(envelope.status ?? response.status);
    if (!response.ok || status < 200 || status >= 300) {
      throw new Error("Provider returned HTTP " + status + ": " + String(body.error?.message || body.message || body.raw || upstreamText).slice(0, 240));
    }
    return body;
  } finally {
    window.clearTimeout(timer);
  }
}
function providerKey(settings: ProviderSettings): string {
  const key = settings.apiKey?.trim();
  if (settings.provider !== "ollama" && !key) throw new Error("Add the provider API key first. The encrypted copy remains in this browser.");
  return key || "";
}
export async function testProvider(settings: ProviderSettings): Promise<{ ok: boolean; detail: string; models?: string[] }> {
  const key = providerKey(settings);
  const base = apiBase(settings);
  let body: any;
  if (settings.provider === "openai") body = await request(base + "/v1/models", { headers: { Authorization: "Bearer " + key } });
  else if (settings.provider === "groq") body = await request(base + "/openai/v1/models", { headers: { Authorization: "Bearer " + key } });
  else if (settings.provider === "openrouter") body = await request(base + "/api/v1/models", { headers: { Authorization: "Bearer " + key } });
  else if (settings.provider === "anthropic") body = await request(base + "/v1/models?limit=5", { headers: { "x-api-key": key, "anthropic-version": "2023-06-01" } });
  else if (settings.provider === "gemini") body = await request(base + "/v1beta/models?key=" + encodeURIComponent(key), {});
  else body = await request(base + "/api/tags", {});
  const models = (body.data || body.models || []).map((item: any) => String(item.id || item.name)).filter(Boolean);
  return { ok: true, detail: "Connection succeeded. " + models.length + " model identifiers returned.", models };
}
export async function reasonWithProvider(settings: ProviderSettings, prompt: string): Promise<string> {
  const key = providerKey(settings);
  const base = apiBase(settings);
  let body: any;
  const model = settings.model || defaults[settings.provider];
  if (settings.provider === "openai" || settings.provider === "groq" || settings.provider === "openrouter") {
    const path = settings.provider === "openai" ? "/v1/chat/completions" : settings.provider === "groq" ? "/openai/v1/chat/completions" : "/api/v1/chat/completions";
    body = await request(base + path, {
      method: "POST",
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify({ model, messages: [{ role: "user", content: prompt }] })
    });
    return String(body.choices?.[0]?.message?.content ?? "");
  }
  if (settings.provider === "anthropic") {
    body = await request(base + "/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model, max_tokens: 700, messages: [{ role: "user", content: prompt }] })
    });
    return String(body.content?.map((part: any) => part.text || "").join("\n") ?? "");
  }
  if (settings.provider === "gemini") {
    body = await request(base + "/v1beta/models/" + encodeURIComponent(model) + ":generateContent?key=" + encodeURIComponent(key), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] })
    });
    return String(body.candidates?.[0]?.content?.parts?.map((part: any) => part.text || "").join("\n") ?? "");
  }
  body = await request(base + "/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model, messages: [{ role: "user", content: prompt }], stream: false })
  });
  return String(body.message?.content ?? "");
}
export async function getLocalInferenceStatus(): Promise<{ webgpu: boolean; detail: string }> {
  if (typeof navigator === "undefined") return { webgpu: false, detail: "Browser capability is unavailable during server rendering." };
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown | null> } }).gpu;
  if (!gpu) return { webgpu: false, detail: "WebGPU is unavailable in this browser. Transformers.js model files are not bundled." };
  try {
    const adapter = await gpu.requestAdapter();
    return adapter
      ? { webgpu: true, detail: "WebGPU adapter detected. Transformers.js runtime and model weights are not bundled in this release." }
      : { webgpu: false, detail: "The browser exposes WebGPU, but no adapter is available. Transformers.js model files are not bundled." };
  } catch {
    return { webgpu: false, detail: "WebGPU could not be initialized. Transformers.js model files are not bundled." };
  }
}
export function deterministicOfflineSummary(prompt: string, workerIntent: string, ruleLabels: string[]): string {
  const terms = [...new Set(prompt.toLowerCase().match(/[a-z0-9_-]{4,}/g) ?? [])].slice(0, 12);
  return [
    "Offline deterministic summary",
    "Active intent: " + workerIntent,
    "Recognized terms: " + (terms.join(", ") || "none"),
    "Configured checks: " + (ruleLabels.join("; ") || "none"),
    "No model-generated conclusion was used. Run the deterministic worker for an actual policy decision."
  ].join("\n");
}
