export type ModelProvider = 'openai' | 'anthropic' | 'gemini' | 'groq' | 'ollama';
export type ProviderSettings = { provider: ModelProvider; apiKey?: string; model: string; baseUrl?: string };
const defaults: Record<ModelProvider, string> = { openai: 'gpt-4o-mini', anthropic: 'claude-3-5-haiku-latest', gemini: 'gemini-2.0-flash', groq: 'llama-3.3-70b-versatile', ollama: 'llama3.2' };
const keyName = (provider: ModelProvider) => `lenvik.byok.${provider}`;
export function saveProviderSettings(settings: ProviderSettings) { if (typeof localStorage === 'undefined') throw new Error('Browser localStorage is unavailable'); localStorage.setItem(keyName(settings.provider), JSON.stringify(settings)); }
export function loadProviderSettings(provider: ModelProvider): ProviderSettings { if (typeof localStorage === 'undefined') return { provider, model: defaults[provider] }; try { return { provider, model: defaults[provider], ...JSON.parse(localStorage.getItem(keyName(provider)) || '{}') }; } catch { return { provider, model: defaults[provider] }; } }
export function deleteProviderSettings(provider: ModelProvider) { localStorage.removeItem(keyName(provider)); }
async function request(url: string, init: RequestInit, timeoutMs = 12000) {
  const controller = new AbortController(); const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try { const response = await fetch(url, { ...init, signal: controller.signal }); const text = await response.text(); let body: any; try { body = text ? JSON.parse(text) : {}; } catch { body = { raw: text }; }
    if (!response.ok) throw new Error(`Provider returned HTTP ${response.status}: ${body.error?.message || body.message || text.slice(0, 250)}`); return body;
  } finally { window.clearTimeout(timer); }
}
export async function testProvider(settings: ProviderSettings): Promise<{ ok: boolean; detail: string; models?: string[] }> {
  const key = settings.apiKey?.trim(); if (settings.provider !== 'ollama' && !key) throw new Error('Add the provider API key first. It is stored only in this browser.');
  const base = (settings.baseUrl || (settings.provider === 'ollama' ? 'http://localhost:11434' : settings.provider === 'anthropic' ? 'https://api.anthropic.com' : settings.provider === 'gemini' ? 'https://generativelanguage.googleapis.com' : settings.provider === 'groq' ? 'https://api.groq.com' : 'https://api.openai.com')).replace(/\/$/, '');
  let body: any;
  if (settings.provider === 'openai' || settings.provider === 'groq') body = await request(`${base}${settings.provider === 'groq' ? '/openai/v1/models' : '/v1/models'}`, { headers: { Authorization: `Bearer ${key}` } });
  else if (settings.provider === 'anthropic') body = await request(`${base}/v1/models?limit=5`, { headers: { 'x-api-key': key!, 'anthropic-version': '2023-06-01' } });
  else if (settings.provider === 'gemini') body = await request(`${base}/v1beta/models?key=${encodeURIComponent(key!)}`, {});
  else body = await request(`${base}/api/tags`, {});
  const models = (body.data || body.models || []).map((item: any) => String(item.id || item.name)).filter(Boolean);
  return { ok: true, detail: `Connection succeeded. ${models.length} model identifiers returned.`, models };
}
export async function reasonWithProvider(settings: ProviderSettings, prompt: string): Promise<string> {
  const key = settings.apiKey?.trim(); if (settings.provider !== 'ollama' && !key) throw new Error('No provider key. Deterministic offline processing remains available.');
  const base = (settings.baseUrl || (settings.provider === 'ollama' ? 'http://localhost:11434' : settings.provider === 'anthropic' ? 'https://api.anthropic.com' : settings.provider === 'gemini' ? 'https://generativelanguage.googleapis.com' : settings.provider === 'groq' ? 'https://api.groq.com' : 'https://api.openai.com')).replace(/\/$/, '');
  let body: any;
  if (settings.provider === 'openai' || settings.provider === 'groq') { const path = settings.provider === 'groq' ? '/openai/v1/chat/completions' : '/v1/chat/completions'; body = await request(`${base}${path}`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: settings.model || defaults[settings.provider], messages: [{ role: 'user', content: prompt }] }) }); return String(body.choices?.[0]?.message?.content ?? ''); }
  if (settings.provider === 'anthropic') { body = await request(`${base}/v1/messages`, { method: 'POST', headers: { 'x-api-key': key!, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, body: JSON.stringify({ model: settings.model || defaults.anthropic, max_tokens: 700, messages: [{ role: 'user', content: prompt }] }) }); return String(body.content?.map((part: any) => part.text || '').join('\n') ?? ''); }
  if (settings.provider === 'gemini') { body = await request(`${base}/v1beta/models/${encodeURIComponent(settings.model || defaults.gemini)}:generateContent?key=${encodeURIComponent(key!)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }) }); return String(body.candidates?.[0]?.content?.parts?.map((part: any) => part.text || '').join('\n') ?? ''); }
  body = await request(`${base}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: settings.model || defaults.ollama, messages: [{ role: 'user', content: prompt }], stream: false }) }); return String(body.message?.content ?? '');
}
export function deterministicOfflineSummary(prompt: string, workerIntent: string, ruleLabels: string[]): string {
  const terms = [...new Set(prompt.toLowerCase().match(/[a-z0-9_-]{4,}/g) ?? [])].slice(0, 12);
  return ['Offline deterministic summary', `Active intent: ${workerIntent}`, `Recognized terms: ${terms.join(', ') || 'none'}`, `Configured checks: ${ruleLabels.join('; ') || 'none'}`, 'No model-generated conclusion was used. Run the deterministic worker for an actual policy decision.'].join('\n');
}
