"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, Check, Database, ShieldCheck, Workflow, Play, Sparkles } from "lucide-react";
import { compileIntent } from "@/lib/engine/compiler";
import { evaluate } from "@/lib/engine/runtime";
import { digest } from "@/lib/engine/ledger";

const presets: { label: string; intent: string; payload: Record<string, unknown> }[] = [
  {
    label: "Check Invoices",
    intent: "When an invoice arrives, reconcile line items against the subtotal and tax, block duplicate invoice numbers, require a vendor tax ID, and review amounts above $5000.",
    payload: { id: "INV-2048", invoiceId: "INV-2048", entity: "Northstar Supply", vendor: "Northstar Supply", subtotal: 1200, tax: 40, total: 1240, amount: 1240, lineItems: [500, 700], currency: "USD", taxId: "MY123456" }
  },
  {
    label: "Verify Freight Weights",
    intent: "When a bill of lading arrives, verify that declared cargo weight matches the packing list actual weight, reconcile the shipment value, and pause mismatches for review.",
    payload: { id: "BL-2041", bolNumber: "BL-2041", entity: "Meridian Freight", containerId: "MSCU-482901", declaredWeightKg: 1280, actualWeightKg: 1280, amount: 8200, total: 8200, lineItems: [8200], currency: "USD" }
  },
  {
    label: "Filter Refund Fraud",
    intent: "When a refund request exceeds $250, check customer trust and block duplicate refund request numbers before approval.",
    payload: { id: "REF-778", refundId: "REF-778", entity: "Aster Labs", customerId: "CUS-208", amount: 180, total: 180, lineItems: [180], currency: "USD" }
  }
];

