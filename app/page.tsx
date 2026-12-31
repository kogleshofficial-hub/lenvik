"use client";

import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import Link from "next/link";
import { ArrowRight, Check, Database, ShieldCheck, Workflow } from "lucide-react";
import DocumentCard from "@/components/document-card";
import { compileIntent } from "@/lib/engine/compiler";
import { evaluate } from "@/lib/engine/runtime";
import { digest } from "@/lib/engine/ledger";
import { visualChecks } from "@/lib/engine/batch";

const presets = [
  {
    label: "Check Invoices",
    intent: "When an invoice arrives, reconcile line items against the subtotal and tax, block duplicate invoice numbers, require a vendor tax ID, and review amounts above $5000.",
    payload: { id: "INV-2048", invoiceId: "INV-2048", entity: "Northstar Supply", vendor: "Northstar Supply", subtotal: 1200, tax: 40, total: 1240, amount: 1240, lineItems: [500, 700], currency: "USD", taxId: "MY123456" }
  },
  {
    label: "Verify Freight Weights",
    intent: "When a bill of lading arrives, verify that declared cargo weight matches the packing list actual weight, reconcile the shipment value, and pause mismatches for review.",
    payload: { id: "BL-2041", bolNumber: "BL-2041", entity: "Meridian Freight", vendor: "Meridian Freight", containerId: "MSCU-482901", declaredWeightKg: 1280, actualWeightKg: 1280, amount: 8200, total: 8200, lineItems: [8200], currency: "USD" }
  },
  {
    label: "Filter Refund Fraud",
    intent: "When a refund request exceeds $250, check customer trust and block duplicate refund request numbers before approval.",
    payload: { id: "REF-778", refundId: "REF-778", entity: "Aster Labs", vendor: "Aster Labs", customerId: "CUS-208", amount: 180, total: 180, lineItems: [180], currency: "USD" }
  }
];

const challengeIntent = "When an invoice arrives, reconcile line items against the subtotal and tax, block duplicate invoice IDs, require vendor details, and pause mismatches for review.";
const challengeInvoiceSeed = {
  id: "INV-TRAP-180",
  invoiceId: "INV-TRAP-180",
  entity: "Northstar Supply",
  vendor: "Northstar Supply",
  subtotal: 1200,
  tax: 40,
  total: 1420,
  amount: 1420,
  lineItems: [500, 700],
  currency: "USD",
  taxId: "MY123456"
};

function startScan(
  setStatus: (value: "checking" | "approved" | "review" | "rejected") => void,
  setStep: (value: number) => void,
  finalStatus: "approved" | "review" | "rejected",
  timerRef: MutableRefObject<number | null>
) {
  if (timerRef.current !== null) window.clearInterval(timerRef.current);
  setStatus("checking");
  setStep(0);
  let step = 0;
  timerRef.current = window.setInterval(() => {
    step += 1;
    setStep(step);
    if (step >= 4) {
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
      timerRef.current = null;
      setStatus(finalStatus);
    }
  }, 100);
}

