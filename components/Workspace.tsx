"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from "react";
import Link from "next/link";
import * as XLSX from "xlsx";
import {
  Activity, ArrowRight, Bot, Check, CheckCircle2, ChevronRight, Clock3, Copy, Download,
  FileCheck2, FileSpreadsheet, FileText, GitBranch, Globe2, History, Loader2, LockKeyhole, Pause,
  Play, Plus, RefreshCw, ShieldAlert, ShieldCheck, Upload, Webhook, X
} from "lucide-react";
import { compileIntent } from "@/lib/engine/compiler";
import { evaluate, makeSimulation } from "@/lib/engine/runtime";
import { extractDocumentText, extractFile } from "@/lib/engine/doc-extractor";
import { healSchema, type HealingDecision } from "@/lib/engine/schema-healer";
import { digest } from "@/lib/engine/ledger";
import {
  deleteProviderSettings, deterministicOfflineSummary, loadProviderSettings, reasonWithProvider,
  saveProviderSettings, testProvider, type ModelProvider, type ProviderSettings
} from "@/lib/engine/llm-adapters";
import type { Evaluation, WorkerBlueprint } from "@/lib/engine/types";
import { getRecords, putRecord, recordWorkspaceTelemetry } from "@/lib/storage/db";
import { relayRequest } from "@/lib/engine/connectors";
import FreightVerification from "@/components/FreightVerification";
import ConnectorHub from "@/components/ConnectorHub";
import { derivePromptPlan, mergePromptRefinement } from "@/lib/engine/prompt-parser";

type TriggerMode = "manual" | "file" | "interval" | "webhook";
type ActionType = "none" | "slack" | "discord" | "webhook";
type AiTask = "Summarize" | "Classify" | "Draft Reply" | "Extract Custom JSON";
type Automation = WorkerBlueprint & {
  enabled: boolean;
  triggerMode: TriggerMode;
  intervalMinutes: 1 | 5 | 15;
  pollUrl: string;
  actionType: ActionType;
  actionUrl: string;
  requireApproval: boolean;
  aiEnabled: boolean;
  aiProvider: ModelProvider;
  aiTask: AiTask;
};
type RunRecord = {
  id: string;
  at: number;
  worker: string;
  workerId: string;
  status: "success" | "waiting_approval" | "blocked" | "error";
  summary: string;
  hash: string;
  inputHash: string;
  payload: Record<string, unknown>;
  evaluation?: Evaluation;
  aiOutput?: string;
  actionStatus?: string;
  source: string;
};
type ApprovalRecord = {
  id: string;
  at: number;
  kind: string;
  title: string;
  status: "review" | "approved" | "rejected";
  detail: string;
  payload: Record<string, unknown>;
  automation: Automation;
  runId: string;
  evaluation: Evaluation;
  aiOutput?: string;
  mappingDecisions?: HealingDecision[];
};
type Tab = "build" | "automations" | "approvals" | "runs" | "freight" | "connectors";
type Blueprint = { title: string; intent: string; trigger: TriggerMode; aiTask: AiTask };
type BuilderDraft = { id: string; prompt: string; createdAt: number };
type BuilderChatMessage = { id: string; role: "assistant" | "user"; content: string };
const blueprints: Blueprint[] = [
  { title: "Lead Webhook -> AI Qualifier -> Discord/Slack Alert", intent: "When a lead arrives, classify the company fit, require a stable lead ID and company name, block duplicate lead IDs, and alert sales when qualified.", trigger: "webhook", aiTask: "Classify" },
  { title: "Order/Invoice Arrival -> Math & Fraud Check -> Approval + Export", intent: "When an invoice arrives, reconcile line items against subtotal and tax, block duplicate invoice IDs, require vendor details, and pause mismatches for review.", trigger: "file", aiTask: "Extract Custom JSON" },
  { title: "Support Message -> AI Sentiment Triage -> Urgent Escalation", intent: "When a support message arrives, classify sentiment and urgency, require a stable ticket ID and customer name, and escalate messages with urgent risk.", trigger: "manual", aiTask: "Classify" },
  { title: "API Data Sync -> Self-Healing Schema Mapper -> Outbound Webhook", intent: "Poll an API, map renamed fields with confidence checks, require a stable ID and entity, validate amounts, and send normalized JSON to an outbound webhook.", trigger: "interval", aiTask: "Summarize" }
];

const providers: ModelProvider[] = ["gemini", "groq", "openai", "anthropic", "openrouter", "ollama"];

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function newId() { return crypto.randomUUID(); }
function webhookUrl(id: string) { return typeof window === "undefined" ? "/api/ingest/" + id : window.location.origin + "/api/ingest/" + id; }
function readable(value: unknown): string {
  if (typeof value === "string") return value;
  try { return JSON.stringify(value, null, 2); } catch { return String(value); }
}
function csvCell(value: unknown) {
  const text = typeof value === "string" ? value : readable(value);
  return '"' + text.replace(/"/g, '""').replace(/\r?\n/g, " ") + '"';
}
function getName(payload: Record<string, unknown>) {
  return String(payload.id ?? payload.invoiceId ?? payload.documentId ?? payload.reference ?? "event-" + newId().slice(0, 8));
}

function extractedToPayload(value: ReturnType<typeof extractDocumentText>, source: string): Record<string, unknown> {
  return {
    id: value.documentId || source + "-" + newId().slice(0, 8),
    entity: value.vendor || "Unidentified sender",
    amount: value.grandTotal ?? value.subtotal ?? 0,
    total: value.grandTotal ?? value.subtotal ?? 0,
    subtotal: value.subtotal ?? undefined,
    tax: value.tax ?? undefined,
    currency: (value.currency || "USD").toUpperCase(),
    date: value.date || undefined,
    lineItems: value.lineItems.map(line => ({
      description: line.description,
      quantity: line.quantity,
      unitPrice: line.unitPrice
    })),
    weight: value.weight ?? undefined,
    source,
    rawText: value.source
  };
}

async function pdfText(file: File): Promise<string> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const chunks: string[] = [];
  let worker: Awaited<ReturnType<(typeof import("tesseract.js"))["createWorker"]>> | null = null;
  try {
    for (let pageNo = 1; pageNo <= pdf.numPages; pageNo += 1) {
      const page = await pdf.getPage(pageNo);
      const text = await page.getTextContent();
      const pageText = text.items
        .filter(item => "str" in item)
        .map(item => "str" in item ? item.str : "")
        .join(" ");
      if (pageText.trim().length > 15) {
        chunks.push(pageText);
        continue;
      }
      const tesseract = await import("tesseract.js");
      if (!worker) worker = await tesseract.createWorker("eng");
      const viewport = page.getViewport({ scale: 1.5 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("This browser could not prepare the scanned PDF page.");
      await page.render({ canvasContext: ctx, viewport }).promise;
      const image = await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("Could not render scanned page.")), "image/png"));
      const recognized = await worker.recognize(image);
      chunks.push(recognized.data.text);
      canvas.width = 0;
      canvas.height = 0;
    }
  } finally {
    if (worker) await worker.terminate();
    await pdf.destroy();
  }
  return chunks.join("\n\n");
}

