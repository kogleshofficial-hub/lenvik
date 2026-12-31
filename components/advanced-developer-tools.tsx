'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, ClipboardCopy, KeyRound, Loader2, RefreshCw, Webhook } from 'lucide-react';
import {
  deleteProviderSettings, loadProviderSettings, reasonWithProvider, saveProviderSettings, testProvider,
  type ModelProvider, type ProviderSettings
} from '@/lib/engine/llm-adapters';
import { healSchema, type HealingDecision } from '@/lib/engine/schema-healer';
import type { FieldSpec } from '@/lib/engine/types';

const DEFAULT_SCHEMA: FieldSpec[] = [
  { field: 'id', type: 'string', required: true, aliases: ['invoice id', 'document id'] },
  { field: 'entity', type: 'string', required: true, aliases: ['vendor', 'supplier', 'customer'] },
  { field: 'amount', type: 'number', required: true, aliases: ['grand total', 'invoice total', 'total'] },
  { field: 'date', type: 'date', aliases: ['invoice date', 'document date'] },
  { field: 'taxId', type: 'string', aliases: ['vat number', 'gst number', 'tax number'] }
];

const SAMPLE_SCHEMA_INPUT = JSON.stringify({
  'Invoice ID': 'INV-204',
  Vendor: 'Northstar Supply',
  'Grand Total': '1240',
  'Invoice Date': '2026-12-20',
  'VAT Number': 'MY123456'
}, null, 2);

type WebhookMode = 'valid' | 'invalid' | 'expired';

