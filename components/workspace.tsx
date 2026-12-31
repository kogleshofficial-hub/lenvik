'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Activity, ArrowDownToLine, Boxes, Check, Copy, Database, Download, FileText, GitBranch, History, KeyRound, LayoutDashboard, LockKeyhole, Play, RefreshCw, RotateCcw, ShieldAlert, ShieldCheck, Upload, Workflow, X, Zap } from 'lucide-react';
import { compileIntent, templates } from '@/lib/engine/compiler';
import { evaluate } from '@/lib/engine/runtime';
import { digest } from '@/lib/engine/ledger';
import { captureSnapshot, getRecords, putRecord, restoreSnapshot } from '@/lib/storage/db';
import { runChaos } from '@/lib/engine/chaos-runner';
import { healSchema } from '@/lib/engine/schema-healer';
import { runMakerChecker } from '@/lib/engine/maker-checker';
import { extractDocumentText, extractFile, type ExtractedDocument } from '@/lib/engine/doc-extractor';
import { legacyFixtures, migrateLegacy, exportLegacy, type LegacyMigration } from '@/lib/engine/legacy-migrator';
import { loadProviderSettings, saveProviderSettings, testProvider, reasonWithProvider, deterministicOfflineSummary, type ModelProvider, type ProviderSettings } from '@/lib/engine/llm-adapters';
import { reconcileBilateral, verifyBilateralReceipt, type TradeTerms } from '@/lib/engine/b2b-reconciler';
import { benchmarkBlueprint, exchangeBlueprints, exportSignedBlueprint, importSignedBlueprint } from '@/lib/engine/exchange';
import type { ApprovalItem, EntityMemory, LedgerEntry, WorkerBlueprint } from '@/lib/engine/types';
import DocumentCard from '@/components/document-card';
import { advanceOperatorMetrics, emptyOperatorMetrics, operatorRank, protectedAmount, type OperatorMetrics } from '@/lib/engine/operator-metrics';
import { currencyText, morningDemoRecords, normalizeBatchRecord, parseBatchText, visualChecks } from '@/lib/engine/batch';