async function payloadsFromFile(file: File): Promise<Record<string, unknown>[]> {
  const ext = file.name.toLowerCase().split(".").pop() || "";
  if (ext === "xlsx" || ext === "xls" || ext === "csv") {
    const workbook = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: true, raw: false });
    const rows: Record<string, unknown>[] = [];
    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName];
      if (sheet) rows.push(...XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "" }));
    }
    if (!rows.length) throw new Error("No rows were found in this workbook.");
    return rows.map(row => ({ ...row, source: file.name, id: getName(row) }));
  }
  if (ext === "pdf") {
    const text = await pdfText(file);
    return [extractedToPayload(extractDocumentText(text, file.name), file.name)];
  }
  if (file.type.startsWith("image/")) {
    const extracted = await extractFile(file);
    return [extractedToPayload(extracted, file.name)];
  }
  const text = await file.text();
  try {
    const parsed = JSON.parse(text);
    const values = Array.isArray(parsed) ? parsed : [parsed];
    const rows = values.map(item => ({ ...asRecord(item), source: file.name }));
    return rows.map(row => ({ ...row, id: getName(row) }));
  } catch {
    return [extractedToPayload(extractDocumentText(text, file.name), file.name)];
  }
}

function defaultInput(blueprintIndex: number): string {
  const examples = [
    { id: "LEAD-1082", company: "Aster Labs", email: "hello@aster.example", message: "We need a logistics quote for 40 shipments each month.", amount: 16000, source: "website" },
    { id: "INV-2048", vendor: "Northstar Supply", entity: "Northstar Supply", amount: 1420, total: 1420, subtotal: 1200, tax: 220, currency: "USD", lineItems: [{ description: "Widget A", quantity: 2, unitPrice: 250 }, { description: "Widget B", quantity: 1, unitPrice: 700 }] },
    { id: "TICKET-882", customer: "Aster Labs", entity: "Aster Labs", amount: 0, message: "Our shipment is blocked and nobody has replied. Please escalate this today.", sentiment: "negative", urgency: "high" },
    { record_id: "SYNC-440", company_name: "Meridian Freight", grand_total: 8200, currency: "MYR", invoice_date: "2026-12-31" }
  ];
  return JSON.stringify(examples[blueprintIndex] || examples[1], null, 2);
}