export default function AdvancedDeveloperTools() {
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [webhookResult, setWebhookResult] = useState('');
  const [webhookLoading, setWebhookLoading] = useState(false);

  const [provider, setProvider] = useState<ModelProvider>('openai');
  const [providerSettings, setProviderSettings] = useState<ProviderSettings>({ provider: 'openai', model: 'gpt-4o-mini' });
  const [providerResult, setProviderResult] = useState('');
  const [providerPrompt, setProviderPrompt] = useState('Explain which fields in a supplier invoice should be checked before it is approved.');
  const [providerLoading, setProviderLoading] = useState(false);

  const [schemaRaw, setSchemaRaw] = useState(SAMPLE_SCHEMA_INPUT);
  const [schemaDecisions, setSchemaDecisions] = useState<HealingDecision[]>([]);
  const [schemaLoading, setSchemaLoading] = useState(false);
  const [schemaError, setSchemaError] = useState('');

  useEffect(() => {
    setWebhookUrl(window.location.origin + '/api/ingest/diagnostics');
  }, []);

  useEffect(() => {
    let active = true;
    setProviderResult('');
    void loadProviderSettings(provider).then(settings => {
      if (active) setProviderSettings(settings);
    }).catch(error => {
      if (active) setProviderResult(error instanceof Error ? error.message : String(error));
    });
    return () => { active = false; };
  }, [provider]);

  const copyWebhookUrl = async () => {
    try {
      await navigator.clipboard.writeText(webhookUrl);
      setWebhookResult('Webhook URL copied. Configure the required HMAC headers in your sending app.');
    } catch {
      setWebhookResult('Clipboard access is unavailable. Select the URL and copy it manually.');
    }
  };

  const testWebhook = async (mode: WebhookMode) => {
    if (!webhookSecret.trim()) {
      setWebhookResult('Enter the same secret configured as LENVIK_WEBHOOK_SECRET in Vercel.');
      return;
    }
    setWebhookLoading(true);
    const body = JSON.stringify({
      id: 'DIAGNOSTIC-' + Date.now(),
      entity: 'Local webhook test',
      amount: 120,
      total: 120,
      lineItems: [120],
      currency: 'USD'
    });
    const timestamp = String(Math.floor(Date.now() / 1000) - (mode === 'expired' ? 600 : 0));
    const nonce = crypto.randomUUID();
    const workerId = 'diagnostics';
    const signingText = timestamp + '.' + nonce + '.' + workerId + '.' + body;
    try {
      const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(webhookSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
      const signatureBytes = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(signingText));
      let signature = [...new Uint8Array(signatureBytes)].map(value => value.toString(16).padStart(2, '0')).join('');
      if (mode === 'invalid') signature = (signature[0] === '0' ? '1' : '0') + signature.slice(1);
      const response = await fetch(webhookUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-lenvik-timestamp': timestamp,
          'x-lenvik-nonce': nonce,
          'x-lenvik-signature': 'sha256=' + signature
        },
        body
      });
      setWebhookResult('HTTP ' + response.status + '\n' + await response.text());
    } catch (error) {
      setWebhookResult(error instanceof Error ? error.message : String(error));
    } finally {
      setWebhookLoading(false);
    }
  };

  const saveProvider = async () => {
    try {
      await saveProviderSettings(providerSettings);
      setProviderResult('Provider settings encrypted and saved in this browser.');
    } catch (error) {
      setProviderResult(error instanceof Error ? error.message : String(error));
    }
  };

  const removeProvider = async () => {
    try {
      await deleteProviderSettings(provider);
      setProviderSettings(await loadProviderSettings(provider));
      setProviderResult('Encrypted provider settings removed from this browser.');
    } catch (error) {
      setProviderResult(error instanceof Error ? error.message : String(error));
    }
  };

  const runProviderTest = async () => {
    setProviderLoading(true);
    setProviderResult('Testing connection directly from this browser...');
    try {
      const result = await testProvider(providerSettings);
      setProviderResult(result.detail + '\n' + (result.models?.slice(0, 12).join(', ') || 'No model list returned.'));
    } catch (error) {
      setProviderResult(error instanceof Error ? error.message : String(error));
    } finally {
      setProviderLoading(false);
    }
  };

  const askProvider = async () => {
    setProviderLoading(true);
    setProviderResult('Sending this prompt directly to the selected provider...');
    try {
      const answer = await reasonWithProvider(providerSettings, providerPrompt);
      setProviderResult(answer || 'The provider returned an empty response.');
    } catch (error) {
      setProviderResult(error instanceof Error ? error.message : String(error));
    } finally {
      setProviderLoading(false);
    }
  };

  const inspectSchema = async () => {
    setSchemaLoading(true);
    setSchemaError('');
    setSchemaDecisions([]);
    try {
      const parsed = JSON.parse(schemaRaw) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Paste one JSON object with field names and values.');
      }
      const decisions = await healSchema(parsed as Record<string, unknown>, DEFAULT_SCHEMA);
      setSchemaDecisions(decisions);
    } catch (error) {
      setSchemaError(error instanceof Error ? error.message : String(error));
    } finally {
      setSchemaLoading(false);
    }
  };

  return <div className="advanced-tools-grid">
    <section className="panel">
      <div className="eyebrow">WEBHOOK DIAGNOSTICS</div>
      <h2><Webhook size={17}/> Authenticated intake endpoint</h2>
      <p>Use this to check the HMAC gateway. It validates the signed request and its basic fields. It does not add a document to your local audit archive or run the browser reconciliation rules.</p>
      <label>Worker webhook URL<input className="field mono" readOnly value={webhookUrl}/></label>
      <div className="button-row"><button className="btn" onClick={() => void copyWebhookUrl()}><ClipboardCopy size={14}/> Copy URL</button></div>
      <label>Webhook secret<input className="field" type="password" autoComplete="off" value={webhookSecret} onChange={event => setWebhookSecret(event.target.value)} placeholder="Same value as LENVIK_WEBHOOK_SECRET in Vercel"/></label>
      <div className="button-row">
        <button className="btn primary" disabled={webhookLoading} onClick={() => void testWebhook('valid')}>Test valid signature</button>
        <button className="btn" disabled={webhookLoading} onClick={() => void testWebhook('invalid')}>Test invalid signature</button>
        <button className="btn" disabled={webhookLoading} onClick={() => void testWebhook('expired')}>Test expired timestamp</button>
        {webhookLoading && <Loader2 size={15} className="spin"/>}
      </div>
      {webhookResult && <pre className="terminal">{webhookResult}</pre>}
      <div className="warning-line">External apps must send x-lenvik-timestamp, x-lenvik-nonce, and x-lenvik-signature using HMAC-SHA256. A basic unsigned HTTP POST is rejected.</div>
    </section>

    <section className="panel">
      <div className="eyebrow">OPTIONAL BYOK CONNECTION</div>
      <h2><KeyRound size={17}/> Connect a model provider</h2>
      <p>Document math, duplicates, reference matching, and required-field checks do not need a provider key. Use your own key only for optional text assistance. The key is stored in this browser and sent directly to the selected provider.</p>
      <label>Provider<select className="field" value={provider} onChange={event => setProvider(event.target.value as ModelProvider)}>
        <option value="openai">OpenAI</option><option value="anthropic">Anthropic</option><option value="gemini">Google Gemini</option><option value="groq">Groq</option><option value="ollama">Ollama local</option>
      </select></label>
      <div className="form-grid">
        <label>Model<input className="field" value={providerSettings.model} onChange={event => setProviderSettings(old => ({ ...old, model: event.target.value }))}/></label>
        <label>API key<input className="field" type="password" autoComplete="off" value={providerSettings.apiKey ?? ''} onChange={event => setProviderSettings(old => ({ ...old, apiKey: event.target.value }))} placeholder={provider === 'ollama' ? 'Not required' : 'Provider key stays in this browser'}/></label>
      </div>
      <label>Optional base URL<input className="field" value={providerSettings.baseUrl ?? ''} onChange={event => setProviderSettings(old => ({ ...old, baseUrl: event.target.value }))} placeholder="Use provider default"/></label>
      <div className="button-row">
        <button className="btn" onClick={saveProvider}>Save locally</button>
        <button className="btn" onClick={removeProvider}>Remove saved key</button>
        <button className="btn primary" disabled={providerLoading} onClick={() => void runProviderTest()}><CheckCircle2 size={14}/> Test provider</button>
      </div>
      <label>Optional prompt<textarea className="field" rows={3} value={providerPrompt} onChange={event => setProviderPrompt(event.target.value)}/></label>
      <button className="btn primary" disabled={providerLoading} onClick={() => void askProvider()}>Send prompt to provider</button>
      {providerLoading && <Loader2 size={15} className="spin"/>}
      {providerResult && <pre className="terminal">{providerResult}</pre>}
    </section>

    <section className="panel">
      <div className="eyebrow">SCHEMA FIELD MAPPING</div>
      <h2><RefreshCw size={17}/> Check unfamiliar column names</h2>
      <p>Paste one JSON record. Lenvik compares its field names and value types with a small invoice schema. This is a preview only. It does not change your audit records or approve anything.</p>
      <textarea className="field mono" rows={7} value={schemaRaw} onChange={event => setSchemaRaw(event.target.value)}/>
      <button className="btn primary" disabled={schemaLoading} onClick={() => void inspectSchema()}>Inspect field names</button>
      {schemaLoading && <Loader2 size={15} className="spin"/>}
      {schemaError && <div className="warning-line">{schemaError}</div>}
      {schemaDecisions.length > 0 && <div className="schema-tool-results">{schemaDecisions.map((decision, index) => <div className="schema-tool-row" key={decision.target + index}>
        <div><b>{decision.target}</b><span>{decision.diagnostic}</span></div>
        <strong className={decision.status === 'auto-patched' ? 'schema-tool-good' : decision.status === 'approval' ? 'schema-tool-warn' : 'schema-tool-bad'}>{decision.status}</strong>
        {decision.candidates.slice(0, 3).map(candidate => <small key={candidate.source}>{candidate.source} to {candidate.target} · {candidate.score.toFixed(2)} · {candidate.method}</small>)}
      </div>)}</div>}
      {schemaDecisions.length === 0 && !schemaError && <p className="muted">No inspection has been run yet. This tool does not change any stored documents.</p>}
    </section>
  </div>;
}