export default function Home() {
  const [presetIndex, setPresetIndex] = useState(0);
  const [intent, setIntent] = useState(presets[0].intent);
  const [payload, setPayload] = useState<Record<string, unknown>>(presets[0].payload);
  const [compiled, setCompiled] = useState<ReturnType<typeof compileIntent> | null>(null);
  const [result, setResult] = useState<{ status: string; detail: string; latency: number; hash: string; checks: number } | null>(null);
  const [sandboxStatus, setSandboxStatus] = useState<"ready"|"checking"|"approved"|"review"|"rejected">("ready");
  const [sandboxChecks, setSandboxChecks] = useState<Array<{ label: string; passed: boolean; detail: string }>>([]);
  const [sandboxBlocked, setSandboxBlocked] = useState<string | null>(null);
  const [sandboxStep, setSandboxStep] = useState(-1);
  const sandboxTimer = useRef<number | null>(null);

  const [challengeChoice, setChallengeChoice] = useState<"approve"|"check"|null>(null);
  const [challengeResult, setChallengeResult] = useState<{ latency: number; protectedAmount: number; hash: string } | null>(null);
  const [challengeStatus, setChallengeStatus] = useState<"ready"|"checking"|"approved"|"review"|"rejected">("ready");
  const [challengeChecks, setChallengeChecks] = useState<Array<{ label: string; passed: boolean; detail: string }>>([]);
  const [challengeBlocked, setChallengeBlocked] = useState<string | null>(null);
  const [challengeStep, setChallengeStep] = useState(-1);
  const challengeTimer = useRef<number | null>(null);

  const [volume, setVolume] = useState(120);
  const [minutesPerRecord, setMinutesPerRecord] = useState(5);
  const worker = useMemo(() => compiled ?? compileIntent(intent), [compiled, intent]);
  const challengeInvoiceInit = useMemo(() => ({ ...challengeInvoiceSeed }), []);
  const [challengeInvoice, setChallengeInvoice] = useState<Record<string, unknown>>(challengeInvoiceInit);
  const challengeWorker = useMemo(() => compileIntent(challengeIntent), []);

  useEffect(() => () => {
    if (sandboxTimer.current !== null) window.clearInterval(sandboxTimer.current);
    if (challengeTimer.current !== null) window.clearInterval(challengeTimer.current);
  }, []);

  const loadPreset = (index: number) => {
    const selected = presets[index];
    setPresetIndex(index);
    setIntent(selected.intent);
    setPayload(selected.payload);
    setCompiled(null);
    setResult(null);
    setSandboxStatus("ready");
    setSandboxChecks([]);
    setSandboxBlocked(null);
  };

  const runMainCheck = async () => {
    try {
      const next = compileIntent(intent);
      setCompiled(next);
      const start = performance.now();
      const evaluation = evaluate(next, payload);
      const latency = Number((performance.now() - start).toFixed(2));
      const hash = await digest({ workerId: next.id, payload, evaluation });
      const visual = visualChecks(payload, evaluation.checks);
      setSandboxChecks(visual.checks);
      setSandboxBlocked(visual.blockedMessage);
      setResult({ status: evaluation.status, detail: evaluation.reasons.join("; ") || "Every configured check passed.", latency, hash, checks: evaluation.checks.length });
      startScan(setSandboxStatus, setSandboxStep, evaluation.status, sandboxTimer);
    } catch (error) {
      setSandboxStatus("rejected");
      setResult({ status: "rejected", detail: error instanceof Error ? error.message : "Compilation or testing failed.", latency: 0, hash: "Unavailable", checks: 0 });
    }
  };

  const checkChallenge = async () => {
    const start = performance.now();
    const evaluation = evaluate(challengeWorker, challengeInvoice);
    const latency = Number((performance.now() - start).toFixed(2));
    const visual = visualChecks(challengeInvoice, evaluation.checks);
    const hash = await digest({ workerId: challengeWorker.id, payload: challengeInvoice, evaluation });
    setChallengeChecks(visual.checks);
    setChallengeBlocked(visual.blockedMessage);
    setChallengeResult({ latency, protectedAmount: Math.max(0, Number(challengeInvoice.total ?? 0) - Number(challengeInvoice.subtotal ?? 0) - Number(challengeInvoice.tax ?? 0)), hash });
    setChallengeChoice("check");
    startScan(setChallengeStatus, setChallengeStep, evaluation.status, challengeTimer);
  };

  const approveChallenge = () => {
    setChallengeChoice("approve");
    setChallengeResult(null);
    setChallengeStatus("ready");
    setChallengeChecks([]);
    setChallengeBlocked(null);
  };

  const openWorkspace = () => {
    sessionStorage.setItem("lenvik:handoff", JSON.stringify({ intent: worker.intent, payload, worker }));
    window.location.href = "/app";
  };

  const claimChallenge = () => {
    sessionStorage.setItem("lenvik:handoff", JSON.stringify({
      intent: challengeWorker.intent,
      payload: challengeInvoice,
      worker: challengeWorker,
      challenge: { sampleOnly: true, flaggedAmount: Math.max(0, Number(challengeInvoice.total ?? 0) - Number(challengeInvoice.subtotal ?? 0) - Number(challengeInvoice.tax ?? 0)), result: "math-mismatch" }
    }));
    window.location.href = "/app";
  };

  const hoursSaved = volume * minutesPerRecord * 52 / 60;
  const errorsPrevented = Math.round(volume * 52 * 0.02);

  return <main className="landing">
    <header className="landing-top"><Link href="/" className="brand">lenvik<span>.</span></Link><Link className="btn primary" href="/app">Open workspace <ArrowRight size={14}/></Link></header>
    <section className="landing-hero">
      <div className="eyebrow">BUSINESS WORKFLOWS WITH BUILT-IN VERIFICATION</div>
      <h1>Type a business rule. Lenvik builds the worker and catches every mistake.</h1>
      <p className="lead">Replace brittle workflow boxes with digital workers that check every record. Reconcile invoice totals, catch duplicates, and send exceptions to a human before payment or fulfilment.</p>
      <div className="button-row"><Link className="btn primary" href="/app">Build a worker <ArrowRight size={14}/></Link><a className="btn" href="#challenge">Try the 30-second invoice challenge</a></div>
      <div className="landing-demo">
        <div>
          <div className="eyebrow">LIVE RECORD CHECK</div><h2>Try a sample document</h2>
          <div className="button-row">{presets.map((item, index) => <button key={item.label} className={presetIndex === index ? "btn primary" : "btn"} onClick={() => loadPreset(index)}>{item.label}</button>)}</div>
          <textarea className="field" rows={3} value={intent} onChange={event => { setIntent(event.target.value); setCompiled(null); setResult(null); setSandboxStatus("ready"); }}/>
          <DocumentCard payload={payload} onChange={next => { setPayload(next); setResult(null); setSandboxStatus("ready"); setSandboxChecks([]); setSandboxBlocked(null); }} status={sandboxStatus} checks={sandboxChecks} scanning={sandboxStatus === "checking"} scanStep={sandboxStep} blockedMessage={sandboxBlocked}/>
          <div className="button-row"><button className="btn primary" onClick={runMainCheck}>Run Check</button><button className="btn" onClick={openWorkspace}>Open This Worker in App <ArrowRight size={14}/></button></div>
          {result && <div className="subpanel">
            <div className="mapping-head"><h3>Check result</h3><span className={result.status === "approved" ? "status good" : result.status === "review" ? "status warn" : "status bad"}>{result.status === "approved" ? "PASSED" : result.status === "review" ? "NEEDS REVIEW" : "BLOCKED"}</span></div>
            <p>{result.detail}</p><div className="result-grid"><div><small>Browser check time</small><b>{result.latency} ms</b></div><div><small>Checks run</small><b>{result.checks}</b></div></div>
            <small>Verified Proof Receipt</small><code>{result.hash}</code>
          </div>}
        </div>
        <div className="subpanel">
          <div className="eyebrow">WHAT GETS CHECKED</div>
          {[["Trigger","Incoming business record"],["Automatic Safety Checks",worker.rules.length+" configured checks"],["Trusted Vendors & Customers","Local risk flags"],["Decision","Approve or pause for review"],["Recovery","Unknown or mismatched data is inspectable"]].map(([name, detail]) => <div className="rule-row" key={name}><Check size={14}/><span>{name}</span><small>{detail}</small></div>)}
          <div className="rule-list">{worker.rules.map(rule => <div className="rule-row" key={rule.id}><ShieldCheck size={14}/><span>{rule.label}</span><span className="rule-inspector-label">Included</span></div>)}</div>
        </div>
      </div>
    </section>

    <section className="landing-section challenge-section" id="challenge">
      <div className="eyebrow">TEST YOUR EYE VS. LENVIK</div><h2>Would you pay this invoice?</h2>
      <p className="lead">A sample supplier invoice has one hidden billing error. Choose what you would do, then see the check result. This is a simulated example. No payment is processed.</p>
      <DocumentCard payload={challengeInvoice} onChange={next => { setChallengeInvoice(next); setChallengeResult(null); setChallengeStatus("ready"); setChallengeChoice(null); setChallengeChecks([]); setChallengeBlocked(null); }} status={challengeStatus} checks={challengeChecks} scanning={challengeStatus === "checking"} scanStep={challengeStep} blockedMessage={challengeBlocked}/>
      <div className="button-row">
        <button className="btn" onClick={approveChallenge}>Approve Payment</button>
        <button className="btn primary" onClick={checkChallenge}>Let Lenvik Check First</button>
      </div>
      {challengeChoice === "approve" && <div className="warning-line">Sample decision recorded. The invoice is {Math.max(0, Number(challengeInvoice.total ?? 0) - Number(challengeInvoice.subtotal ?? 0) - Number(challengeInvoice.tax ?? 0)).toLocaleString("en-US", {style: "currency", currency: "USD"})} above its items and tax. No real payment was made.</div>}
      {challengeResult && challengeStatus !== "checking" && <div className="subpanel">
        <div className="mapping-head"><h3>Sample invoice checked</h3><span className="status bad">MISMATCH FOUND</span></div>
        <p>Lenvik flagged a {challengeResult.protectedAmount.toLocaleString('en-US', {style: 'currency', currency: 'USD'})} difference in this sample invoice. The amount shown is a simulated exposure, not a real saving.</p>
        <div className="result-grid"><div><small>Measured browser check</small><b>{challengeResult.latency} ms</b></div><div><small>Amount flagged</small><b>{challengeResult.protectedAmount.toLocaleString("en-US", {style: "currency", currency: "USD"})}</b></div></div>
        <button className="btn primary" onClick={claimChallenge}>Claim Your Free Workspace + Keep This Worker <ArrowRight size={14}/></button>
      </div>}
    </section>

    <section className="landing-section">
      <div className="eyebrow">WORKFLOW COMPARISON</div><h2>Why Lenvik fits verification-heavy work.</h2>
      <div className="table-wrap"><table className="comparison-table"><thead><tr><th>What matters</th><th>Traditional Node Builders (n8n / Zapier / Make)</th><th>Lenvik</th></tr></thead><tbody>
        <tr><td>Setup time</td><td>Connect triggers, actions, filters, and branches, then test the workflow.</td><td>Start with one written rule and review the checks it compiles.</td></tr>
        <tr><td>When APIs rename fields</td><td>Find affected steps and update mappings or expressions.</td><td>Use field aliases and confidence-gated mapping review where supported.</td></tr>
        <tr><td>Catching math and duplicate errors</td><td>Build and maintain validation logic in the flow.</td><td>Run configured total, duplicate, and input checks before approval.</td></tr>
        <tr><td>Cost to start</td><td>Free tiers vary by platform, task limits, and integrations.</td><td>Free to test the browser-local worker engine.</td></tr>
      </tbody></table></div>
    </section>

    <section className="landing-section">
      <div className="eyebrow">TIME AND ERROR ESTIMATOR</div><h2>How many documents or orders do you check per week?</h2>
      <div className="panel"><label>Documents or orders per week: <b>{volume.toLocaleString("en-MY")}</b><input className="field" type="range" min="10" max="2000" step="10" value={volume} onChange={event => setVolume(Number(event.target.value))}/></label>
        <label>Minutes spent checking each record: <b>{minutesPerRecord}</b><input className="field" type="range" min="1" max="30" value={minutesPerRecord} onChange={event => setMinutesPerRecord(Number(event.target.value))}/></label>
        <div className="stat-grid"><div><b>{hoursSaved.toLocaleString("en-MY",{maximumFractionDigits:1})} h</b><span>Hours Saved Per Year (estimate)</span></div><div><b>{errorsPrevented.toLocaleString("en-MY")}</b><span>Errors Prevented (estimate)</span></div></div>
        <p className="muted">Illustrative estimate, not a measured result. Hours assume the full checking time is saved. Error estimate assumes 2% of records would otherwise contain an issue and that each is caught.</p>
      </div>
    </section>

    <footer className="landing-footer"><details><summary>How Local-First Security Works</summary><p>Core worker execution and IndexedDB storage run in this browser. Local records do not automatically synchronize across devices. Optional model provider calls are made from the browser, and provider keys stay in browser storage. The separate webhook gateway validates signed inbound requests but does not read the browser's IndexedDB. Proof hashes help detect content changes; they do not establish identity or trusted time. The intent compiler supports a defined set of rule patterns rather than unrestricted natural language.</p></details><p>© 2026 Lenvik</p></footer>
  </main>;
}