type Tab = 'studio' | 'chaos' | 'schema' | 'maker' | 'snapshots' | 'documents' | 'legacy' | 'webhooks' | 'models' | 'b2b' | 'exchange' | 'approvals' | 'workers' | 'ledger' | 'memory';
const nav: [Tab, string, any][] = [
  ['studio', 'Create Worker', LayoutDashboard], ['workers', 'Run & Check Data', Activity], ['approvals', 'Needs Approval', ShieldCheck], ['ledger', 'History & Trust', History],
  ['chaos', 'Chaos Stress Lab', ShieldAlert], ['schema', 'Schema Drift & Self-Healer', GitBranch], ['maker', 'Maker-Checker Consensus', Check], ['webhooks', 'Webhook Gateway & Live HMAC Tester', LockKeyhole], ['models', 'Model Connections', KeyRound], ['b2b', 'B2B Bilateral Handshake', Boxes], ['exchange', 'Worker Blueprint Exchange', Zap], ['documents', 'Documents & Receipts', FileText], ['legacy', 'Legacy Workflow Import', Workflow], ['snapshots', 'History & Rollback', History], ['memory', 'Trusted Vendors & Customers', Database]
];
const primaryNavigation: [Tab,string,any,'create'|'run'|'approval'|'trust'][] = [ ['studio','Create Worker',LayoutDashboard,'create'], ['workers','Run & Check Data',Activity,'run'], ['approvals','Needs Approval',ShieldCheck,'approval'], ['ledger','History & Trust',History,'trust'] ];
const labNavigation: [Tab,string,any][] = [ ['chaos','Chaos Stress Lab',ShieldAlert], ['schema','Schema Drift & Self-Healer',GitBranch], ['maker','Maker-Checker Consensus',Check], ['webhooks','Webhook Gateway & Live HMAC Tester',LockKeyhole], ['models','Model Connections (BYOK Keys)',KeyRound], ['b2b','B2B Bilateral Handshake',Boxes], ['exchange','Worker Blueprint Exchange',Zap] ];
const starter = templates[0];
const emptyTrade: TradeTerms = { orderId: 'PO-2026-041', quantity: 120, unitPrice: 18.5, freightWeight: 560, paymentDays: 30, currency: 'USD' };
const defaultSchema = [{ field: 'id', type: 'string' as const, required: true, aliases: ['invoice id', 'document id'] }, { field: 'entity', type: 'string' as const, required: true, aliases: ['vendor', 'supplier'] }, { field: 'amount', type: 'number' as const, required: true, aliases: ['grand total', 'total'] }, { field: 'date', type: 'date' as const, aliases: ['invoice date'] }, { field: 'taxId', type: 'string' as const, required: true, aliases: ['vat number', 'tax number'] }];
const formatError = (error: unknown) => error instanceof Error ? error.message : String(error);
function samplePayloadForIntent(intent: string, quality: 'good' | 'bad' = 'good'): Record<string, unknown> {
  const lower = intent.toLowerCase();
  if (/freight|bill of lading|packing list|cargo weight/.test(lower)) return { id: 'BL-2041', bolNumber: 'BL-2041', entity: 'Meridian Freight', containerId: 'MSCU-482901', amount: 8200, total: 8200, lineItems: [8200], currency: 'USD', declaredWeightKg: 1280, actualWeightKg: quality === 'bad' ? 1335 : 1280 };
  if (/refund|return|shopify/.test(lower)) { const amount = quality === 'bad' ? 420 : 180; return { id: 'REF-778', refundId: 'REF-778', entity: 'Aster Labs', amount, total: amount, lineItems: [amount], currency: 'USD', customerId: 'CUS-208', trustStatus: 'clear' }; }
  if (/lead|sales|territory/.test(lower)) return { id: 'LEAD-881', leadId: 'LEAD-881', entity: 'Aster Labs', amount: quality === 'bad' ? -5 : 0, total: 0, lineItems: [0], score: 86, email: 'ops@aster.example', territory: 'APAC' };
  if (/ticket|support|sla/.test(lower)) return { id: 'TKT-320', ticketId: 'TKT-320', entity: 'Aster Labs', amount: quality === 'bad' ? -1 : 0, total: 0, lineItems: [0], vip: true, slaMinutes: 18 };
  if (/stock|supplier|inventory/.test(lower)) { const amount = quality === 'bad' ? -1 : 1600; return { id: 'SKU-420', sku: 'SKU-420', entity: 'Northstar Supply', amount, total: amount, lineItems: [amount], stock: 8, reorderPoint: 12, priceChange: 2.4 }; }
  if (/expense|claim|receipt/.test(lower)) { const amount = quality === 'bad' ? -25 : 186; return { id: 'EXP-115', expenseId: 'EXP-115', entity: 'Jordan Lee', amount, total: amount, lineItems: [amount], receipt: true }; }
  return { id: 'INV-1048', invoiceId: 'INV-1048', entity: 'Northstar Supply', vendor: 'Northstar Supply', amount: 1240, subtotal: 1200, tax: 40, total: quality === 'bad' ? 1275 : 1240, lineItems: [500, 700], currency: 'USD', taxId: 'MY123456' };
}
function humanRuleLabel(rule: WorkerBlueprint['rules'][number]): string {
  if (rule.kind === 'threshold') return 'Sends high-value records for review';
  if (rule.kind === 'duplicate') return 'Blocks duplicate record numbers';
  if (rule.kind === 'math') return 'Checks that line items and totals agree';
  if (rule.kind === 'trust') return 'Checks trusted vendors and customers';
  if (rule.kind === 'required') return 'Requires essential business details';
  if (rule.kind === 'currency') return 'Checks the currency code';
  if (rule.kind === 'date') return 'Checks that dates are valid';
  if (rule.kind === 'quantity') return 'Checks that quantities are valid';
  return rule.label;
}
export default function Workspace() {
  const [tab, setTab] = useState<Tab>('studio');
  const [primaryGroup, setPrimaryGroup] = useState<'create'|'run'|'approval'|'trust'>('create');
  const [labOpen, setLabOpen] = useState(false);
  const [built, setBuilt] = useState(false);
  const [lastRunStatus, setLastRunStatus] = useState<string|null>(null);
  const [metrics, setMetrics] = useState<OperatorMetrics>(emptyOperatorMetrics());
  const metricsRef = useRef<OperatorMetrics>(emptyOperatorMetrics());
  const [cardChecks, setCardChecks] = useState<Array<{ label: string; passed: boolean; detail: string }>>([]);
  const [cardStatus, setCardStatus] = useState<'ready'|'checking'|'approved'|'review'|'rejected'>('ready');
  const [cardBlockedMessage, setCardBlockedMessage] = useState<string|null>(null);
  const [scanStep, setScanStep] = useState(-1);
  const scanTimerRef = useRef<number|null>(null);
  const [batchPaste, setBatchPaste] = useState('');
  const [batchDragOver, setBatchDragOver] = useState(false);
  const [batchSummary, setBatchSummary] = useState<string|null>(null);
  const [batchOutcomes, setBatchOutcomes] = useState<Array<{ id: string; status: string; protectedAmount: number; currency: string }>>([]);
  const [worker, setWorker] = useState<WorkerBlueprint>(() => compileIntent(starter.intent));
  const [workers, setWorkers] = useState<WorkerBlueprint[]>([]);
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [approvals, setApprovals] = useState<ApprovalItem[]>([]);
  const [memory, setMemory] = useState<EntityMemory[]>([]);
  const [snapshots, setSnapshots] = useState<any[]>([]);
  const [payloadText, setPayloadText] = useState(JSON.stringify(samplePayloadForIntent(starter.intent), null, 2));
  const [message, setMessage] = useState('Local browser engine initialized.');
  const [loading, setLoading] = useState(false);
  const [chaos, setChaos] = useState<any>(null);
  const [schemaRaw, setSchemaRaw] = useState('{"Invoice ID":"INV-204","Vendor":"Northstar Supply","Grand Total":"1240","Invoice Date":"2026-12-20","VAT Number":"MY123456"}');
  const [schemaReport, setSchemaReport] = useState<any[]>([]);
  const [makerResult, setMakerResult] = useState<any>(null);
  const [documentText, setDocumentText] = useState('Vendor: Northstar Supply\nInvoice No: INV-204\nDate: 2026-12-20\nCurrency: USD\nSubtotal: 1200.00\nTax: 40.00\nGrand Total: 1240.00\nWidget A      2 500.00\nWidget B      1 240.00');
  const [documentResult, setDocumentResult] = useState<ExtractedDocument | null>(null);
  const [legacyRaw, setLegacyRaw] = useState(legacyFixtures[0].raw);
  const [legacyResult, setLegacyResult] = useState<LegacyMigration | null>(null);
  const [provider, setProvider] = useState<ModelProvider>('openai');
  const [providerSettings, setProviderSettings] = useState<ProviderSettings>(() => loadProviderSettings('openai'));
  const [providerResult, setProviderResult] = useState('');
  const [prompt, setPrompt] = useState('Review this invoice record for missing information and explain which fields require deterministic verification: ' + JSON.stringify(starter.payload));
  const [buyer, setBuyer] = useState<TradeTerms>(emptyTrade);
  const [supplier, setSupplier] = useState<TradeTerms>({ ...emptyTrade, unitPrice: 18.7, freightWeight: 565, paymentDays: 30 });
  const [b2bResult, setB2bResult] = useState<any>(null);
  const [benchmark, setBenchmark] = useState<Record<string, any>>({});
  const [exchangeQuery, setExchangeQuery] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [webhookResult, setWebhookResult] = useState('');
  const [simulation, setSimulation] = useState<any[]>([]);
  const [entityName, setEntityName] = useState('Northstar Supply');
  const [trustScore, setTrustScore] = useState(45);
  const [riskLimit, setRiskLimit] = useState(10000);
  const [quickStartLoaded, setQuickStartLoaded] = useState(false);
  const [quickStartHidden, setQuickStartHidden] = useState(false);
  const [quickSteps, setQuickSteps] = useState<[boolean, boolean, boolean]>([false, false, false]);
  const [connectOpen, setConnectOpen] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState('');

  const pendingCount = approvals.filter(item => item.status === 'review').length;
  const loadData = async () => {
    const [w, l, a, m, s, storedMetrics] = await Promise.all([getRecords<WorkerBlueprint>('workers'), getRecords<LedgerEntry>('ledger'), getRecords<ApprovalItem>('approvals'), getRecords<EntityMemory>('memory'), getRecords<any>('snapshots'), getRecords<OperatorMetrics>('operatorMetrics')]);
    setWorkers(w); setLedger(l.sort((x, y) => y.at - x.at)); setApprovals(a); setMemory(m); setSnapshots(s.sort((x, y) => y.at - x.at));
    const nextMetrics = storedMetrics[0] ?? emptyOperatorMetrics(); metricsRef.current = nextMetrics; setMetrics(nextMetrics);
  };
  useEffect(() => {
    const handoff = sessionStorage.getItem('lenvik:handoff');
    if (handoff) {
      sessionStorage.removeItem('lenvik:handoff');
      try {
        const parsed = JSON.parse(handoff) as { intent: string; payload?: Record<string, unknown>; worker?: WorkerBlueprint; challenge?: { sampleOnly?: boolean; flaggedAmount?: number; result?: string } };
        const next = parsed.worker && parsed.worker.intent === parsed.intent ? parsed.worker : compileIntent(parsed.intent);
        setWorker(next);
        setPayloadText(JSON.stringify(parsed.payload ?? samplePayloadForIntent(parsed.intent), null, 2));
        setBuilt(true);
        setPrimaryGroup('create');
        putRecord('workers', next).then(() => saveSnapshot('Imported from homepage live sandbox', 'Intent and sample payload handed off from /')).then(loadData).then(() => setMessage(parsed.challenge?.sampleOnly ? 'Challenge progress loaded. The ' + currencyText(Number(parsed.challenge.flaggedAmount ?? 0), 'USD') + ' discrepancy is a sample, not a real saving.' : 'Homepage worker installed and selected in this workspace.')).catch(error => setMessage(`Workspace handoff failed: ${formatError(error)}`));
      } catch (error) { setMessage(`Homepage handoff could not be read: ${formatError(error)}`); }
    } else {
      loadData().catch(error => setMessage(`Local storage initialization failed: ${formatError(error)}`));
    }
  }, []);
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem('lenvik:quick-start:v1');
      if (raw) {
        const saved = JSON.parse(raw) as { hidden?: boolean; completed?: unknown };
        const completed: [boolean, boolean, boolean] = Array.isArray(saved.completed)
          ? [Boolean(saved.completed[0]), Boolean(saved.completed[1]), Boolean(saved.completed[2])]
          : [false, false, false];
        setQuickStartHidden(Boolean(saved.hidden));
        setQuickSteps(completed);
      }
    } catch {
      // The guide remains available when browser storage is unavailable.
    }
    setQuickStartLoaded(true);
  }, []);
  useEffect(() => {
    setWebhookUrl(`${window.location.origin}/api/ingest/${encodeURIComponent(worker.id)}`);
  }, [worker.id]);
  const saveGuideVisibility = (hidden: boolean) => {
    setQuickStartHidden(hidden);
    try {
      window.localStorage.setItem('lenvik:quick-start:v1', JSON.stringify({ hidden, completed: quickSteps }));
    } catch {
      // The guide remains usable when browser storage is unavailable.
    }
  };
  const markGuideStep = (step: 0 | 1 | 2) => {
    const next: [boolean, boolean, boolean] = [quickSteps[0], quickSteps[1], quickSteps[2]];
    if (next[step]) return;
    next[step] = true;
    setQuickSteps(next);
    try {
      window.localStorage.setItem('lenvik:quick-start:v1', JSON.stringify({ hidden: quickStartHidden, completed: next }));
    } catch {
      // The guide remains usable when browser storage is unavailable.
    }
    if (next.every(Boolean)) setMessage('Setup complete. Lenvik is ready for your daily checks.');
  };
  const openBatchIntake = () => {
    setPrimaryGroup('run');
    setTab('workers');
    setConnectOpen(false);
    window.setTimeout(() => document.getElementById('morning-batch-drop')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
  };
  const openDocumentExtractor = () => {
    setPrimaryGroup('run');
    setTab('documents');
    setConnectOpen(false);
    window.setTimeout(() => document.getElementById('document-extractor')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
  };
  const openApprovalQueue = () => {
    setPrimaryGroup('approval');
    setTab('approvals');
    setConnectOpen(false);
    window.setTimeout(() => document.getElementById('needs-approval-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
  };
  const openModelConnections = () => {
    setLabOpen(true);
    setTab('models');
    setConnectOpen(false);
  };
  const copyWebhookUrl = async () => {
    if (!webhookUrl) {
      setMessage('Your worker URL is still being prepared. Open How to Connect again in a moment.');
      return;
    }
    try {
      await navigator.clipboard.writeText(webhookUrl);
      setMessage('Worker webhook URL copied. Configure the required HMAC headers before sending live requests.');
    } catch {
      setMessage('Clipboard access is unavailable. Select and copy the webhook URL shown in How to Connect.');
    }
  };
  const flagged = useMemo(() => memory.filter(item => item.flagged).map(item => item.entity), [memory]);
  const cardPayload = useMemo<Record<string, unknown>>(() => { try { const value = JSON.parse(payloadText) as unknown; return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}; } catch { return {}; } }, [payloadText]);
  const rank = operatorRank(metrics.recordsProcessed);
  const protectedCurrency = Object.entries(metrics.moneyProtectedByCurrency).sort((a, b) => b[1] - a[1])[0];
  const protectedLabel = protectedCurrency ? new Intl.NumberFormat('en-US', { style: 'currency', currency: protectedCurrency[0] }).format(protectedCurrency[1]) + (Object.keys(metrics.moneyProtectedByCurrency).length > 1 ? ' + other currencies' : '') : '$0.00';
  const saveSnapshot = async (reason: string, diff = reason) => { const snapshot = await captureSnapshot(reason, diff); setSnapshots(old => [snapshot, ...old]); return snapshot; };
  const saveCurrentWorker = async (next = worker, reason = 'Worker rules saved') => {
    const previous = workers.find(item => item.id === next.id); const oldRules = previous?.rules ?? []; const diff = JSON.stringify(oldRules) === JSON.stringify(next.rules) ? 'Schema or worker metadata updated' : `Rules changed: ${oldRules.map(rule => rule.label).join(', ') || 'none'} -> ${next.rules.map(rule => rule.label).join(', ')}`;
    await putRecord('workers', next); await saveSnapshot(`${reason}: ${next.name}`, diff); setWorker(next); setWorkers(old => [next, ...old.filter(item => item.id !== next.id)]); setMessage('Worker version saved and an immutable workspace snapshot recorded.');
  };
  const compile = () => { const next = compileIntent(worker.intent); setWorker(next); setPayloadText(JSON.stringify(samplePayloadForIntent(next.intent), null, 2)); setBuilt(true); setLastRunStatus(null); setMessage('Worker built. Review the safety checks, test a sample, then save and activate it.'); };
  const chooseTemplate = (template: (typeof templates)[number]) => { const next = compileIntent(template.intent); setWorker(next); setPayloadText(JSON.stringify(samplePayloadForIntent(template.intent), null, 2)); setBuilt(true); setLastRunStatus(null); setMessage(template.name + ' loaded with a matching sample payload.'); };
  const runGoodSample = () => { const sample = samplePayloadForIntent(worker.intent, 'good'); setPayloadText(JSON.stringify(sample, null, 2)); void runWorker(sample); };
  const runBadSample = () => { const sample = samplePayloadForIntent(worker.intent, 'bad'); setPayloadText(JSON.stringify(sample, null, 2)); void runWorker(sample); };
  const saveAndActivate = async () => { await saveCurrentWorker(worker, 'Worker saved and activated'); setMessage(worker.name + ' saved to this browser and set as the active worker.'); };
  const runWorker = async (incoming?: Record<string, unknown>, seenOverride?: string[], animate = true, workerOverride?: WorkerBlueprint): Promise<{ status: string; id: string; protectedAmount: number; currency: string } | null> => {
    const startedAt = performance.now();
    try {
      const activeWorker = workerOverride ?? worker;
      const payload = incoming ?? JSON.parse(payloadText);
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Worker input must be a JSON object');
      const seen = seenOverride ?? ledger.map(entry => String((entry.payload as any)?.id ?? ''));
      const base = evaluate(activeWorker, payload, seen, flagged);
      let finalStatus: string = base.status;
      let detail = base.reasons.join('; ') || 'All configured checks passed';
      let maker: any;
      if (activeWorker.makerChecker || (typeof payload.amount === 'number' && payload.amount >= (activeWorker.riskThreshold ?? riskLimit))) {
        maker = await runMakerChecker(activeWorker, payload, memory, ledger.map(entry => entry.inputHash ?? ''), riskLimit);
        if (maker.status === 'blocked') { finalStatus = 'review'; detail = maker.reasons.join('; '); }
      }
      const elapsedMs = Math.max(0, performance.now() - startedAt);
      const inputHash = await digest(payload);
      const receipt = await digest({ workerId: activeWorker.id, payload, base, maker, at: Date.now() });
      const entry: LedgerEntry = { id: crypto.randomUUID(), at: Date.now(), worker: activeWorker.name, workerId: activeWorker.id, status: finalStatus, summary: detail, hash: receipt, inputHash, payload };
      await putRecord('ledger', entry);
      setLedger(old => [entry, ...old]);
      if (finalStatus === 'approved' && typeof payload.amount === 'number' && payload.amount > 0) {
        const entity = String(payload.entity);
        const entityRecord = memory.find(item => item.entity === entity);
        const dateKey = new Date().toISOString().slice(0, 10);
        const current = entityRecord ?? { id: entity.toLowerCase(), entity, flagged: false, trustScore: 100, updatedAt: Date.now(), dailySpend: {} };
        const nextMemory = { ...current, dailySpend: { ...(current.dailySpend ?? {}), [dateKey]: (current.dailySpend?.[dateKey] ?? 0) + payload.amount }, updatedAt: Date.now() };
        await putRecord('memory', nextMemory);
        setMemory(old => [nextMemory, ...old.filter(item => item.id !== nextMemory.id)]);
        await saveSnapshot('Company Memory daily spend changed: ' + entity, 'Daily spend ' + dateKey + ': +' + payload.amount);
      }
      if (finalStatus !== 'approved') {
        const approval: ApprovalItem = { id: crypto.randomUUID(), at: Date.now(), kind: maker ? 'Maker Checker Escalation' : 'Worker Rule Review', title: activeWorker.name + ' requires review', status: 'review', detail, payload };
        await putRecord('approvals', approval);
        setApprovals(old => [approval, ...old]);
      }
      const nextMetrics = advanceOperatorMetrics(metricsRef.current, payload, finalStatus, base.checks, elapsedMs);
      metricsRef.current = nextMetrics;
      setMetrics(nextMetrics);
      await putRecord('operatorMetrics', nextMetrics);
      if (animate) {
        const visual = visualChecks(payload, base.checks);
        setCardChecks(visual.checks);
        setCardBlockedMessage(visual.blockedMessage);
        setCardStatus('checking');
        setScanStep(0);
        if (scanTimerRef.current !== null) window.clearInterval(scanTimerRef.current);
        let step = 0;
        scanTimerRef.current = window.setInterval(() => {
          step += 1;
          setScanStep(step);
          if (step >= visual.checks.length) {
            if (scanTimerRef.current !== null) window.clearInterval(scanTimerRef.current);
            scanTimerRef.current = null;
            setCardStatus(finalStatus === 'approved' ? 'approved' : finalStatus === 'review' ? 'review' : 'rejected');
          }
        }, 100);
      }
      setMakerResult(maker ?? null);
      setLastRunStatus(finalStatus);
      setMessage(finalStatus === 'approved' ? 'Record passed the Automatic Safety Checks.' : 'Execution paused. A review item was added to Needs Approval.');
      return {
        status: finalStatus,
        id: String(payload.id ?? ''),
        protectedAmount: finalStatus === 'approved' ? 0 : protectedAmount(payload, base.checks),
        currency: typeof payload.currency === 'string' ? payload.currency : 'USD'
      };
    } catch (error) {
      setMessage('Execution refused: ' + formatError(error));
      return null;
    }
  };
  const runQuickStartSample = async () => {
    const sampleWorker = compileIntent('When an invoice arrives, reconcile line items against subtotal and tax, block duplicate invoice IDs, check vendor trust, and require essential invoice details.');
    const sample = samplePayloadForIntent(sampleWorker.intent, 'bad');
    sample.id = 'INV-START-' + Date.now();
    sample.invoiceId = sample.id;
    setWorker(sampleWorker);
    setBuilt(true);
    setPayloadText(JSON.stringify(sample, null, 2));
    setPrimaryGroup('create');
    setTab('studio');
    const result = await runWorker(sample, [], true, sampleWorker);
    if (result) {
      setMessage(result.status === 'review'
        ? 'Sample check complete. Lenvik paused the invoice because its math does not match.'
        : 'Sample check complete. Review the result on the document card.');
      markGuideStep(0);
    }
  };
  const runBatchRecords = async (records: Record<string, unknown>[], batchWorker: WorkerBlueprint = worker) => {
    if (!records.length) { setMessage('No usable records were found in that file or paste.'); return; }
    setLoading(true);
    setBatchSummary(null);
    setBatchOutcomes([]);
    try {
      const outcomes: Array<{ id: string; status: string; protectedAmount: number; currency: string }> = [];
      let seen = ledger.map(entry => String((entry.payload as any)?.id ?? ''));
      let approved = 0;
      let caught = 0;
      let saved = 0;
      for (const record of records) {
        const outcome = await runWorker(record, seen, false, batchWorker);
        if (!outcome) continue;
        outcomes.push(outcome);
        if (outcome.id) seen = [...seen, outcome.id];
        if (outcome.status === 'approved') approved += 1;
        else caught += 1;
        if (outcome.currency === 'USD') saved += outcome.protectedAmount;
      }
      setBatchOutcomes(outcomes);
      const summary = 'Batch complete: ' + approved + ' auto-approved, ' + caught + ' mistakes caught (' +
        currencyText(saved, 'USD') + ' protected in this sample run).';
      setBatchSummary(summary);
      setMessage(summary);
      if (outcomes.length > 0) markGuideStep(1);
    } catch (error) {
      setMessage('Batch processing stopped: ' + formatError(error));
    } finally {
      setLoading(false);
    }
  };
  const runMorningBatch = async () => {
    setBatchPaste('');
    const batchWorker = compileIntent('When an invoice arrives, reconcile line items against subtotal and tax, block duplicate invoice IDs, check vendor trust, and require essential invoice details.');
    const runId = String(Date.now()).slice(-7);
    const firstId = 'INV-M' + runId + '-01';
    const demo = morningDemoRecords().map((record, index) => {
      const id = index === 4 ? firstId : 'INV-M' + runId + '-0' + (index + 1);
      return { ...record, id, invoiceId: id };
    });
    await runBatchRecords(demo, batchWorker);
  };
  const payloadFromExtracted = (result: ExtractedDocument): Record<string, unknown> => ({
    id: result.documentId ?? 'DOC-' + Date.now(),
    invoiceId: result.documentId ?? 'DOC-' + Date.now(),
    entity: result.vendor ?? '',
    vendor: result.vendor ?? '',
    amount: result.grandTotal ?? 0,
    subtotal: result.math.computed,
    tax: result.tax ?? 0,
    total: result.grandTotal ?? 0,
    lineItems: result.lineItems,
    currency: result.currency ?? 'USD'
  });
  const processBatchText = async (text: string, sourceName = 'pasted-batch.txt') => {
    let records = parseBatchText(text).map(normalizeBatchRecord);
    if (!records.length) {
      const extracted = extractDocumentText(text, sourceName);
      if (!extracted.vendor && !extracted.documentId && extracted.grandTotal === null) {
        setMessage('Could not find invoice rows. Paste a CSV table, JSON records, or one invoice text block.');
        return;
      }
      records = [payloadFromExtracted(extracted)];
    }
    await runBatchRecords(records);
  };
  const handleBatchFile = async (file?: File) => {
    if (!file) return;
    setLoading(true);
    try {
      if (file.type.startsWith('image/')) {
        const extracted = await extractFile(file);
        setDocumentResult(extracted);
        setDocumentText(extracted.source);
        setLoading(false);
        await runBatchRecords([payloadFromExtracted(extracted)]);
        return;
      }
      const text = await file.text();
      setBatchPaste(text);
      setLoading(false);
      await processBatchText(text, file.name);
    } catch (error) {
      setMessage('Could not process this file: ' + formatError(error));
      setLoading(false);
    }
  };
  const runSchemaHealing = async () => {
    try {
      const input = JSON.parse(schemaRaw) as Record<string, unknown>; const decisions = await healSchema(input, worker.schema ?? defaultSchema); setSchemaReport(decisions);
      const auto = decisions.filter(item => item.status === 'auto-patched');
      for (const mapping of auto) { const source = mapping.selected!.source; input[mapping.target] = input[source]; if (source !== mapping.target) delete input[source]; }
      if (auto.length) { const nextSchema = (worker.schema ?? defaultSchema).map(spec => { const mapping = auto.find(item => item.target === spec.field); return mapping ? { ...spec, aliases: [...new Set([...(spec.aliases ?? []), mapping.selected!.source])] } : spec; }); const nextWorker = { ...worker, schema: nextSchema }; await saveCurrentWorker(nextWorker, 'Schema self-heal'); for (const mapping of auto) { const audit: LedgerEntry = { id: crypto.randomUUID(), at: Date.now(), worker: worker.name, workerId: worker.id, status: 'schema-auto-patch', summary: mapping.diagnostic, hash: mapping.patchHash!, payload: { target: mapping.target, source: mapping.selected!.source, candidates: mapping.candidates } }; await putRecord('ledger', audit); setLedger(old => [audit, ...old]); } }
      const review = decisions.filter(item => item.status === 'approval');
      for (const item of review) { const approval: ApprovalItem = { id: crypto.randomUUID(), at: Date.now(), kind: 'Schema Ambiguity Review', title: `Confirm mapping for ${item.target}`, status: 'review', detail: item.diagnostic, payload: input, candidates: item.candidates }; await putRecord('approvals', approval); setApprovals(old => [approval, ...old]); }
      if (auto.length) { setSchemaRaw(JSON.stringify(input, null, 2)); }
      setMessage(`${auto.length} mappings auto-patched, ${review.length} sent for approval, ${decisions.filter(x => x.status === 'rejected').length} rejected safely.`);
    } catch (error) { setMessage(`Schema healing refused: ${formatError(error)}`); }
  };
  const executeChaos = async (hardened: boolean) => { setLoading(true); try { const report = await runChaos(worker, hardened, flagged); setChaos(report); setMessage(`Live Web Worker chaos execution finished: ${report.score}% resilience, ${report.blocked} hostile inputs blocked, ${report.crashed} crashes.`); } catch (error) { setMessage(`Chaos runner failed: ${formatError(error)}`); } finally { setLoading(false); } };
  const autoHarden = async () => { setLoading(true); try { const rules = (await import('@/lib/engine/chaos-runner')).hardenedRules(worker.rules); const next = { ...worker, rules }; await saveCurrentWorker(next, 'Auto-hardened worker rules'); const report = await runChaos(next, true, flagged); setChaos(report); setMessage(`Auto-hardening added ${rules.length - worker.rules.length} guardrails. Re-run result: ${report.score}% resilience across ${report.outcomes.length} cases.`); } catch (error) { setMessage(`Auto-hardening failed: ${formatError(error)}`); } finally { setLoading(false); } };
  const runMaker = async () => { try { const data = JSON.parse(payloadText); const result = await runMakerChecker(worker, data, memory, ledger.map(entry => entry.inputHash ?? ''), riskLimit); setMakerResult(result); if (result.status === 'blocked') { const approval: ApprovalItem = { id: crypto.randomUUID(), at: Date.now(), kind: 'Maker Checker Adversarial Escalation', title: 'Maker and checker verdict differ', status: 'review', detail: result.reasons.join('; '), payload: data }; await putRecord('approvals', approval); setApprovals(old => [approval, ...old]); } setMessage(result.status === 'approved' ? 'Maker proposal and independent checker audit agree.' : 'Checker blocked the proposal and escalated it.'); } catch (error) { setMessage(formatError(error)); } };
  const runDocumentText = () => { try { const result = extractDocumentText(documentText, 'pasted-invoice.txt'); setDocumentResult(result); setMessage('Document text parsed locally. Review every extracted field before sending it to a worker.'); } catch (error) { setMessage(formatError(error)); } };
  const onDocumentFile = async (file?: File) => { if (!file) return; setLoading(true); try { const result = await extractFile(file); setDocumentResult(result); setDocumentText(result.source); setMessage('File extraction completed in the browser. OCR, when used, runs through the optional client library.'); } catch (error) { setMessage(`Document extraction failed: ${formatError(error)}`); } finally { setLoading(false); } };
  const pipeDocument = async () => { if (!documentResult) return; if (!documentResult.documentId || !documentResult.vendor || documentResult.grandTotal === null) { setMessage('The document is missing a required value. Fix or map those fields before worker execution.'); return; } const payload = { id: documentResult.documentId, entity: documentResult.vendor, date: documentResult.date, currency: documentResult.currency, amount: documentResult.grandTotal, total: documentResult.grandTotal, lineItems: documentResult.lineItems, tax: documentResult.tax, weight: documentResult.weight }; setPayloadText(JSON.stringify(payload, null, 2)); setPrimaryGroup('create'); setTab('studio'); await runWorker(payload); };
  const compileLegacy = async () => { try { const result = migrateLegacy(legacyRaw); setLegacyResult(result); await saveCurrentWorker(result.worker, `Imported ${result.source.toUpperCase()} workflow`); setMessage(`Converted ${result.source.toUpperCase()} workflow with ${result.sourceNodeCount} source nodes. Imported code was not executed.`); } catch (error) { setMessage(`Migration failed: ${formatError(error)}`); } };
  const saveMemory = async () => { const next: EntityMemory = { id: entityName.toLowerCase(), entity: entityName.trim(), flagged: true, trustScore, updatedAt: Date.now(), dailySpend: memory.find(item => item.id === entityName.toLowerCase())?.dailySpend ?? {} }; if (!next.entity) { setMessage('Enter an entity name.'); return; } await putRecord('memory', next); await saveSnapshot(`Company Memory changed: ${next.entity}`); await loadData(); setMessage('Company Memory updated. A versioned snapshot was recorded.'); };
  const confirmSchemaMapping = async (item: ApprovalItem, candidate: any) => {
    const target = String(candidate.target); const source = String(candidate.source); const schema = (worker.schema ?? defaultSchema).map(spec => spec.field === target ? { ...spec, aliases: [...new Set([...(spec.aliases ?? []), source])] } : spec); const nextWorker = { ...worker, schema }; await putRecord('workers', nextWorker); await saveSnapshot(`Schema mapping confirmed: ${source} to ${target}`, `Human-confirmed mapping ${source} -> ${target}`); setWorker(nextWorker); setWorkers(old => [nextWorker, ...old.filter(entry => entry.id !== nextWorker.id)]); const updated = { ...item, status: 'approved' as const, detail: `Human confirmed ${source} maps to ${target}.` }; await putRecord('approvals', updated); setApprovals(old => old.map(entry => entry.id === item.id ? updated : entry)); setMessage(`Schema mapping ${source} to ${target} saved as a new version.`);
  };
  const approve = async (item: ApprovalItem, status: 'approved' | 'rejected') => {
    const next = { ...item, status };
    await putRecord('approvals', next);
    setApprovals(old => old.map(value => value.id === item.id ? next : value));
    const payload = item.payload && typeof item.payload === 'object' ? item.payload as Record<string, unknown> : {};
    const entity = typeof payload.entity === 'string' ? payload.entity.trim() : '';
    if (entity) {
      const existing = memory.find(value => value.entity.toLowerCase() === entity.toLowerCase());
      const day = new Date().toISOString().slice(0, 10);
      const amount = typeof payload.amount === 'number' && Number.isFinite(payload.amount) ? payload.amount : 0;
      const updated: EntityMemory = {
        id: existing?.id ?? entity.toLowerCase(),
        entity,
        flagged: status === 'rejected',
        trustScore: Math.max(0, Math.min(100, (existing?.trustScore ?? 70) + (status === 'approved' ? 2 : -10))),
        updatedAt: Date.now(),
        dailySpend: { ...(existing?.dailySpend ?? {}), ...(status === 'approved' && amount > 0 ? { [day]: (existing?.dailySpend?.[day] ?? 0) + amount } : {}) }
      };
      await putRecord('memory', updated);
      setMemory(old => [updated, ...old.filter(value => value.id !== updated.id)]);
    }
    const receiptHash = await digest({ approvalId: item.id, status, payload, at: Date.now() });
    const receipt: LedgerEntry = { id: crypto.randomUUID(), at: Date.now(), worker: worker.name, workerId: worker.id, status: `approval-${status}`, summary: `Human decision for ${item.title}`, hash: receiptHash, inputHash: await digest(payload), payload };
    await putRecord('ledger', receipt);
    setLedger(old => [receipt, ...old]);
    await saveSnapshot(`Approval ${status}: ${item.title}`, `Entity trust and spend state updated after human decision: ${status}`);
    setMessage(`Decision recorded: ${status}. Company Memory, audit ledger, and snapshot updated.`);
    markGuideStep(2);
  };
  const restore = async (id: string) => { try { await restoreSnapshot(id); await loadData(); setMessage('Snapshot restored atomically. The rollback is recorded in the audit ledger.'); } catch (error) { setMessage(`Rollback refused: ${formatError(error)}`); } };
  const exportWorkspace = () => { const blob = new Blob([JSON.stringify({ format: 'lenvik-workspace.v1', exportedAt: new Date().toISOString(), workers, ledger, approvals, memory, snapshots }, null, 2)], { type: 'application/json' }); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = 'lenvik-workspace.json'; a.click(); URL.revokeObjectURL(url); };
  const importBlueprintFile = async (file?: File) => { if (!file) return; try { const imported = await importSignedBlueprint(await file.text()); const next = { ...imported, id: crypto.randomUUID() }; await saveCurrentWorker(next, 'Imported integrity-checked blueprint'); setMessage('Blueprint hash verified and worker installed. Hash integrity does not establish publisher identity.'); } catch (error) { setMessage(`Blueprint import refused: ${formatError(error)}`); } };
  const exportWorker = async () => { const packageData = await exportSignedBlueprint(worker); const blob = new Blob([JSON.stringify(packageData, null, 2)], { type: 'application/json' }); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `${worker.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.lenvik.json`; a.click(); URL.revokeObjectURL(url); setMessage('Integrity-protected blueprint package exported.'); };
  const installBlueprint = async (blueprint: WorkerBlueprint) => { const next = { ...blueprint, id: crypto.randomUUID() }; await saveCurrentWorker(next, 'Installed exchange blueprint'); };
  const testModel = async () => { setLoading(true); setProviderResult('Testing provider connection from this browser...'); try { const result = await testProvider(providerSettings); setProviderResult(`${result.detail}\n${result.models?.slice(0, 12).join(', ') || ''}`); } catch (error) { setProviderResult(`Connection failed: ${formatError(error)}`); } finally { setLoading(false); } };
  const askModel = async () => { setLoading(true); try { const answer = await reasonWithProvider(providerSettings, prompt); setProviderResult(answer || 'Provider returned an empty response.'); } catch (error) { setProviderResult(`${deterministicOfflineSummary(prompt, worker.intent, worker.rules.map(rule => rule.label))}\nProvider detail: ${formatError(error)}`); } finally { setLoading(false); } };
  const webhookRequest = async (mode: 'valid' | 'invalid' | 'expired') => {
    if (!webhookSecret) { setWebhookResult('Enter the same secret that is configured as LENVIK_WEBHOOK_SECRET in Vercel. The secret is used in memory only for this request.'); return; }
    const body = JSON.stringify({ id: `INV-${Date.now()}`, entity: 'Northstar Supply', amount: 120, total: 120, lineItems: [120], currency: 'USD' });
    const timestamp = String(Math.floor(Date.now() / 1000) - (mode === 'expired' ? 600 : 0)); const nonce = crypto.randomUUID(); const message = `${timestamp}.${nonce}.demo-worker.${body}`;
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(webhookSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']); const signatureBytes = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
    let signature = [...new Uint8Array(signatureBytes)].map(value => value.toString(16).padStart(2, '0')).join(''); if (mode === 'invalid') signature = `${signature[0] === '0' ? '1' : '0'}${signature.slice(1)}`;
    try { const response = await fetch('/api/ingest/demo-worker', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-lenvik-timestamp': timestamp, 'x-lenvik-nonce': nonce, 'x-lenvik-signature': `sha256=${signature}` }, body }); const responseText = await response.text(); setWebhookResult(`HTTP ${response.status}\n${responseText}`); } catch (error) { setWebhookResult(formatError(error)); }
  };
  const runB2B = async () => { const result = await reconcileBilateral(buyer, supplier, { quantityTolerance: 2, priceTolerance: 0.5, weightTolerance: 10, paymentDayTolerance: 5 }, { quantityTolerance: 2, priceTolerance: 0.5, weightTolerance: 10, paymentDayTolerance: 5 }); const receiptVerified = result.receipt ? await verifyBilateralReceipt(result.receipt) : false; setB2bResult({ ...result, receiptVerified }); setMessage(result.status === 'halted' ? `Bilateral settlement halted: ${result.reason}` : 'Bilateral reconciliation completed. Both cryptographic signatures verified locally. Signer identity requires trusted public keys.'); };
  const openFixture = (value: string) => { setLegacyRaw(value); setMessage('Legacy fixture loaded into the migration editor.'); };
  const runBatch = async () => {
    setLoading(true);
    try {
      const rows = Array.from({ length: 30 }, (_, index) => { const amount = 150 + ((index * 137) % 1900); const mismatch = index % 7 === 0; const date = new Date(Date.now() - (29 - index) * 24 * 60 * 60 * 1000).toISOString().slice(0, 10); const payload = { id: 'DAY-' + (index + 1), entity: 'Vendor ' + (index % 9), amount, total: mismatch ? amount + 19 : amount, lineItems: [amount], date }; return { row: index + 1, payload, result: evaluate(worker, payload) }; });
      setSimulation(rows);
      const failed = rows.filter(row => row.result.status !== 'approved');
      for (const row of failed) {
        const approval: ApprovalItem = { id: crypto.randomUUID(), at: Date.now(), kind: 'Batch Simulation Review', title: `${worker.name}: record ${row.row}`, status: 'review', detail: row.result.reasons.join('; ') || 'Record requires review.', payload: row.payload };
        await putRecord('approvals', approval);
      }
      if (failed.length) await loadData();
      setMessage(`30 daily sample records processed. ${rows.length - failed.length} passed and ${failed.length} were routed to Needs Approval.`);
    } catch (error) { setMessage(`Batch simulation failed: ${formatError(error)}`); }
    finally { setLoading(false); }
  };

  return <div className="app-shell">
    <header className="topbar"><Link className="brand" href="/">lenvik<span>.</span></Link><div className="topbar-right"><span className="live-dot">LOCAL ENGINE</span><button className="btn" onClick={() => setConnectOpen(true)}>How to Connect</button><button className="btn" onClick={() => saveGuideVisibility(!quickStartHidden)}>{quickStartHidden ? "Reopen Guide" : "Hide Guide"}</button><button className="btn" onClick={exportWorkspace}><Download size={14}/> Export workspace</button></div></header>
    <div className="layout"><aside className="sidebar">
  <div className="side-label">WORKSPACE</div>
  {primaryNavigation.map(([id, label, Icon, group]) => <button key={id} className={primaryGroup === group ? 'nav-item active' : 'nav-item'} onClick={() => { setPrimaryGroup(group); setTab(id); }}><Icon size={16}/><span>{label}</span>{group === 'approval' && pendingCount > 0 && <i className="pending-badge">{pendingCount}</i>}</button>)}
  <div className="lab-toggle-wrap"><button className={labOpen ? 'lab-toggle enabled' : 'lab-toggle'} onClick={() => setLabOpen(value => !value)} aria-expanded={labOpen}><span>Developer &amp; Safety Lab</span><b>{labOpen ? 'On' : 'Off'}</b></button>
    {labOpen && <div className="lab-nav"><div className="side-label">LAB &amp; INTEGRATIONS</div>{labNavigation.map(([id, label, Icon]) => <button key={id} className={tab === id ? 'nav-item lab-item active' : 'nav-item lab-item'} onClick={() => setTab(id)}><Icon size={15}/><span>{label}</span></button>)}</div>}
  </div>
  <div className="side-foot"><span>Browser-local execution</span><b>Infrastructure $0.00</b></div>
</aside>
      <main className="content">{quickStartLoaded && !quickStartHidden && <section className="quick-start-card" aria-label="Quick Start Guide">
        <div className="quick-start-heading">
          <div><div className="eyebrow">FIRST-TIME SETUP</div><h2>Quick Start Guide (3 Steps)</h2><p>Start with a sample, check your own data, then review one decision.</p></div>
          <div className="quick-start-count"><strong>{quickSteps.filter(Boolean).length}/3</strong><span>Complete</span></div>
        </div>
        <div className="quick-start-progress" role="progressbar" aria-label="Setup progress" aria-valuemin={0} aria-valuemax={3} aria-valuenow={quickSteps.filter(Boolean).length}><span style={{ width: `${quickSteps.filter(Boolean).length / 3 * 100}%` }} /></div>
        <div className="quick-start-grid">
          <div className={quickSteps[0] ? 'quick-start-step is-complete' : 'quick-start-step'}><div className="quick-start-number">{quickSteps[0] ? <Check size={16}/> : '1'}</div><div className="quick-start-copy"><small>STEP 1</small><strong>Test a Sample Check</strong><p>Run a sample invoice and see the result on the document card.</p><button className="btn primary" onClick={() => void runQuickStartSample()}>Try Invoice Check</button></div></div>
          <div className={quickSteps[1] ? 'quick-start-step is-complete' : 'quick-start-step'}><div className="quick-start-number">{quickSteps[1] ? <Check size={16}/> : '2'}</div><div className="quick-start-copy"><small>STEP 2</small><strong>Drop Your Own File or Text</strong><p>Check a CSV export, pasted rows, text receipt, or invoice photo.</p><button className="btn primary" onClick={openBatchIntake}>Upload or Paste Data</button></div></div>
          <div className={quickSteps[2] ? 'quick-start-step is-complete' : 'quick-start-step'}><div className="quick-start-number">{quickSteps[2] ? <Check size={16}/> : '3'}</div><div className="quick-start-copy"><small>STEP 3</small><strong>Review a Flagged Mistake</strong><p>Open a paused record, read why it was flagged, then Approve or Reject.</p><button className="btn primary" onClick={openApprovalQueue}>Open Needs Approval</button></div></div>
        </div>
      </section>}<section className="operator-ribbon" aria-label="Operator progress">
        <div className="operator-metric"><small>MONEY PROTECTED</small><strong key={protectedLabel} className="metric-value">{protectedLabel}</strong><span>Verified billing errors blocked</span></div>
        <div className="operator-metric"><small>HOURS SAVED</small><strong key={metrics.hoursSaved} className="metric-value">{metrics.hoursSaved.toFixed(1)} hrs</strong><span>Estimate at 2 minutes per checked record</span></div>
        <div className="operator-metric"><small>ACTIVE STREAK</small><strong key={metrics.streakDays} className="metric-value">{metrics.streakDays}-Day</strong><span>Check at least once each calendar day</span></div>
        <div className="operator-metric rank-metric"><small>OPERATOR RANK</small><strong>Level {rank.level}: {rank.title}</strong><span>{metrics.recordsProcessed} records checked</span><div className="rank-track"><i style={{width: rank.progress + '%'}} /></div><small>{rank.next ? metrics.recordsProcessed + ' / ' + rank.next + ' records to next level' : 'Top level reached'}</small></div>
      </section><div className="content-head"><div><div className="eyebrow">OPERATIONS WORKSPACE</div><h1>{nav.find(item => item[0] === tab)?.[1]}</h1></div><button className="btn subtle" onClick={() => loadData().then(() => setMessage('Workspace state refreshed.'))}><RefreshCw size={14}/> Refresh state</button></div>
  {!labNavigation.some(([id]) => id === tab) && <div className="group-nav">{(primaryGroup === 'create' ? [['studio','Build Worker'],['legacy','Import workflow'],['exchange','Blueprint library']] : primaryGroup === 'run' ? [['workers','Active Workers'],['documents','Documents & Receipts']] : primaryGroup === 'trust' ? [['ledger','Audit Ledger'],['memory','Trusted Vendors & Customers'],['snapshots','History & Rollback']] : [['approvals','Review decisions']]).map(([id,label]) => <button key={id} className={tab === id ? 'group-nav-item active' : 'group-nav-item'} onClick={() => setTab(id as Tab)}>{label}</button>)}</div>}
  {message && <div className="notice toast" role="status" aria-live="polite"><span>{message}</span><button onClick={() => setMessage('')} aria-label="Dismiss message">×</button></div>}
        {tab === 'studio' && <>
          <section className="panel">
            <div className="panel-heading"><div><div className="eyebrow">STEP 1 OF 3</div><h2>Choose a starting point or describe your rule</h2><p>Pick a template, or explain what the worker should check in plain English.</p></div><span className="pill good">LOCAL</span></div>
            <textarea className="field" rows={4} value={worker.intent} onChange={event => { setWorker(old => ({ ...old, intent: event.target.value })); setBuilt(false); setLastRunStatus(null); }} placeholder="Example: When an invoice arrives, check the line items, block duplicate invoice numbers, and pause anything that does not add up."/>
            <div className="button-row"><button className="btn primary" onClick={compile}>Build Worker</button><button className="btn" onClick={exportWorker}><ArrowDownToLine size={14}/> Export blueprint</button></div>
            <div className="eyebrow" style={{marginTop:18}}>QUICK BLUEPRINTS</div>
            <div className="template-grid">{templates.filter(template => template.name !== 'Contract renewal monitor').map(template => <button key={template.name} className="template" onClick={() => chooseTemplate(template)}><b>{template.name}</b><span>{template.department}</span></button>)}</div>
          </section>
          <section className="panel"><div className="eyebrow">STEP 2 OF 3</div><h2>Review the Automatic Safety Checks</h2><p>These are the checks this worker will apply before a record is approved or sent for human review.</p>
            {built ? <div className="rule-list">{worker.rules.map(rule => <div key={rule.id} className="rule-row"><Check size={14}/><span>{humanRuleLabel(rule)}</span><span className="rule-inspector-label">Included</span></div>)}</div> : <div className="warning-line">Build the worker in Step 1 to see its checks here.</div>}
          </section>
          <section className="panel"><div className="eyebrow">STEP 3 OF 3</div><h2>Test it, then save and activate</h2><p>Use a passing sample or a deliberately mismatched record. Failed checks are automatically sent to Needs Approval.</p>
            <div className="subpanel"><div className="eyebrow">RECORD PREVIEW</div><p>Edit the supplier details and amounts on the card. Use Raw JSON only when you need the underlying record.</p>
              <DocumentCard payload={cardPayload} onChange={next => setPayloadText(JSON.stringify(next, null, 2))} status={cardStatus} checks={cardChecks} scanning={cardStatus === 'checking'} scanStep={scanStep} blockedMessage={cardBlockedMessage}/>
              <div className="button-row"><button className="btn" onClick={runGoodSample}>Load Good Sample</button><button className="btn" onClick={runBadSample}>Load Bad / Mismatched Sample</button><button className="btn primary" onClick={() => runWorker()}><Play size={14}/> Run Check</button></div>
              {lastRunStatus && <div className="result-grid"><div><small>Latest result</small><b className={lastRunStatus === 'approved' ? 'success-copy' : 'bad-copy'}>{lastRunStatus === 'approved' ? 'Passed' : 'Needs review'}</b></div><div><small>Waiting for review</small><b>{pendingCount}</b></div></div>}
            </div><div className="button-row"><button className="btn primary" onClick={saveAndActivate}>Save &amp; Activate Worker</button></div>
          </section>
        </>}
        {tab === 'chaos' && <section className="panel"><div className="eyebrow">25 LIVE HOSTILE INPUTS</div><h2>Execute hostile cases in a Web Worker</h2><p>Each payload is sent through the active worker guardrail pipeline. A safe block counts as a resilience test pass. Crashes and unexpected accepts lower the score.</p><div className="button-row"><button className="btn primary" disabled={loading} onClick={() => executeChaos(false)}><Play size={14}/> Run 25 tests</button><button className="btn" disabled={loading} onClick={autoHarden}><ShieldCheck size={14}/> Auto-harden and re-test</button></div>{chaos && <><div className="stat-grid"><div><b>{chaos.score}%</b><span>Resilience score</span></div><div><b>{chaos.blocked}/25</b><span>Hostile payloads blocked</span></div><div><b>{chaos.crashed}</b><span>Worker crashes</span></div></div><div className="table-wrap"><table><thead><tr><th>Payload</th><th>Outcome</th><th>Details</th></tr></thead><tbody>{chaos.outcomes.map((item: any, index: number) => <tr key={index}><td>{item.name}</td><td><span className={`status ${item.disposition === 'block' ? 'good' : 'bad'}`}>{item.disposition}</span></td><td>{item.detail}</td></tr>)}</tbody></table></div></>}</section>}
        {tab === 'schema' && <section className="panel"><div className="eyebrow">CONFIDENCE-GATED FIELD MAPPING</div><h2>Detect schema drift without guessing</h2><p>Exact keys, known aliases, Levenshtein similarity, and runtime type validation produce a score from 0.00 to 1.00.</p><textarea className="field mono" rows={7} value={schemaRaw} onChange={event => setSchemaRaw(event.target.value)}/><button className="btn primary" onClick={runSchemaHealing}>Analyse and self-heal</button>{schemaReport.map((item, index) => <div key={index} className="mapping-card"><div className="mapping-head"><b>{item.target}</b><span className={`status ${item.status === 'auto-patched' ? 'good' : item.status === 'approval' ? 'warn' : 'bad'}`}>{item.status}</span></div><p>{item.diagnostic}</p>{item.candidates?.slice(0, 4).map((candidate: any) => <div className="candidate" key={candidate.source}><span>{candidate.source} to {candidate.target}</span><b>{candidate.score.toFixed(2)}</b><small>{candidate.method} | type {candidate.typeMatch ? 'match' : 'mismatch'}</small></div>)}{item.patchHash && <code>SHA-256 patch: {item.patchHash}</code>}</div>)}</section>}
        {tab === 'maker' && <section className="panel"><div className="eyebrow">INDEPENDENT ADVERSARIAL AUDIT</div><h2>Maker proposal versus Checker verdict</h2><p>The Maker drafts the action. The Checker independently recomputes raw line-item math, risk flags, cumulative spend, and duplicate input hashes.</p><label>Daily spend ceiling<input className="field" type="number" value={riskLimit} onChange={event => setRiskLimit(Number(event.target.value))}/></label><button className="btn primary" onClick={runMaker}>Run independent passes</button>{makerResult && <div className="split-grid"><div className="subpanel"><h3>Maker proposal</h3><pre>{JSON.stringify(makerResult.maker, null, 2)}</pre></div><div className="subpanel"><h3>Checker audit verdict</h3><span className={`status ${makerResult.status === 'approved' ? 'good' : 'bad'}`}>{makerResult.status}</span><pre>{JSON.stringify(makerResult.checker, null, 2)}</pre></div></div>}{makerResult?.reasons?.map((reason: string) => <div className="warning-line" key={reason}>{reason}</div>)}</section>}
        {tab === 'snapshots' && <section className="panel"><div className="eyebrow">IMMUTABLE LOCAL SNAPSHOTS</div><h2>Time Machine</h2><p>Worker rule edits, self-healing patches, and Company Memory updates create versioned snapshots. Restore verifies the snapshot root and commits worker, memory, and rollback ledger changes in one IndexedDB transaction.</p><button className="btn" onClick={() => saveSnapshot('Manual snapshot').then(() => loadData())}>Create snapshot now</button>{snapshots.map(snapshot => <div key={snapshot.id} className="snapshot-row"><div><b>{new Date(snapshot.at).toLocaleString()}</b><p>{snapshot.reason}</p><small>{snapshot.workerCount} workers, {snapshot.memoryCount} memory entries</small><small>State change: {snapshot.ruleDiff}</small><code>{snapshot.rootHash}</code></div><button className="btn" onClick={() => restore(snapshot.id)}><RotateCcw size={14}/> Restore snapshot</button></div>)}</section>}
        {tab === 'documents' && <section className="panel" id="document-extractor"><div className="eyebrow">CLIENT-SIDE DOCUMENT INTAKE</div><h2>Extract documents and receipts</h2><p>TXT, CSV, JSON, EML, pasted invoice text, and image OCR are processed in the browser. Image OCR lazy-loads Tesseract.js from a CDN only after an image is selected.</p><label className="file-drop"><Upload size={20}/> Choose a document<input type="file" accept=".txt,.csv,.json,.eml,.md,image/*" onChange={event => onDocumentFile(event.target.files?.[0])}/></label><textarea className="field mono" rows={8} value={documentText} onChange={event => setDocumentText(event.target.value)}/><button className="btn primary" disabled={loading} onClick={runDocumentText}>Extract pasted text</button>{documentResult && <div className="subpanel"><div className="mapping-head"><h3>Extracted document</h3><span className={`status ${documentResult.math.matches === false ? 'bad' : 'good'}`}>{documentResult.math.matches === false ? 'MATH MISMATCH' : 'REVIEW REQUIRED'}</span></div><div className="result-grid">{[['Vendor', documentResult.vendor], ['Document ID', documentResult.documentId], ['Date', documentResult.date], ['Currency', documentResult.currency], ['Tax', documentResult.tax], ['Weight', documentResult.weight], ['Grand total', documentResult.grandTotal], ['Computed line total', documentResult.math.computed]].map(([label, value]) => <div key={label}><small>{label}</small><b>{value ?? 'Not detected'}</b></div>)}</div>{documentResult.diagnostics.map(text => <div className="warning-line" key={text}>{text}</div>)}<pre>{JSON.stringify(documentResult.lineItems, null, 2)}</pre><button className="btn primary" onClick={pipeDocument}>Send extracted JSON to active worker</button></div>}</section>}
        {tab === 'legacy' && <section className="panel"><div className="eyebrow">LEGACY WORKFLOW CONVERTER</div><h2>Convert n8n, Make, and Zapier flows</h2><p>Node and connection metadata is converted to a Lenvik worker. Imported executable code is never run. Field expressions remain inert metadata.</p><div className="button-row">{legacyFixtures.map(fixture => <button className="btn" key={fixture.name} onClick={() => openFixture(fixture.raw)}>{fixture.name}</button>)}</div><textarea className="field mono" rows={10} value={legacyRaw} onChange={event => setLegacyRaw(event.target.value)}/><div className="button-row"><button className="btn primary" onClick={compileLegacy}>Compile and install worker</button><button className="btn" onClick={() => { try { const result = migrateLegacy(legacyRaw); const blob = new Blob([JSON.stringify(exportLegacy(result.worker), null, 2)], { type: 'application/json' }); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = 'lenvik-exported-legacy-flow.json'; a.click(); URL.revokeObjectURL(url); } catch (error) { setMessage(formatError(error)); } }}>Export to legacy JSON</button></div>{legacyResult && <div className="subpanel"><h3>{legacyResult.worker.name}</h3><p>Detected {legacyResult.source} flow with {legacyResult.sourceNodeCount} source nodes.</p><p>Trigger: {legacyResult.trigger}</p><p>Actions: {legacyResult.actions.join(', ') || 'No action metadata found'}</p><p>Conditions: {legacyResult.conditions.join(' | ') || 'No condition nodes found'}</p><p>Expressions: {legacyResult.expressions.join(', ') || 'None found'}</p><p>Glue nodes removed: {legacyResult.glueNodesRemoved.join(', ') || 'None'}</p><p className="muted">{legacyResult.warnings.join(' ')}</p><p>Connections: {legacyResult.connectionEdges.join(' | ') || 'No explicit edges found'}</p></div>}</section>}
        {tab === 'webhooks' && <section className="panel"><div className="eyebrow">EDGE AUTHENTICATION GATEWAY</div><h2>HMAC-SHA256 webhook tester</h2><p>Configure <code>LENVIK_WEBHOOK_SECRET</code> in Vercel. The browser tester signs each request using timestamp, nonce, worker ID, and exact raw body. The gateway validates freshness, signature, payload schema, and line-item math.</p><label>Webhook secret<input className="field" type="password" autoComplete="off" value={webhookSecret} onChange={event => setWebhookSecret(event.target.value)} placeholder="Same value as the Vercel environment secret"/></label><div className="button-row"><button className="btn primary" onClick={() => webhookRequest('valid')}>Send valid signature</button><button className="btn" onClick={() => webhookRequest('invalid')}>Test invalid signature</button><button className="btn" onClick={() => webhookRequest('expired')}>Test expired timestamp</button></div>{webhookResult && <pre className="terminal">{webhookResult}</pre>}<div className="warning-line">Replay note: timestamp expiry is enforced globally. Nonce reuse is blocked within the serving Edge isolate. A globally durable replay ledger requires shared durable storage, which is not included in a zero-infrastructure browser-first build.</div></section>}
{tab === 'models' && <section className="panel"><div className="eyebrow">BROWSER DIRECT BYOK</div><h2>Optional model adapters</h2><p>Keys are stored in this browser's localStorage and are not sent to Lenvik's backend. Provider APIs may reject browser requests due to CORS or account policy. Ollama must be running locally with browser access enabled.</p><label>Provider<select className="field" value={provider} onChange={event => { const next = event.target.value as ModelProvider; setProvider(next); setProviderSettings(loadProviderSettings(next)); setProviderResult(''); }}><option value="openai">OpenAI</option><option value="anthropic">Anthropic</option><option value="gemini">Google Gemini</option><option value="groq">Groq</option><option value="ollama">Ollama local</option></select></label><div className="form-grid"><label>Model<input className="field" value={providerSettings.model} onChange={event => setProviderSettings(old => ({ ...old, model: event.target.value }))}/></label><label>API key<input className="field" type="password" autoComplete="off" value={providerSettings.apiKey ?? ''} onChange={event => setProviderSettings(old => ({ ...old, apiKey: event.target.value }))} placeholder={provider === 'ollama' ? 'Not required' : 'Key stays in this browser'}/></label></div><label>Optional base URL<input className="field" value={providerSettings.baseUrl ?? ''} onChange={event => setProviderSettings(old => ({ ...old, baseUrl: event.target.value }))} placeholder="Use provider default"/></label><div className="button-row"><button className="btn" onClick={() => { saveProviderSettings(providerSettings); setMessage('Provider settings saved to browser localStorage.'); }}>Save locally</button><button className="btn primary" disabled={loading} onClick={testModel}>Test connection</button></div><textarea className="field" rows={4} value={prompt} onChange={event => setPrompt(event.target.value)}/><button className="btn primary" disabled={loading} onClick={askModel}>Run optional reasoning step</button>{providerResult && <pre className="terminal">{providerResult}</pre>}<p className="muted">Model output is advisory text only. It never overrides deterministic validation or approves an operational action.</p></section>}
        {tab === 'b2b' && <section className="panel"><div className="eyebrow">BILATERAL NEGOTIATION</div><h2>Buyer versus supplier reconciliation</h2><p>Two isolated participant term sets use the strictest shared tolerance. Discrepancies inside tolerance are counter-proposed to a midpoint. Hard discrepancies halt settlement.</p><div className="split-grid">{([['Buyer terms', buyer, setBuyer], ['Supplier terms', supplier, setSupplier]] as const).map(([title, terms, setter]) => <div className="subpanel" key={title}><h3>{title}</h3>{(['orderId', 'quantity', 'unitPrice', 'freightWeight', 'paymentDays', 'currency'] as const).map(key => <label key={key}>{key}<input className="field" value={terms[key]} onChange={event => setter(old => ({ ...old, [key]: ['orderId', 'currency'].includes(key) ? event.target.value : Number(event.target.value) }))}/></label>)}</div>)}</div><button className="btn primary" onClick={runB2B}>Negotiate and settle</button>{b2bResult && <div className="subpanel"><div className="mapping-head"><h3>Settlement outcome</h3><span className={`status ${b2bResult.status === 'halted' ? 'bad' : 'good'}`}>{b2bResult.status}</span></div>{b2bResult.rounds.map((round: any) => <div className="round-row" key={round.round}><b>Round {round.round}</b><p>{round.action}</p><small>{round.differences.join('; ') || 'No differences'}</small></div>)}{b2bResult.receipt && <><p>ECDSA signature integrity: {b2bResult.receiptVerified ? 'verified' : 'failed'}. Signer identity is not established without a trusted key registry.</p><pre>{JSON.stringify(b2bResult.receipt, null, 2)}</pre></>}</div>}</section>}
        {tab === 'exchange' && <section className="panel"><div className="eyebrow">LOCAL BLUEPRINT CATALOGUE</div><h2>Inspect, benchmark, install, import, export</h2><p>These are bundled industry starter blueprints, not user-submitted community ratings. Each benchmark is generated by 100 deterministic synthetic records in this browser.</p><div className="button-row"><input className="field" style={{maxWidth:360}} placeholder="Filter by name or department" value={exchangeQuery} onChange={event => setExchangeQuery(event.target.value)}/><button className="btn" onClick={exportWorker}>Export current .lenvik.json</button><label className="btn file-button">Import blueprint<input type="file" accept=".json,.lenvik.json" onChange={event => importBlueprintFile(event.target.files?.[0])}/></label></div>{exchangeBlueprints().filter(({ blueprint: template }) => `${template.name} ${template.department} ${template.intent}`.toLowerCase().includes(exchangeQuery.toLowerCase())).map(({ blueprint: template }) => <div className="exchange-row" key={template.name}><div><b>{template.name}</b><p>{template.department} | {template.rules.length} deterministic rules</p><small>Rule preview: {template.rules.map(rule => rule.kind).join(', ')}</small>{benchmark[template.id] && <small>100-record benchmark: {benchmark[template.id].approved} approved, {benchmark[template.id].review} review, {benchmark[template.id].rejected} rejected</small>}</div><div className="button-row"><button className="btn" onClick={async () => { const result = await benchmarkBlueprint(template); setBenchmark(old => ({ ...old, [template.id]: result })); }}>Benchmark 100</button><button className="btn primary" onClick={() => installBlueprint(template)}>Install to workspace</button></div></div>)}</section>}
{tab === 'approvals' && <section className="panel" id="needs-approval-panel"><div className="eyebrow">HUMAN CONTROL POINT</div><h2>{pendingCount} pending decisions</h2><p>Failed checks stop here instead of moving forward. Read the reason and record, then choose Approve or Reject. Your decision is saved in History &amp; Trust.</p>{approvals.length ? approvals.map(item => <div className="approval-row" key={item.id}><div><div className="mapping-head"><b>{item.title}</b><span className={`status ${item.status === 'review' ? 'warn' : item.status === 'approved' ? 'good' : 'bad'}`}>{item.status}</span></div><small>{item.kind} | {new Date(item.at).toLocaleString()}</small><p>{item.detail}</p>{item.candidates && <div>{(item.candidates as any[]).map((candidate: any) => <div className="candidate" key={candidate.source}><span>{candidate.source} to {candidate.target} | {candidate.score.toFixed(2)}</span><button className="btn primary" onClick={() => confirmSchemaMapping(item, candidate)}>Confirm this mapping</button></div>)}</div>}</div>{item.status === 'review' && item.kind !== 'Schema Ambiguity Review' && <div className="button-row"><button className="btn primary" onClick={() => approve(item, 'approved')}>Approve</button><button className="btn" onClick={() => approve(item, 'rejected')}>Reject</button></div>}</div>) : <p>No review items.</p>}</section>}
        {tab === 'workers' && <>
          <section className="panel morning-panel" id="morning-batch-drop">
            <div className="panel-heading"><div><div className="eyebrow">MORNING BATCH DROP</div><h2>Start the day with one clean sweep</h2><p>Drop any CSV, an Excel or Google Sheets export saved as CSV, a text receipt, or an invoice photo. You can also paste rows from email or WhatsApp.</p></div><span className="pill good">BROWSER ONLY</span></div>
            <button className="btn primary" disabled={loading} onClick={runMorningBatch}>Load Morning Batch (5 Mixed Invoices)</button>
            <div className={'batch-dropzone' + (batchDragOver ? ' dragging' : '')}
              onDragOver={event => { event.preventDefault(); setBatchDragOver(true); }}
              onDragLeave={() => setBatchDragOver(false)}
              onDrop={event => { event.preventDefault(); setBatchDragOver(false); void handleBatchFile(event.dataTransfer.files?.[0]); }}>
              <Upload size={26}/><strong>Drop a CSV export, text receipt, or invoice photo</strong><span>Export Excel or Google Sheets as CSV first. TXT and JSON files are also supported.</span>
              <label className="btn file-button">Choose file<input type="file" accept=".csv,.txt,.json,.eml,.md,image/*" onChange={event => void handleBatchFile(event.target.files?.[0])}/></label>
            </div>
            <label className="batch-paste-label">Paste rows or messages from Excel, email, or WhatsApp<textarea className="field" rows={4} value={batchPaste} onChange={event => setBatchPaste(event.target.value)} placeholder="Paste a CSV table, tab-separated spreadsheet rows, or a single invoice text block."/></label>
            <div className="button-row"><button className="btn" disabled={loading || !batchPaste.trim()} onClick={() => void processBatchText(batchPaste)}>Check pasted records</button>{loading && <span className="muted">Checking records in this browser...</span>}</div>
            {batchSummary && <div className="batch-summary" role="status">{batchSummary}</div>}
            {batchOutcomes.length > 0 && <div className="batch-results" aria-label="Morning batch results">{batchOutcomes.map((item, index) => <div className={item.status === 'approved' ? 'batch-result batch-result-good' : 'batch-result batch-result-review'} key={item.id + '-' + index}><b>{item.status === 'approved' ? '✓' : '!'}</b><span>{item.id}</span><small>{item.status === 'approved' ? 'Auto-approved' : 'Needs Approval'}{item.protectedAmount > 0 ? ' · ' + currencyText(item.protectedAmount, item.currency) + ' protected' : ''}</small></div>)}</div>}
          </section>
          <section className="panel"><div className="eyebrow">SAVED WORKERS</div><h2>{workers.length} browser-local workers</h2>{workers.map(item => <div className="exchange-row" key={item.id}><div><b>{item.name}</b><p>{item.department} | {item.rules.length} rules</p></div><div className="button-row"><button className="btn" onClick={() => { setWorker(item); setPayloadText(JSON.stringify(samplePayloadForIntent(item.intent), null, 2)); setBuilt(true); setPrimaryGroup('create'); setTab('studio'); setMessage('Selected ' + item.name + ' for editing and testing.'); }}>Open worker</button><button className="btn primary" onClick={() => { setWorker(item); setPayloadText(JSON.stringify(samplePayloadForIntent(item.intent), null, 2)); setBuilt(true); setPrimaryGroup('create'); setTab('studio'); setMessage('Active worker set to ' + item.name + '.'); }}>Set active</button></div></div>) }<div className="panel-sub"><div className="eyebrow">30-DAY SAMPLE SIMULATION</div><button className="btn" disabled={loading} onClick={runBatch}>Run 30-day sample simulation and queue exceptions</button>{simulation.length > 0 && <p>{simulation.filter(item => item.result.status === 'approved').length} approved, {simulation.filter(item => item.result.status === 'review').length} review, {simulation.filter(item => item.result.status === 'rejected').length} rejected.</p>}</div></section>
        </>}
        {tab === 'ledger' && <section className="panel"><div className="eyebrow">VERIFIED PROOF RECEIPTS</div><div className="panel-heading"><div><h2>{ledger.length} audit events</h2><p>Browser-generated hashes help identify changes to recorded data.</p></div><button className="btn primary" onClick={async () => { try { const summary = 'Lenvik Audit Summary\\n' + metrics.recordsProcessed + ' documents checked, ' + metrics.protectedRecords + ' billing errors blocked, ' + protectedLabel + ' protected in ' + (metrics.totalComputeMs / 1000).toFixed(1) + 's total compute.\\n' + metrics.streakDays + '-day active streak. Level ' + rank.level + ': ' + rank.title + '.'; await navigator.clipboard.writeText(summary); setMessage('Savings summary copied. Paste it into your team chat or weekly update.'); } catch { setMessage('Clipboard access is unavailable in this browser.'); } }}>Copy Savings Summary</button></div>{ledger.map(entry => <div className="ledger-row" key={entry.id}><div><b>{entry.worker} | {entry.status}</b><p>{new Date(entry.at).toLocaleString()} | {entry.summary}</p><code>{entry.hash}</code></div></div>)}</section>}
        {tab === 'memory' && <section className="panel"><div className="eyebrow">COMPANY MEMORY</div><h2>Trusted vendors and customers</h2><div className="form-grid"><label>Entity<input className="field" value={entityName} onChange={event => setEntityName(event.target.value)}/></label><label>Trust score<input className="field" type="number" min={0} max={100} value={trustScore} onChange={event => setTrustScore(Number(event.target.value))}/></label></div><div className="button-row"><button className="btn primary" onClick={saveMemory}>Flag and version entity</button></div>{memory.map(item => <div className="exchange-row" key={item.id}><div><b>{item.entity}</b><p>Trust score: {item.trustScore} | Flagged: {String(item.flagged)} | Today spend: {item.dailySpend?.[new Date().toISOString().slice(0, 10)] ?? 0}</p></div><div className="button-row"><span className={`status ${item.flagged ? 'warn' : 'good'}`}>{item.flagged ? 'REVIEW' : 'CLEAR'}</span>{item.flagged && <button className="btn" onClick={async () => { const next = { ...item, flagged: false, updatedAt: Date.now() }; await putRecord('memory', next); await saveSnapshot(`Company Memory risk flag cleared: ${item.entity}`); await loadData(); }}>Clear risk flag</button>}</div></div>)}</section>}
      {connectOpen && <div className="connect-overlay" onMouseDown={() => setConnectOpen(false)}>
        <section className="connect-drawer" role="dialog" aria-modal="true" aria-labelledby="connect-title" onMouseDown={event => event.stopPropagation()}>
          <div className="connect-header"><div><div className="eyebrow">CONNECT YOUR DAILY WORK</div><h2 id="connect-title">How to Connect</h2><p>Choose the easiest way to get your daily records into Lenvik.</p></div><button className="btn connect-close" aria-label="Close connection guide" onClick={() => setConnectOpen(false)}><X size={17}/></button></div>
          <div className="connect-method-grid">
            <article className="connect-method"><div className="connect-method-title"><span>METHOD 1</span><b>Drag &amp; Drop Daily Files</b><i>ZERO SETUP</i></div><p>Export your orders, invoices, or inventory from Excel, Google Sheets, or your accounting software as a CSV or TXT file. Open Run &amp; Check Data and drop it into the file area. Lenvik checks each usable row in your browser.</p><button className="btn primary" onClick={openBatchIntake}>Open Run &amp; Check Data</button></article>
            <article className="connect-method"><div className="connect-method-title"><span>METHOD 2</span><b>Paste From Email or WhatsApp</b></div><p>Copy a supplier quote, bill, or order message from Gmail or WhatsApp. Open Document Extractor, paste the text, select Extract pasted text, review the fields, and send the result to your active worker. Invoice photos can also be selected for text extraction.</p><button className="btn primary" onClick={openDocumentExtractor}>Open Document Extractor</button></article>
            <article className="connect-method connect-method-wide"><div className="connect-method-title"><span>METHOD 3</span><b>Connect an App With a Webhook URL</b></div><p>Use this URL as the destination for an HTTP POST workflow in Shopify, Typeform, Google Forms, Zapier, Make, or n8n.</p><div className="connect-webhook-row"><code>{webhookUrl || 'Preparing your worker URL...'}</code><button className="btn primary" onClick={() => void copyWebhookUrl()} disabled={!webhookUrl}><Copy size={14}/> Copy Your Worker Webhook URL</button></div><ol><li>Copy your unique Lenvik Webhook URL.</li><li>Paste it into the Send Webhook or HTTP POST action in your app or automation.</li><li>Each signed submission is checked for its authentication, JSON shape, and line-item math before an acceptance receipt is returned.</li></ol><div className="connect-note"><strong>Important setup and current limit</strong><p>Set <code>LENVIK_WEBHOOK_SECRET</code> in Vercel. Each request must include <code>x-lenvik-timestamp</code>, <code>x-lenvik-nonce</code>, and an HMAC-SHA256 <code>x-lenvik-signature</code>. A Make or n8n step can create these headers; a basic POST action alone is not enough. This endpoint currently validates authenticated intake and line-item math. It does not load your browser-saved worker rules or place records in Needs Approval.</p></div></article>
            <article className="connect-method connect-method-wide"><div className="connect-method-title"><span>METHOD 4</span><b>Optional AI Brain (BYOK)</b></div><p>Lenvik's math, duplicate, and rule checks work free without any API key. Add your own Gemini, Groq, or OpenAI key only when you want a model to read complex contracts or long emails. Keys entered here stay in this browser.</p><button className="btn" onClick={openModelConnections}>Open Model Connections</button></article>
          </div>
        </section>
      </div>}
      </main>
    </div>
  </div>;
}