export default function Workspace() {
  const [tab, setTab] = useState<Tab>("build");
  const [automations, setAutomations] = useState<Automation[]>([]);
  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [intent, setIntent] = useState(blueprints[1].intent);
  const [selectedBlueprint, setSelectedBlueprint] = useState(1);
  const [triggerMode, setTriggerMode] = useState<TriggerMode>("file");
  const [intervalMinutes, setIntervalMinutes] = useState<1 | 5 | 15>(5);
  const [pollUrl, setPollUrl] = useState("");
  const [actionType, setActionType] = useState<ActionType>("none");
  const [actionUrl, setActionUrl] = useState("");
  const [requireApproval, setRequireApproval] = useState(true);
  const [aiEnabled, setAiEnabled] = useState(true);
  const [aiProvider, setAiProvider] = useState<ModelProvider>("gemini");
  const [aiTask, setAiTask] = useState<AiTask>("Extract Custom JSON");
  const [inputText, setInputText] = useState(defaultInput(1));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [lastResult, setLastResult] = useState<RunRecord | null>(null);
  const [dragging, setDragging] = useState(false);
  const [simResult, setSimResult] = useState<{ approved: number; review: number; rejected: number } | null>(null);
  const [providerKey, setProviderKey] = useState("");
  const [providerModel, setProviderModel] = useState("gemini-2.0-flash");
  const [providerBaseUrl, setProviderBaseUrl] = useState("");
  const [providerTest, setProviderTest] = useState("");
  const [importReport, setImportReport] = useState("");
  const [webhookTest, setWebhookTest] = useState("");
  const [webhookTestBusy, setWebhookTestBusy] = useState(false);
  const [webhookAutomationId, setWebhookAutomationId] = useState("");
  const [builderChatInput, setBuilderChatInput] = useState("");
  const [builderMessages, setBuilderMessages] = useState<BuilderChatMessage[]>([
    { id: "builder-welcome", role: "assistant", content: "Tell me what to add, remove, or change. I will update the three stages without running an action." }
  ]);
  const builderDraftId = useRef<string | null>(null);
  const draftId = useRef("draft-" + newId());
  const runAutomationRef = useRef<(automation: Automation, payload: Record<string, unknown>, source: string) => Promise<void>>(async () => undefined);

  const refresh = useCallback(async () => {
    try {
      const [storedAutomationsRaw, storedRunsRaw, storedApprovalsRaw] = await Promise.all([
        getRecords<Automation>("workers"),
        getRecords<RunRecord>("ledger"),
        getRecords<ApprovalRecord>("approvals")
      ]);
      const storedAutomations = storedAutomationsRaw.map(item => ({
        ...item,
        enabled: item.enabled ?? true,
        triggerMode: item.triggerMode ?? "manual",
        intervalMinutes: item.intervalMinutes ?? 5,
        pollUrl: item.pollUrl ?? "",
        actionType: item.actionType ?? "none",
        actionUrl: item.actionUrl ?? "",
        requireApproval: item.requireApproval ?? true,
        aiEnabled: item.aiEnabled ?? false,
        aiProvider: item.aiProvider ?? "gemini",
        aiTask: item.aiTask ?? "Summarize"
      }));
      const storedRuns = storedRunsRaw.filter(item => Boolean(item.workerId && item.hash && item.payload));
      const storedApprovals = storedApprovalsRaw.filter(item => Boolean(item.automation && item.runId && item.payload && item.evaluation));
      setAutomations(storedAutomations.sort((a, b) => b.createdAt - a.createdAt));
      setRuns(storedRuns.sort((a, b) => b.at - a.at));
      setApprovals(storedApprovals.filter(item => item.status === "review").sort((a, b) => b.at - a.at));
    } catch (error) {
      setMessage("Local workspace could not be opened: " + (error instanceof Error ? error.message : String(error)));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    const pendingDraftId = new URLSearchParams(window.location.search).get("draft");
    if (!pendingDraftId) return;
    let cancelled = false;
    const loadHomepageDraft = async () => {
      try {
        const drafts = await getRecords<BuilderDraft>("builderDrafts");
        const draft = drafts.find(item => item.id === pendingDraftId);
        if (!draft || cancelled) return;
        const plan = derivePromptPlan(draft.prompt);
        const sampleIndex = plan.triggerMode === "file" ? 1 : plan.triggerMode === "webhook" ? 0 : plan.triggerMode === "interval" ? 3 : 2;
        setIntent(draft.prompt);
        setTriggerMode(plan.triggerMode);
        setActionType(plan.actionType);
        setActionUrl("");
        setAiTask(plan.aiTask);
        setAiEnabled(true);
        setRequireApproval(true);
        setSelectedBlueprint(-1);
        const lowerPrompt = draft.prompt.toLowerCase();
        if (/bill of lading|packing list|container|freight/.test(lowerPrompt)) {
          setInputText(JSON.stringify({ id: "BL-2041", entity: "Meridian Freight", amount: 28500, currency: "USD", containerNumber: "MSKU1234565", sealNumber: "SEAL-8821", packageCount: 120, grossWeightKg: 18750, netWeightKg: 17400, hsCode: "847130", incoterm: "FOB", eta: "2027-01-02", portFreeDays: 5 }, null, 2));
        } else if (/supplier invoice|finance|invoice arrives/.test(lowerPrompt)) {
          setInputText(JSON.stringify({
            id: "INV-2091",
            entity: "Atlas Components",
            invoiceNumber: "AC-2091",
            amount: 2875,
            currency: "USD",
            lineItems: [
              { id: "SKU-A", quantity: 10, unitPrice: 125 },
              { id: "SKU-B", quantity: 5, unitPrice: 325 }
            ],
            subtotal: 2875,
            tax: 0,
            total: 2875,
            vendorEmail: "ap@atlascomponents.com"
          }, null, 2));
        } else if (/new lead|sales|lead webhook/.test(lowerPrompt)) {
          setInputText(JSON.stringify({
            id: "LEAD-662",
            entity: "Northstar Supply",
            budget: 75000,
            currency: "USD",
            companyDomain: "northstarsupply.com",
            email: "buyer@northstarsupply.com"
          }, null, 2));
        } else if (/refund request|refund/.test(lowerPrompt)) {
          setInputText(JSON.stringify({ id: "REF-778", amount: 32, currency: "USD", orderAgeDays: 7, priorRefundCount: 0, highRisk: false, customerId: "CUST-288" }, null, 2));
        } else {
          setInputText(defaultInput(sampleIndex));
        }
        draftId.current = "draft-" + newId();
        builderDraftId.current = draft.id;
        setBuilderMessages([
          { id: "prompt-" + draft.id, role: "user", content: draft.prompt },
          { id: "loaded-" + draft.id, role: "assistant", content: "I mapped your request into the three stages below. Refine any detail in this chat, then test it in the workspace." }
        ]);
        setMessage("Homepage request loaded. Add a destination URL before an external notification can be sent.");
        setTab("build");
        window.history.replaceState({}, "", "/app");
      } catch (error) {
        if (!cancelled) setMessage("Could not load the homepage request: " + (error instanceof Error ? error.message : String(error)));
      }
    };
    void loadHomepageDraft();
    return () => { cancelled = true; };
  }, []);

  const saveRun = async (run: RunRecord) => {
    await putRecord("ledger", run);
    setRuns(previous => [run, ...previous.filter(item => item.id !== run.id)].sort((a, b) => b.at - a.at));
    setLastResult(run);
    try {
      await recordWorkspaceTelemetry({
        id: run.id,
        at: run.at,
        status: run.status,
        failedRule: Boolean(run.evaluation?.checks.some(check => !check.passed)),
        amount: typeof run.payload.amount === "number" ? run.payload.amount : 0,
        currency: typeof run.payload.currency === "string" ? run.payload.currency : null
      });
    } catch {
      setMessage("Run receipt saved. The local telemetry counter could not be updated.");
    }
  };

  const dispatchAction = async (automation: Automation, payload: Record<string, unknown>, evaluation: Evaluation, aiOutput?: string) => {
    if (automation.actionType === "none" || !automation.actionUrl.trim()) return "Checks passed. No outbound action is connected.";
    const url = new URL(automation.actionUrl);
    if (url.protocol !== "https:") throw new Error("Outbound actions must use HTTPS.");
    if (automation.actionType === "slack" && !(url.hostname === "hooks.slack.com" && url.pathname.startsWith("/services/"))) throw new Error("Use a Slack incoming webhook URL from hooks.slack.com.");
    if (automation.actionType === "discord" && !((url.hostname === "discord.com" || url.hostname === "discordapp.com") && url.pathname.startsWith("/api/webhooks/"))) throw new Error("Use a Discord webhook URL from discord.com or discordapp.com.");
    const summary = evaluation.reasons.length ? evaluation.reasons.join("; ") : "All configured deterministic checks passed.";
    let body: Record<string, unknown>;
    if (automation.actionType === "slack") {
      body = { text: "Lenvik: " + automation.name + "\nRecord: " + getName(payload) + "\nResult: " + evaluation.status + "\n" + summary };
    } else if (automation.actionType === "discord") {
      body = { content: "Lenvik: " + automation.name, embeds: [{ title: "Automation result: " + evaluation.status, description: "Record " + getName(payload) + "\n" + summary, timestamp: new Date().toISOString() }] };
    } else {
      body = {
        automation: { id: automation.id, name: automation.name, intent: automation.intent },
        event: payload,
        verification: { status: evaluation.status, checks: evaluation.checks, reasons: evaluation.reasons },
        aiOutput: aiOutput || null,
        emittedAt: new Date().toISOString()
      };
    }
    const response = await relayRequest({
      targetUrl: url.toString(),
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body
    });
    return "HTTP " + response.status + " in " + response.latencyMs + " ms";
  };

  const runAutomation = async (automation: Automation, incoming: Record<string, unknown>, source: string) => {
    setBusy(true);
    try {
      const payload = { ...incoming };
      const decisions = await healSchema(payload, automation.schema || []);
      const healingNeedsReview = decisions.some(item => item.status === "approval" || item.status === "rejected");
      for (const decision of decisions) {
        if (decision.status === "auto-patched" && decision.selected) payload[decision.target] = payload[decision.selected.source];
      }
      const history = await getRecords<RunRecord>("ledger");
      const seen = history.filter(run => run.workerId === automation.id).map(run => String(run.payload.id ?? ""));
      const evaluation = evaluate(automation, payload, seen);
      const finalEvaluation: Evaluation = healingNeedsReview
        ? { ...evaluation, status: "review", reasons: [...evaluation.reasons, ...decisions.filter(item => item.status !== "auto-patched").map(item => item.diagnostic)] }
        : evaluation;
      let aiOutput = "";
      if (automation.aiEnabled) {
        const activeSettings = await loadProviderSettings(automation.aiProvider);
        const prompt = [
          "Task: " + automation.aiTask,
          "Automation: " + automation.intent,
          "Apply no actions and do not decide whether a transaction is safe.",
          "Return a concise operational result. Mark unknown details as unknown.",
          "Configured checks: " + automation.rules.map(rule => rule.label).join("; "),
          "Input JSON: " + JSON.stringify(payload)
        ].join("\n\n");
        try {
          aiOutput = await reasonWithProvider(activeSettings, prompt);
        } catch (error) {
          aiOutput = deterministicOfflineSummary(prompt, automation.intent, automation.rules.map(rule => rule.label)) + "\n\nModel note: " + (error instanceof Error ? error.message : String(error));
        }
      }
      const at = Date.now();
      const id = newId();
      const inputHash = await digest(payload);
      let status: RunRecord["status"] = "blocked";
      let actionStatus = "";
      let summary = "";
      if (finalEvaluation.status === "approved") {
        try {
          actionStatus = await dispatchAction(automation, payload, finalEvaluation, aiOutput);
          status = "success";
          summary = actionStatus;
        } catch (error) {
          status = "error";
          actionStatus = error instanceof Error ? error.message : String(error);
          summary = "Checks passed, but the outbound action failed: " + actionStatus;
        }
      } else {
        status = "waiting_approval";
        summary = finalEvaluation.reasons.join(" ") || "Verification did not pass. Quarantined for a human decision. No outbound action was sent.";
      }
      const hash = await digest({ id, automationId: automation.id, at, payload, evaluation: finalEvaluation, inputHash, status });
      const run: RunRecord = {
        id, at, worker: automation.name, workerId: automation.id, status, summary, hash, inputHash, payload,
        evaluation: finalEvaluation, aiOutput, actionStatus, source
      };
      await saveRun(run);
      if (status === "waiting_approval") {
        const approval: ApprovalRecord = {
          id: newId(), at, kind: "Automation review", title: automation.name + " / " + getName(payload),
          status: "review", detail: finalEvaluation.reasons.join(" ") || "Manual confirmation required.",
          payload, automation, runId: run.id, evaluation: finalEvaluation, aiOutput,
          mappingDecisions: decisions.filter(item => item.status !== "auto-patched")
        };
        await putRecord("approvals", approval);
        setApprovals(previous => [approval, ...previous]);
      }
      setMessage(status === "success" ? "Automation finished. " + summary : status === "waiting_approval" ? "Run saved to Needs Approval. No external action was sent." : summary);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  runAutomationRef.current = runAutomation;

  useEffect(() => {
    const timers: number[] = [];
    for (const automation of automations) {
      if (!automation.enabled || automation.triggerMode !== "interval" || !automation.pollUrl.trim()) continue;
      const timer = window.setInterval(async () => {
        try {
          const response = await relayRequest({ targetUrl: automation.pollUrl, method: "GET" });
          const raw = response.body;
          const data = typeof raw === "string" ? JSON.parse(raw) : raw;
          const entries = Array.isArray(data) ? data.slice(0, 25) : [data];
          for (const entry of entries) {
            await runAutomationRef.current(automation, asRecord(entry), "Active-session poll");
          }
        } catch (error) {
          setMessage("Scheduler for " + automation.name + ": " + (error instanceof Error ? error.message : String(error)));
        }
      }, automation.intervalMinutes * 60 * 1000);
      timers.push(timer);
    }
    return () => timers.forEach(timer => window.clearInterval(timer));
  }, [automations]);

  const draftAutomation = useMemo<Automation>(() => {
    const compiled = compileIntent(intent);
    return {
      ...compiled,
      id: draftId.current,
      enabled: true,
      triggerMode,
      intervalMinutes,
      pollUrl,
      actionType,
      actionUrl,
      requireApproval,
      aiEnabled,
      aiProvider,
      aiTask
    };
  }, [intent, triggerMode, intervalMinutes, pollUrl, actionType, actionUrl, requireApproval, aiEnabled, aiProvider, aiTask]);

  const promptPlan = derivePromptPlan(intent);

  const chooseBlueprint = (index: number) => {
    const item = blueprints[index];
    builderDraftId.current = null;
    setSelectedBlueprint(index);
    setIntent(item.intent);
    setTriggerMode(item.trigger);
    setAiTask(item.aiTask);
    setInputText(defaultInput(index));
    draftId.current = "draft-" + newId();
    setBuilderMessages([{ id: "preset-" + newId(), role: "assistant", content: "Preset loaded. Add a change below and I will refine this pipeline." }]);
  };

  const sendBuilderMessage = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const messageText = builderChatInput.trim();
    if (!messageText) return;
    const updatedIntent = mergePromptRefinement(intent, messageText);
    const plan = derivePromptPlan(updatedIntent);
    const destinationChanged = plan.actionType !== "none" && plan.actionType !== actionType;
    setIntent(updatedIntent);
    setSelectedBlueprint(-1);
    setTriggerMode(plan.triggerMode);
    setAiTask(plan.aiTask);
    if (plan.actionType !== "none") {
      setActionType(plan.actionType);
      if (destinationChanged) setActionUrl("");
    } else if (/\b(remove|disable|no|stop)\b.*\b(action|alert|notification|webhook)\b/i.test(messageText)) {
      setActionType("none");
      setActionUrl("");
    }
    const stageSummary = "Stage 1: " + plan.trigger + ". Stage 2: " + plan.verification + ". Stage 3: " + plan.action + ".";
    const safetyNote = destinationChanged
      ? " I cleared the previous destination URL. Add the new " + plan.actionType + " webhook URL before sending."
      : " The pipeline is updated. No action runs until you choose Run test.";
    setBuilderMessages(previous => [
      ...previous,
      { id: newId(), role: "user", content: messageText },
      { id: newId(), role: "assistant", content: stageSummary + safetyNote }
    ]);
    setBuilderChatInput("");
    if (builderDraftId.current) {
      const updatedDraft: BuilderDraft = { id: builderDraftId.current, prompt: updatedIntent, createdAt: Date.now() };
      void putRecord("builderDrafts", updatedDraft).catch(error => {
        setMessage("The chat update is active, but the saved draft could not be refreshed: " + (error instanceof Error ? error.message : String(error)));
      });
    }
  };

  const saveAutomation = async () => {
    try {
      const automation = { ...draftAutomation, id: newId(), createdAt: Date.now() };
      await putRecord("workers", automation);
      setAutomations(previous => [automation, ...previous]);
      draftId.current = "draft-" + newId();
      setMessage("Automation saved to this browser. It is not synced to another device.");
      setTab("automations");
    } catch (error) {
      setMessage("Could not save automation: " + (error instanceof Error ? error.message : String(error)));
    }
  };

  const runTextInput = async () => {
    let payload: Record<string, unknown>;
    try {
      const parsed = JSON.parse(inputText);
      payload = asRecord(parsed);
      if (!Object.keys(payload).length) throw new Error("Input must be a JSON object.");
    } catch {
      payload = { id: "MSG-" + newId().slice(0, 8), entity: "Incoming message", amount: 0, message: inputText, rawText: inputText };
    }
    await runAutomation(draftAutomation, payload, "Manual test");
  };

  const handleFiles = async (files: FileList | File[]) => {
    const selected = Array.from(files);
    if (!selected.length) return;
    setBusy(true);
    setMessage("Reading " + selected.length + " input file(s) locally...");
    try {
      const rows: Record<string, unknown>[] = [];
      for (const file of selected) {
        if (file.size > 30 * 1024 * 1024) throw new Error(file.name + " is larger than the 30 MB per-file limit.");
        rows.push(...await payloadsFromFile(file));
      }
      for (const row of rows) await runAutomation(draftAutomation, row, "File: " + String(row.source || "input file"));
      setMessage("Processed " + rows.length + " row or document record(s). See Runs & Connections for receipts.");
    } catch (error) {
      setMessage("File processing failed: " + (error instanceof Error ? error.message : String(error)));
    } finally {
      setBusy(false);
    }
  };

  const toggleAutomation = async (automation: Automation, enabled: boolean) => {
    const updated = { ...automation, enabled };
    await putRecord("workers", updated);
    setAutomations(previous => previous.map(item => item.id === automation.id ? updated : item));
  };

  const toggleSchedule = async (automation: Automation, active: boolean) => {
    const updated = { ...automation, triggerMode: active ? "interval" as const : "manual" as const, enabled: true };
    await putRecord("workers", updated);
    setAutomations(previous => previous.map(item => item.id === automation.id ? updated : item));
  };

  const editAutomation = (automation: Automation) => {
    setIntent(automation.intent);
    setTriggerMode(automation.triggerMode);
    setIntervalMinutes(automation.intervalMinutes);
    setPollUrl(automation.pollUrl);
    setActionType(automation.actionType);
    setActionUrl(automation.actionUrl);
    setRequireApproval(automation.requireApproval);
    setAiEnabled(automation.aiEnabled);
    setAiProvider(automation.aiProvider);
    setAiTask(automation.aiTask);
    draftId.current = automation.id;
    setTab("build");
    setMessage("Editing " + automation.name + ". Save as a new automation to preserve the existing version.");
  };

  const decideApproval = async (approval: ApprovalRecord, decision: "approved" | "rejected") => {
    setBusy(true);
    try {
      const updatedApproval = { ...approval, status: decision };
      await putRecord("approvals", updatedApproval);
      setApprovals(previous => previous.filter(item => item.id !== approval.id));
      const storedRuns = await getRecords<RunRecord>("ledger");
      const run = storedRuns.find(item => item.id === approval.runId);
      if (run) {
        let nextRun: RunRecord;
        if (decision === "approved") {
          try {
            const actionStatus = await dispatchAction(approval.automation, approval.payload, { ...approval.evaluation, status: "approved" }, approval.aiOutput);
            nextRun = { ...run, status: "success", summary: "Human approved. " + actionStatus, actionStatus };
          } catch (error) {
            nextRun = { ...run, status: "error", summary: "Approved, but outbound action failed: " + (error instanceof Error ? error.message : String(error)) };
          }
        } else {
          nextRun = { ...run, status: "blocked", summary: "Rejected by a human reviewer. No outbound action was sent." };
        }
        nextRun.hash = await digest({ previousHash: run.hash, decision, decidedAt: Date.now(), status: nextRun.status });
        await saveRun(nextRun);
      }
      setMessage(decision === "approved" ? "Approval recorded and outbound action attempted." : "Run rejected. No outbound action was sent.");
      await refresh();
    } catch (error) {
      setMessage("Approval update failed: " + (error instanceof Error ? error.message : String(error)));
    } finally {
      setBusy(false);
    }
  };

  const editApproval = async (approval: ApprovalRecord) => {
    setBusy(true);
    try {
      await putRecord("approvals", { ...approval, status: "rejected" });
      const storedRuns = await getRecords<RunRecord>("ledger");
      const run = storedRuns.find(item => item.id === approval.runId);
      if (run) {
        const nextRun: RunRecord = {
          ...run,
          status: "blocked",
          summary: "Moved to Edit & Retry. No external action was sent."
        };
        nextRun.hash = await digest({ previousHash: run.hash, decision: "edit-and-retry", decidedAt: Date.now(), status: nextRun.status });
        await saveRun(nextRun);
      }
      setApprovals(previous => previous.filter(item => item.id !== approval.id));
      const automation = approval.automation;
      setIntent(automation.intent);
      setTriggerMode(automation.triggerMode);
      setPollUrl(automation.pollUrl);
      setIntervalMinutes(automation.intervalMinutes);
      setActionType(automation.actionType);
      setActionUrl(automation.actionUrl);
      setRequireApproval(automation.requireApproval);
      setAiEnabled(automation.aiEnabled);
      setAiProvider(automation.aiProvider);
      setAiTask(automation.aiTask);
      setInputText(JSON.stringify(approval.payload, null, 2));
      draftId.current = automation.id;
      setTab("build");
      setMessage("The flagged run is closed without an outbound action. Edit the pipeline or payload, then run a new test.");
    } catch (error) {
      setMessage("Could not open this run for editing: " + (error instanceof Error ? error.message : String(error)));
    } finally {
      setBusy(false);
    }
  };

  const approveMapping = async (approval: ApprovalRecord, decision: HealingDecision) => {
    if (!decision.selected || !decision.selected.typeMatch) {
      setMessage("This candidate has a field-type mismatch. Edit the input or choose a type-compatible mapping.");
      return;
    }
    const currentSchema = approval.automation.schema || [];
    const targetSpec = currentSchema.find(spec => spec.field === decision.target);
    if (!targetSpec) {
      setMessage("This pipeline has no schema definition for " + decision.target + ". Edit the schema before mapping.");
      return;
    }
    const alias = decision.selected.source;
    const aliases = Array.from(new Set([...(targetSpec.aliases || []), alias]));
    const updatedAutomation: Automation = {
      ...approval.automation,
      schema: currentSchema.map(spec => spec.field === decision.target ? { ...spec, aliases } : spec)
    };
    try {
      await putRecord("workers", updatedAutomation);
      await editApproval({ ...approval, automation: updatedAutomation });
      setMessage("Approved " + alias + " -> " + decision.target + ". The alias is saved in this pipeline. Run the test again to verify it.");
    } catch (error) {
      setMessage("Mapping could not be saved: " + (error instanceof Error ? error.message : String(error)));
    }
  };

  const simulate = (automation: Automation) => {
    const rows = makeSimulation(automation);
    const summary = rows.reduce((count, row) => {
      count[row.result.status] += 1;
      return count;
    }, { approved: 0, review: 0, rejected: 0 });
    setSimResult(summary);
    setMessage("Pre-flight simulator ran 100 synthetic records. These are test records, not live customer events.");
  };

  const exportRuns = (format: "xlsx" | "csv") => {
    const rows = runs.map(run => ({
      Run: run.id,
      Time: new Date(run.at).toISOString(),
      Automation: run.worker,
      Status: run.status,
      Source: run.source,
      Summary: run.summary,
      Input_SHA256: run.inputHash,
      Receipt_SHA256: run.hash,
      Payload: JSON.stringify(run.payload)
    }));
    if (format === "csv") {
      const headings = Object.keys(rows[0] || { Run: "", Time: "", Automation: "", Status: "", Source: "", Summary: "", Input_SHA256: "", Receipt_SHA256: "", Payload: "" });
      const csv = [headings.map(csvCell).join(","), ...rows.map(row => headings.map(key => csvCell((row as Record<string, unknown>)[key])).join(","))].join("\n");
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a"); anchor.href = url; anchor.download = "lenvik-automation-runs.csv"; anchor.click(); URL.revokeObjectURL(url);
    } else {
      const book = XLSX.utils.book_new();
      const sheet = XLSX.utils.json_to_sheet(rows.length ? rows : [{ Note: "No automation runs are recorded yet." }]);
      XLSX.utils.book_append_sheet(book, sheet, "Run history");
      XLSX.writeFile(book, "lenvik-automation-runs.xlsx");
    }
  };

  const saveProvider = async () => {
    try {
      await saveProviderSettings({ provider: aiProvider, apiKey: providerKey, model: providerModel, baseUrl: providerBaseUrl.trim() || undefined });
      setProviderTest("Saved with AES-GCM encryption in this browser. The key is not sent to Lenvik storage.");
    } catch (error) { setProviderTest(error instanceof Error ? error.message : String(error)); }
  };

  const removeProvider = async () => {
    try {
      await deleteProviderSettings(aiProvider);
      setProviderKey("");
      setProviderTest("Encrypted provider key removed from this browser.");
    } catch (error) { setProviderTest(error instanceof Error ? error.message : String(error)); }
  };

  const checkProvider = async () => {
    setProviderTest("Checking provider endpoint...");
    try {
      const result = await testProvider({ provider: aiProvider, apiKey: providerKey, model: providerModel, baseUrl: providerBaseUrl.trim() || undefined });
      setProviderTest(result.detail + (result.models?.length ? " Models: " + result.models.slice(0, 5).join(", ") : ""));
    } catch (error) { setProviderTest("Connection check failed: " + (error instanceof Error ? error.message : String(error))); }
  };

  const importWorkflow = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const nodeNames = Array.isArray(data.nodes) ? data.nodes.map((node: Record<string, unknown>) => String(node.name || node.type || "Step")).slice(0, 12) : [];
      const title = String(data.name || data.title || file.name.replace(/\.json$/i, ""));
      const description = "Imported workflow draft from " + title + ". Review the imported step labels: " + (nodeNames.join(", ") || "No step labels were found.") + ". Rebuild the workflow using Lenvik's supported trigger, rules, and outbound action settings.";
      setIntent(description);
      setImportReport("Read workflow metadata from " + file.name + ". " + nodeNames.length + " step labels found. Executable code, credentials, and platform-specific actions were not imported or run.");
      setTab("build");
    } catch (error) { setImportReport("Could not import JSON: " + (error instanceof Error ? error.message : String(error))); }
    event.target.value = "";
  };

  const testWebhook = async (automation: Automation) => {
    setWebhookTestBusy(true);
    setWebhookTest("Checking authenticated intake endpoint...");
    try {
      const response = await fetch("/api/ingest/" + encodeURIComponent(automation.id), { method: "GET", cache: "no-store" });
      const result = await response.json();
      setWebhookTest("HTTP " + response.status + ". " + String(result.note || result.mode || "Endpoint responded.") + " This check does not execute a saved browser workflow.");
    } catch (error) {
      setWebhookTest("Endpoint check failed: " + (error instanceof Error ? error.message : String(error)));
    } finally { setWebhookTestBusy(false); }
  };

  useEffect(() => {
    let active = true;
    void loadProviderSettings(aiProvider).then(saved => {
      if (!active) return;
      setProviderKey(saved.apiKey || "");
      setProviderModel(saved.model);
      setProviderBaseUrl(saved.baseUrl || (aiProvider === "ollama" ? "http://localhost:11434" : ""));
    }).catch(error => { if (active) setProviderTest(error instanceof Error ? error.message : String(error)); });
    return () => { active = false; };
  }, [aiProvider]);

  const counts = useMemo(() => ({
    active: automations.filter(item => item.enabled).length,
    queued: approvals.length,
    success: runs.filter(item => item.status === "success").length,
    errors: runs.filter(item => item.status === "error").length
  }), [automations, approvals, runs]);

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    if (event.dataTransfer.files.length) void handleFiles(event.dataTransfer.files);
  };

  if (loading) return <main className="workspace-shell"><div className="workspace-loading"><Loader2 className="spin" size={20}/> Opening your local workspace...</div></main>;

  return (
    <main className="workspace-shell">
      <header className="workspace-topbar">
        <Link href="/" className="automation-brand">lenvik<span>.</span></Link>
        <div className="workspace-topbar-status"><span className="live-dot"/> Local workspace <span className="local-label">Runs saved on this device</span></div>
        <Link href="/documents" className="workspace-docs-link">Document audit <ArrowRight size={14}/></Link>
      </header>

      <section className="workspace-intro">
        <div><div className="automation-eyebrow">PLAIN ENGLISH IN. VERIFIED ACTIONS OUT.</div><h1>Build an automation, not a node diagram.</h1><p>Compose a trigger, a verification brain, and an outbound action. Run the workflow in this browser and keep an auditable receipt.</p></div>
        <div className="workspace-stats">
          <div><strong>{counts.active}</strong><span>Active</span></div>
          <div><strong>{counts.queued}</strong><span>Needs approval</span></div>
          <div><strong>{counts.success}</strong><span>Actions sent</span></div>
          <div><strong>{counts.errors}</strong><span>Action errors</span></div>
        </div>
      </section>

      <nav className="workspace-tabs" aria-label="Workspace tabs">
        <button className={tab === "build" ? "selected" : ""} onClick={() => setTab("build")}><Plus size={16}/> Build Automation</button>
        <button className={tab === "automations" ? "selected" : ""} onClick={() => setTab("automations")}><GitBranch size={16}/> My Automations <span>{automations.length}</span></button>
        <button className={tab === "approvals" ? "selected" : ""} onClick={() => setTab("approvals")}><ShieldCheck size={16}/> Needs Approval <span className="approval-counter">{approvals.length}</span></button>
        <button className={tab === "runs" ? "selected" : ""} onClick={() => setTab("runs")}><Activity size={16}/> Runs & Connections</button>
        <button className={tab === "freight" ? "selected" : ""} onClick={() => setTab("freight")}><FileCheck2 size={16}/> Freight Audit</button>
        <button className={tab === "connectors" ? "selected" : ""} onClick={() => setTab("connectors")}><Webhook size={16}/> Connectors</button>
      </nav>

      {message && <div className="workspace-message" role="status"><span>{message}</span><button onClick={() => setMessage("")} aria-label="Dismiss message"><X size={15}/></button></div>}

      {tab === "build" && (
        <section className="workspace-content">
          <div className="workspace-section-heading"><div><span>01 / COMPILE</span><h2>Describe what should happen.</h2><p>Choose a starting point or write the workflow in your own words. The compiler creates editable rules, not arbitrary executable code.</p></div><span className="local-pill"><LockKeyhole size={13}/> Local-first</span></div>
          <div className="blueprint-picks">
            {blueprints.map((item, index) => <button key={item.title} className={selectedBlueprint === index ? "picked" : ""} onClick={() => chooseBlueprint(index)}><b>0{index + 1}</b><span>{item.title}</span><ChevronRight size={15}/></button>)}
          </div>

          <label className="field-label" htmlFor="automation-intent">Plain-English instruction</label>
          <textarea id="automation-intent" className="automation-intent-input" value={intent} onChange={event => setIntent(event.target.value)} rows={3} placeholder="When a new lead arrives, check company fit, block duplicates, and notify sales..." />
          <div className="builder-chat-card">
            <div className="builder-chat-heading">
              <div><span>BUILDER CHAT</span><strong>What should change?</strong><p>Send a follow-up instruction to refine the same automation.</p></div>
              <span className="builder-chat-local">LOCAL</span>
            </div>
            <div className="builder-chat-messages" aria-live="polite">
              {builderMessages.map(item => (
                <div key={item.id} className={"builder-chat-message " + item.role}>
                  <span>{item.role === "user" ? "YOU" : "LENVIK"}</span>
                  <p>{item.content}</p>
                </div>
              ))}
            </div>
            <form className="builder-chat-form" onSubmit={sendBuilderMessage}>
              <input
                aria-label="Refine your automation"
                value={builderChatInput}
                onChange={event => setBuilderChatInput(event.target.value)}
                placeholder="Example: Also block duplicate invoice IDs"
              />
              <button type="submit" disabled={!builderChatInput.trim()}><ArrowRight size={15}/> Update pipeline</button>
            </form>
            <p className="builder-chat-note">Each message updates the instruction and verification rules in this browser. Sending a message never runs an external action.</p>
          </div>
          <div className="workspace-two-col">
            <div className="workspace-config-card">
              <div className="config-card-title"><Webhook size={17}/><div><strong>1. Live Trigger</strong><span>How this automation starts</span></div></div>
              <label className="field-label" htmlFor="trigger-mode">Trigger type</label>
              <select id="trigger-mode" value={triggerMode} onChange={event => setTriggerMode(event.target.value as TriggerMode)}>
                <option value="manual">Manual test / API payload</option>
                <option value="file">File or text drop</option>
                <option value="interval">Interval poll while workspace is open</option>
                <option value="webhook">Authenticated webhook intake</option>
              </select>
              {triggerMode === "interval" && <><label className="field-label" htmlFor="poll-url">HTTPS JSON endpoint to poll</label><input id="poll-url" value={pollUrl} onChange={event => setPollUrl(event.target.value)} placeholder="https://api.example.com/records" /><label className="field-label" htmlFor="interval">Poll frequency</label><select id="interval" value={intervalMinutes} onChange={event => setIntervalMinutes(Number(event.target.value) as 1 | 5 | 15)}><option value={1}>Every 1 minute</option><option value={5}>Every 5 minutes</option><option value={15}>Every 15 minutes</option></select><p className="field-note">Runs only while this workspace remains open. Browser sleep, throttling, and network rules can delay a poll.</p></>}
              {triggerMode === "webhook" && <div className="notice-card"><ShieldAlert size={17}/><p>The signed intake URL authenticates and validates incoming events and returns a receipt. It does not execute this browser-stored workflow yet. Background execution needs a shared server-side workflow store.</p></div>}
              {triggerMode === "file" && <div className="trigger-file-note"><Upload size={16}/> PDF, scanned PDF, image OCR, XLSX, XLS, CSV, JSON, TXT, EML, Markdown, or pasted text.</div>}
            </div>

            <div className="workspace-config-card">
              <div className="config-card-title"><Bot size={17}/><div><strong>2. AI & Verification Brain</strong><span>What it reads, decides, and protects</span></div></div>
              <div className="check-row"><label><input type="checkbox" checked={aiEnabled} onChange={event => setAiEnabled(event.target.checked)}/> Add an optional AI step</label><span>BYOK</span></div>
              {aiEnabled && <><label className="field-label" htmlFor="ai-task">AI task</label><select id="ai-task" value={aiTask} onChange={event => setAiTask(event.target.value as AiTask)}><option>Summarize</option><option>Classify</option><option>Draft Reply</option><option>Extract Custom JSON</option></select><label className="field-label" htmlFor="ai-provider">Model provider</label><select id="ai-provider" value={aiProvider} onChange={event => setAiProvider(event.target.value as ModelProvider)}>{providers.map(provider => <option key={provider} value={provider}>{provider[0].toUpperCase() + provider.slice(1)}</option>)}</select><p className="field-note">Add a provider key in Runs & Connections. Without a key, the workflow uses a deterministic offline summary. AI output never overrides rules.</p></>}
              <div className="guardrail-list"><span><CheckCircle2 size={14}/> Required fields and type checks</span><span><CheckCircle2 size={14}/> Duplicate identifiers and SHA-256 receipts</span><span><CheckCircle2 size={14}/> Math, thresholds, and confidence-gated field mapping</span></div>
              <div className="check-row single"><ShieldCheck size={14}/> Failed and uncertain checks are always held for human approval.</div>
            </div>

            <div className="workspace-config-card workspace-action-card">
              <div className="config-card-title"><ArrowRight size={17}/><div><strong>3. Real Outbound Action</strong><span>What happens after verification</span></div></div>
              <label className="field-label" htmlFor="action-type">Action type</label>
              <select id="action-type" value={actionType} onChange={event => setActionType(event.target.value as ActionType)}><option value="none">No external action yet</option><option value="slack">Send Slack incoming webhook</option><option value="discord">Send Discord webhook</option><option value="webhook">POST JSON to custom HTTPS endpoint / Sheets Apps Script</option></select>
              {actionType !== "none" && <><label className="field-label" htmlFor="action-url">Destination webhook URL</label><input id="action-url" type="url" value={actionUrl} onChange={event => setActionUrl(event.target.value)} placeholder="https://..." /><p className="field-note">Requests use the Lenvik HTTPS relay. It blocks private-network and local destinations. No action is sent for blocked or pending runs.</p></>}
              {actionType === "none" && <p className="field-note">The workflow still performs live local verification and saves a receipt. Connect an action to send a notification or data payload.</p>}
              <button type="button" className="text-button" onClick={() => setTab("connectors")}>Open connector templates <ArrowRight size={13}/></button>
            </div>
          </div>

          <div className="workspace-run-card">
            <div className="run-card-heading"><div><span>LIVE TEST RUNNER</span><h3>Try the pipeline with real input.</h3><p>Paste a JSON object, plain message, or upload one or more files below.</p></div><div className="run-card-badge"><Activity size={15}/> Browser execution</div></div>
            <label className="field-label" htmlFor="payload-input">Test input</label>
            <textarea id="payload-input" className="payload-input" rows={7} value={inputText} onChange={event => setInputText(event.target.value)} spellCheck={false}/>
            <div className="runner-actions"><button className="automation-secondary" onClick={runTextInput} disabled={busy || !intent.trim()}>{busy ? <Loader2 className="spin" size={15}/> : <Play size={15}/>} Run test</button><button className="automation-secondary" onClick={saveAutomation} disabled={!intent.trim()}><Plus size={15}/> Save automation</button><span>Rules are evaluated before any connected action.</span></div>
            <div className={"file-dropzone" + (dragging ? " dragging" : "")} onDragOver={event => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={onDrop}>
              <input id="workflow-files" type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.xls,.csv,.json,.txt,.eml,.md" onChange={event => { if (event.target.files) void handleFiles(event.target.files); event.target.value = ""; }}/>
              <label htmlFor="workflow-files"><Upload size={19}/><strong>Drop files here or browse</strong><span>Files are processed in this browser, up to 30 MB each.</span></label>
            </div>
            <div className="pipeline-inline">
              <div><span>01</span><strong>Trigger</strong><small>{promptPlan.trigger}</small></div>
              <ArrowRight size={16}/>
              <div><span>02</span><strong>AI & rules</strong><small>{aiEnabled ? aiTask + " + " + draftAutomation.rules.map(rule => rule.label).join("; ") : draftAutomation.rules.map(rule => rule.label).join("; ")}</small></div>
              <ArrowRight size={16}/>
              <div><span>03</span><strong>Action</strong><small>{actionType === "none" ? "No destination connected" : actionType + ": " + promptPlan.action}</small></div>
            </div>
          </div>

          {lastResult && <div className="workspace-result-card"><div className="result-card-top"><strong>Most recent run</strong><span className={"run-status " + lastResult.status}>{lastResult.status.replace("_", " ")}</span></div><p>{lastResult.summary}</p><div className="result-checks">{(lastResult.evaluation?.checks || []).map((check, index) => <span key={index} className={check.passed ? "passed" : "failed"}>{check.passed ? <Check size={13}/> : <X size={13}/>} {check.label}</span>)}</div><small>SHA-256 receipt: {lastResult.hash}</small></div>}
        </section>
      )}

      {tab === "automations" && (
        <section className="workspace-content">
          <div className="workspace-section-heading"><div><span>02 / MANAGE</span><h2>My Automations</h2><p>These workflows and their connection settings are saved in this browser's IndexedDB.</p></div><button className="automation-primary compact" onClick={() => setTab("build")}><Plus size={15}/> New automation</button></div>
          {automations.length === 0 ? <div className="empty-state"><GitBranch size={28}/><strong>No automations saved yet.</strong><p>Build and save your first three-stage pipeline.</p><button className="automation-primary compact" onClick={() => setTab("build")}>Build an automation <ArrowRight size={15}/></button></div> : <div className="automation-list">{automations.map(automation => (
            <article className="automation-item" key={automation.id}>
              <div className="automation-item-top"><div><span className="automation-item-dept">{automation.department}</span><h3>{automation.name}</h3><p>{automation.intent}</p></div><label className="switch"><input type="checkbox" checked={automation.enabled} onChange={event => void toggleAutomation(automation, event.target.checked)}/><span/></label></div>
              <div className="automation-item-meta"><span><Webhook size={14}/> {automation.triggerMode}</span><span><Bot size={14}/> {automation.aiEnabled ? automation.aiProvider + " step" : "Rules only"}</span><span><ArrowRight size={14}/> {automation.actionType === "none" ? "No outbound action" : automation.actionType}</span></div>
              <div className="automation-webhook-line"><code>{webhookUrl(automation.id)}</code><button onClick={() => { void navigator.clipboard.writeText(webhookUrl(automation.id)); setMessage("Webhook intake URL copied."); }} title="Copy intake URL"><Copy size={14}/></button><button onClick={() => void testWebhook(automation)} disabled={webhookTestBusy} title="Test endpoint"><RefreshCw size={14}/></button></div>
              <p className="field-note">Inbound URL currently verifies signed events and returns an intake receipt. It does not invoke this local workflow.</p>
              {automation.triggerMode === "interval" && <div className="automation-schedule"><span><Clock3 size={14}/> Every {automation.intervalMinutes} minute(s), only while this workspace is open</span><label className="switch"><input type="checkbox" checked={automation.enabled} onChange={event => void toggleSchedule(automation, event.target.checked)}/><span/></label></div>}
              <div className="automation-item-actions"><button onClick={() => editAutomation(automation)}>Edit pipeline <ArrowRight size={14}/></button><button onClick={() => simulate(automation)}>Run 100-record pre-flight <Activity size={14}/></button></div>
              {simResult && <div className="sim-result"><strong>Latest synthetic pre-flight</strong><span>{simResult.approved} approved</span><span>{simResult.review} review</span><span>{simResult.rejected} blocked</span></div>}
            </article>
          ))}</div>}
          {webhookTest && <div className="workspace-message"><span>{webhookTest}</span><button onClick={() => setWebhookTest("")}><X size={14}/></button></div>}
          {simResult && <div className="sim-disclaimer">The pre-flight run uses generated test records. It does not contact customers, poll a live source, or send outbound actions.</div>}
        </section>
      )}

      {tab === "approvals" && (
        <section className="workspace-content">
          <div className="workspace-section-heading"><div><span>03 / HUMAN CONTROL</span><h2>Needs Approval <span className="heading-count">{approvals.length}</span></h2><p>Flagged runs stay paused here. An outbound action is attempted only after you approve.</p></div></div>
          {approvals.length === 0 ? <div className="empty-state"><ShieldCheck size={28}/><strong>Nothing is waiting for approval.</strong><p>Flagged or uncertain runs will appear here when approval is enabled.</p></div> : <div className="approval-list">{approvals.map(approval => <article className="approval-item" key={approval.id}><div className="approval-top"><div><span>{approval.kind}</span><h3>{approval.title}</h3><p>{approval.detail}</p></div><span className="run-status waiting_approval">paused</span></div><pre>{readable(approval.payload)}</pre>
            {approval.mappingDecisions?.map((decision, index) => (
              <div className="mapping-card" key={decision.target + index}>
                <div className="mapping-head">
                  <strong>{decision.selected ? Math.round(decision.selected.score * 100) + "% field match detected" : "No safe field match detected"}</strong>
                  <span>{decision.selected?.typeMatch ? "Type compatible" : "Type mismatch"}</span>
                </div>
                <p>{decision.selected ? "Incoming field " + decision.selected.source + " maps to " + decision.target + " using " + decision.selected.method + "." : decision.diagnostic}</p>
                {decision.selected && <button type="button" className="automation-secondary" disabled={!decision.selected.typeMatch || busy} onClick={() => void approveMapping(approval, decision)}>Approve Mapping Once</button>}
              </div>
            ))}
            <div className="approval-buttons"><button onClick={() => void decideApproval(approval, "rejected")} disabled={busy} className="reject-button"><X size={15}/> Reject</button><button onClick={() => void editApproval(approval)} disabled={busy} className="automation-secondary"><FileText size={15}/> Edit &amp; Retry</button><button onClick={() => void decideApproval(approval, "approved")} disabled={busy} className="automation-primary compact"><Check size={15}/> Approve and send action</button></div></article>)}</div>}
        </section>
      )}

      {tab === "runs" && (
        <section className="workspace-content">
          <div className="workspace-section-heading"><div><span>04 / OBSERVE</span><h2>Runs & Connections</h2><p>Review receipts, configure optional model access, import workflow metadata, and test intake endpoints.</p></div><div className="export-buttons"><button onClick={() => exportRuns("xlsx")}><Download size={14}/> Excel</button><button onClick={() => exportRuns("csv")}><Download size={14}/> CSV</button></div></div>

          <div className="workspace-two-col connection-grid">
            <div className="workspace-config-card">
              <div className="config-card-title"><Bot size={17}/><div><strong>AI model keys</strong><span>Bring your own provider key</span></div></div>
              <label className="field-label" htmlFor="provider-select">Provider</label><select id="provider-select" value={aiProvider} onChange={event => setAiProvider(event.target.value as ModelProvider)}>{providers.map(provider => <option key={provider} value={provider}>{provider[0].toUpperCase() + provider.slice(1)}</option>)}</select>
              <label className="field-label" htmlFor="provider-model">Model name</label><input id="provider-model" value={providerModel} onChange={event => setProviderModel(event.target.value)} placeholder="Provider model identifier"/>
              {aiProvider === "ollama" && <><label className="field-label" htmlFor="provider-base-url">Ollama server URL</label><input id="provider-base-url" type="url" value={providerBaseUrl} onChange={event => setProviderBaseUrl(event.target.value)} placeholder="http://localhost:11434"/><p className="field-note">Use the address of your Ollama server. The server must allow requests from this site. Browser security and local network settings may block remote connections.</p></>}
              <label className="field-label" htmlFor="provider-key">API key {aiProvider === "ollama" ? "(not required)" : ""}</label><input id="provider-key" type="password" autoComplete="off" value={providerKey} onChange={event => setProviderKey(event.target.value)} placeholder={aiProvider === "ollama" ? "http://localhost:11434" : "Paste provider key into this browser only"}/>
              <div className="connection-actions"><button className="automation-secondary" onClick={saveProvider}><LockKeyhole size={14}/> Save locally</button><button className="automation-secondary" onClick={checkProvider}><Activity size={14}/> Test connection</button><button className="text-button" onClick={() => void removeProvider()}>Remove key</button></div>
              {providerTest && <p className="connection-result">{providerTest}</p>}
              <p className="field-note">Keys are encrypted with AES-GCM in this browser profile. Provider requests use the HTTPS relay, except local Ollama. Provider usage can incur charges.</p>
            </div>

            <div className="workspace-config-card">
              <div className="config-card-title"><Webhook size={17}/><div><strong>Webhook tester</strong><span>Check a saved intake endpoint</span></div></div>
              <label className="field-label" htmlFor="webhook-automation">Automation</label>
              <select id="webhook-automation" value={webhookAutomationId || automations[0]?.id || ""} onChange={event => { setWebhookAutomationId(event.target.value); setWebhookTest(""); }}>{automations.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
              <button className="automation-secondary" disabled={!automations.length || webhookTestBusy} onClick={() => { const selectedAutomation = automations.find(item => item.id === (webhookAutomationId || automations[0]?.id)); if (selectedAutomation) void testWebhook(selectedAutomation); }}>{webhookTestBusy ? <Loader2 className="spin" size={14}/> : <RefreshCw size={14}/>} Test GET endpoint</button>
              {webhookTest && <p className="connection-result">{webhookTest}</p>}
              <div className="notice-card"><LockKeyhole size={16}/><p>The API route requires a server-side <code>LENVIK_WEBHOOK_SECRET</code> and signed POST headers. The route validates and receipts an event; it is not yet a background worker for browser-saved automations.</p></div>
            </div>
          </div>

          <div className="workspace-config-card importer-card">
            <div className="config-card-title"><FileText size={17}/><div><strong>Legacy n8n / Zapier JSON importer</strong><span>Bring over a workflow outline</span></div></div>
            <label className="import-file-label" htmlFor="workflow-import"><Upload size={15}/> Select workflow JSON</label><input id="workflow-import" className="visually-hidden" type="file" accept=".json,application/json" onChange={event => void importWorkflow(event)}/>
            {importReport && <p className="connection-result">{importReport}</p>}
            <p className="field-note">Imports workflow names and step labels only. Credentials, proprietary app actions, and executable code are not imported or executed. Rebuild each step using Lenvik's supported settings.</p>
          </div>

          <div className="run-history-head"><h3>Execution history</h3><span>{runs.length} local record(s)</span></div>
          {runs.length === 0 ? <div className="empty-state compact-empty"><History size={24}/><strong>No runs recorded yet.</strong><p>Run a test to create the first local execution receipt.</p></div> : <div className="run-history-list">{runs.slice(0, 100).map(run => <article className="run-history-item" key={run.id}><div><span className="run-date">{new Date(run.at).toLocaleString()}</span><h4>{run.worker}</h4><p>{run.summary}</p><small>Source: {run.source} | Input SHA-256: {run.inputHash}</small><small>Receipt SHA-256: {run.hash}</small></div><span className={"run-status " + run.status}>{run.status.replace("_", " ")}</span></article>)}</div>}
        </section>
      )}

      {tab === "freight" && <FreightVerification/>}
      {tab === "connectors" && <ConnectorHub/>}

      <footer className="workspace-footer"><span>Runs are local to this browser profile.</span><Link href="/documents">Open the separate document audit workspace <ArrowRight size={14}/></Link></footer>
    </main>
  );
}