export default function Home() {
  const [preset, setPreset] = useState(0);
  const [intent, setIntent] = useState(presets[0].intent);
  const [payload, setPayload] = useState<Record<string, unknown>>(presets[0].payload);
  const [compiled, setCompiled] = useState<ReturnType<typeof compileIntent> | null>(null);
  const [result, setResult] = useState<{ status: string; detail: string; latency: number; hash: string; checks: number } | null>(null);
  const [legacy, setLegacy] = useState(false);
  const [volume, setVolume] = useState(120);
  const [minutesPerRecord, setMinutesPerRecord] = useState(5);
  const worker = useMemo(() => compiled ?? compileIntent(intent), [compiled, intent]);

  const loadPreset = (index: number) => {
    const selected = presets[index];
    setPreset(index);
    setIntent(selected.intent);
    setPayload(selected.payload);
    setCompiled(null);
    setResult(null);
  };

  const compileAndTest = async () => {
    try {
      const next = compileIntent(intent);
      setCompiled(next);
      const start = performance.now();
      const evaluation = evaluate(next, payload);
      const latency = Number((performance.now() - start).toFixed(3));
      const hash = await digest({ workerId: next.id, payload, evaluation });
      setResult({ status: evaluation.status, detail: evaluation.reasons.join("; ") || "Every configured check passed.", latency, hash, checks: evaluation.checks.length });
    } catch (error) {
      setResult({ status: "rejected", detail: error instanceof Error ? error.message : "Compilation or testing failed.", latency: 0, hash: "Unavailable", checks: 0 });
    }
  };

  const openWorkspace = () => {
    sessionStorage.setItem("lenvik:handoff", JSON.stringify({ intent: worker.intent, payload, worker }));
    window.location.href = "/app";
  };

  const hoursSaved = volume * minutesPerRecord * 52 / 60;
  const errorsPrevented = Math.round(volume * 52 * 0.02);

  return <main className="landing">
    <header className="landing-top"><Link href="/" className="brand">lenvik<span>.</span></Link><Link className="btn primary" href="/app">Open workspace <ArrowRight size={14}/></Link></header>
    <section className="landing-hero">
      <div className="eyebrow">AUTONOMOUS WORKFLOWS WITH BUILT-IN VERIFICATION</div>
      <h1>Type a business rule. Lenvik builds the worker and catches every mistake.</h1>
      <p className="lead">Replace brittle workflow boxes with self-healing digital workers. Test against 30 days of data in seconds, block math and duplicate errors automatically, and run everything free in your browser.</p>
      <div className="button-row"><Link className="btn primary" href="/app">Build a worker <ArrowRight size={14}/></Link><a className="btn" href="#sandbox">Try the live sandbox</a></div>
      <div className="landing-demo" id="sandbox">
        <div>
          <div className="eyebrow">LIVE WORKER BUILDER</div><h2>Describe the rule. Test the record.</h2>
          <div className="button-row">{presets.map((item, index) => <button key={item.label} className={preset === index ? "btn primary" : "btn"} onClick={() => loadPreset(index)}>{item.label}</button>)}</div>
          <textarea className="field" rows={5} value={intent} onChange={event => { setIntent(event.target.value); setCompiled(null); setResult(null); }}/>
          <div className="eyebrow">LIVE SAMPLE JSON</div><pre>{JSON.stringify(payload, null, 2)}</pre>
          <button className="btn primary" onClick={compileAndTest}><Play size={14}/> Compile &amp; Test Live</button>
          {result && <div className="subpanel">
            <div className="mapping-head"><h3>Live test result</h3><span className={result.status === "approved" ? "status good" : result.status === "review" ? "status warn" : "status bad"}>{result.status === "approved" ? "PASSED" : result.status === "review" ? "NEEDS REVIEW" : "BLOCKED"}</span></div>
            <p>{result.detail}</p><div className="result-grid"><div><small>Latency</small><b>{result.latency} ms</b></div><div><small>Checks run</small><b>{result.checks}</b></div></div>
            <small>Verified Proof Receipt</small><code>{result.hash}</code>
            <button className="btn primary" onClick={openWorkspace}>Open This Worker in App <ArrowRight size={14}/></button>
          </div>}
        </div>
        <div className="subpanel">
          <div className="eyebrow">WHAT THE WORKER WILL CHECK</div>
          {[["Trigger","Incoming business record"],["Automatic Safety Checks",worker.rules.length+" configured checks"],["Trusted Vendors & Customers","Local risk flags"],["Decision","Approve or pause for review"],["Recovery","Unknown or mismatched data is inspectable"]].map(([name, detail]) => <div className="rule-row" key={name}><Check size={14}/><span>{name}</span><small>{detail}</small></div>)}
          <div className="rule-list">{worker.rules.map(rule => <div className="rule-row" key={rule.id}><ShieldCheck size={14}/><span>{rule.label}</span><span className="rule-inspector-label">Included</span></div>)}</div>
          <p className="muted">The compiler recognizes supported rule patterns. Review the generated checks and test your own records before relying on a worker.</p>
        </div>
      </div>
    </section>
    <section className="landing-section">
      <div className="eyebrow">WORKFLOW COMPARISON</div><h2>Why Lenvik beats node builders for verification-heavy work.</h2>
      <div className="table-wrap"><table className="comparison-table"><thead><tr><th>What matters</th><th>Traditional Node Builders (n8n / Zapier / Make)</th><th>Lenvik</th></tr></thead><tbody>
        <tr><td>Setup time</td><td>Connect triggers, actions, filters, and branches, then test the workflow.</td><td>Start with one written rule and review the checks it compiles.</td></tr>
        <tr><td>When APIs rename fields</td><td>Find affected steps and update mappings or expressions.</td><td>Use field aliases and confidence-gated mapping review where supported.</td></tr>
        <tr><td>Catching math and duplicate errors</td><td>Build and maintain validation logic in the flow.</td><td>Run configured total, duplicate, and input checks before approval.</td></tr>
        <tr><td>Cost to start</td><td>Free tiers vary by platform, task limits, and integrations.</td><td>Free to test the browser-local worker engine.</td></tr>
      </tbody></table></div>
      <div className="button-row"><button className={legacy ? "btn primary" : "btn"} onClick={() => setLegacy(true)}>Traditional node builders</button><button className={!legacy ? "btn primary" : "btn"} onClick={() => setLegacy(false)}>Lenvik</button></div>
      <div className="feature-grid">{legacy ? <><article className="panel"><Workflow/><h3>Connected steps</h3><p>Triggers, actions, filters, and branches must stay aligned.</p></article><article className="panel"><Database/><h3>Mapping maintenance</h3><p>Provider field changes can require updates to affected workflow steps.</p></article><article className="panel"><ShieldCheck/><h3>Validation design</h3><p>Math, duplicate, and review checks must be added and maintained.</p></article></> : <><article className="panel"><Sparkles/><h3>One written rule</h3><p>Describe an outcome, then inspect the supported checks generated for it.</p></article><article className="panel"><ShieldCheck/><h3>Verify before action</h3><p>Configured validation can block errors or route exceptions to review.</p></article><article className="panel"><Database/><h3>Local audit history</h3><p>Keep worker state, decisions, and proof receipts in browser storage.</p></article></>}</div>
    </section>
    <section className="landing-section">
      <div className="eyebrow">TIME AND ERROR ESTIMATOR</div><h2>How many documents or orders do you check per week?</h2>
      <div className="panel"><label>Documents or orders per week: <b>{volume.toLocaleString("en-MY")}</b><input className="field" type="range" min="10" max="2000" step="10" value={volume} onChange={event => setVolume(Number(event.target.value))}/></label>
        <label>Minutes spent checking each record: <b>{minutesPerRecord}</b><input className="field" type="range" min="1" max="30" value={minutesPerRecord} onChange={event => setMinutesPerRecord(Number(event.target.value))}/></label>
        <div className="stat-grid"><div><b>{hoursSaved.toLocaleString("en-MY",{maximumFractionDigits:1})} h</b><span>Hours Saved Per Year (estimate)</span></div><div><b>{errorsPrevented.toLocaleString("en-MY")}</b><span>Errors Prevented (estimate)</span></div></div>
        <p className="muted">Illustrative estimate, not a measured result. Hours assume the full checking time is saved. Error estimate assumes 2% of records would otherwise contain an issue and that each is caught.</p>
      </div>
    </section>
    <section className="landing-section"><div className="eyebrow">EXECUTION WITH ACCOUNTABILITY</div><h2>Make every decision inspectable.</h2><div className="feature-grid"><article className="panel"><Workflow/><h3>Describe the intent</h3><p>Write an operational outcome and inspect generated checks before saving.</p></article><article className="panel"><ShieldCheck/><h3>Verify each record</h3><p>Apply Automatic Safety Checks. Route exceptions for human review instead of guessing.</p></article><article className="panel"><Database/><h3>Keep a proof trail</h3><p>Record local decisions with Verified Proof Receipts and versioned workspace snapshots.</p></article></div></section>
    <footer className="landing-footer"><details><summary>How Local-First Security Works</summary><p>Core worker execution and IndexedDB storage run in this browser. Local records do not automatically synchronize across devices. Optional model provider calls are made from the browser, and provider keys stay in browser storage. The separate webhook gateway validates signed inbound requests but does not read the browser's IndexedDB. Proof hashes help detect content changes; they do not establish identity or trusted time. The intent compiler supports a defined set of rule patterns rather than unrestricted natural language.</p></details><p>© 2026 Lenvik</p></footer>
  </main>;
}
