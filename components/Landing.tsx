"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Bot, CheckCircle2, Clock3, FileCheck2, GitBranch, Globe2, ShieldCheck, Webhook } from "lucide-react";

const blueprints = [
  {
    title: "Lead Webhook -> AI Qualifier -> Discord/Slack Alert",
    trigger: "Submit a lead payload while the workspace is active",
    brain: "Normalize company, score fit, and check required fields",
    action: "Send a qualified lead alert to Slack or Discord",
    note: "A browser workflow runs when the workspace is open. The public intake endpoint currently validates and receipts events only."
  },
  {
    title: "Order/Invoice Arrival -> Math & Fraud Check -> Approval + Export",
    trigger: "Drop a file or submit an order payload",
    brain: "Extract fields, reconcile totals, detect duplicates, and flag exceptions",
    action: "Pause risky records, then export or notify after approval",
    note: "PDF, image, spreadsheet, CSV, JSON, and text processing runs in your browser."
  },
  {
    title: "Support Message -> AI Sentiment Triage -> Urgent Escalation",
    trigger: "Paste a support message or poll an API while this workspace is open",
    brain: "Classify sentiment and urgency, then apply deterministic rules",
    action: "Send urgent cases to a configured Slack, Discord, or HTTPS endpoint",
    note: "AI summaries are optional. Deterministic checks remain the approval authority."
  },
  {
    title: "API Data Sync -> Self-Healing Schema Mapper -> Outbound Webhook",
    trigger: "Poll a JSON API or submit a changed payload",
    brain: "Map renamed fields with type checks and confidence thresholds",
    action: "Send normalized JSON to a configured HTTPS endpoint",
    note: "High-confidence aliases can be mapped automatically. Ambiguous mappings are held for review."
  }
];

const comparison = [
  ["Setup method", "Plain English + editable pipeline", "Visual node canvas", "Step-by-step Zap builder"],
  ["Changed API fields", "Confidence-checked mapping + review", "Error workflows and manual recovery", "Task history and replay tools"],
  ["Mistake protection", "Deterministic rules + approval gates", "Configurable nodes and error routes", "Filters, Paths, and formatter steps"],
  ["Starting cost", "Local core: $0 hosting target. API usage may apply.", "Cloud Starter: €20/month, billed annually", "Professional: from $19.99/month, billed annually"]
];

export default function Landing() {
  const [selected, setSelected] = useState(1);
  const blueprint = blueprints[selected];

  return (
    <main className="automation-landing">
      <header className="automation-nav">
        <Link href="/" className="automation-brand">lenvik<span>.</span></Link>
        <nav aria-label="Main navigation">
          <a href="#how">How it works</a>
          <a href="#compare">Compare</a>
          <Link href="/documents">Document audit</Link>
        </nav>
        <Link href="/app" className="automation-nav-cta">Open workspace <ArrowRight size={15}/></Link>
      </header>

      <section className="automation-hero">
        <div className="automation-eyebrow"><span className="eyebrow-dot"/> AI AUTOMATION WITHOUT THE NODE SPAGHETTI</div>
        <h1>Describe the automation. <em>Lenvik builds, verifies, and runs it.</em></h1>
        <p className="automation-lead">Replace node-heavy setup with local-first automations. Describe what should happen, process files or browser-fed events with optional AI, verify each run with deterministic rules, and send real Slack, Discord, or custom HTTPS actions when approved.</p>
        <div className="automation-hero-actions">
          <Link href="/app" className="automation-primary">Build an Automation (Free) <ArrowRight size={17}/></Link>
          <a href="#builder" className="automation-secondary">Explore a live blueprint <GitBranch size={16}/></a>
        </div>
        <div className="automation-proof-row">
          <span><ShieldCheck size={15}/> Rules before actions</span>
          <span><Globe2 size={15}/> Local-first execution</span>
          <span><Webhook size={15}/> Webhooks and HTTP actions</span>
        </div>
      </section>

      <section className="automation-builder-section" id="builder">
        <div className="automation-section-head">
          <div className="automation-eyebrow">A BETTER WAY TO BUILD</div>
          <h2>One clear line. Three useful stages.</h2>
          <p>Choose an automation blueprint. The pipeline changes with it, so the trigger, checks, and final action stay obvious.</p>
        </div>
        <div className="automation-builder">
          <div className="automation-blueprint-list" role="tablist" aria-label="Automation blueprints">
            {blueprints.map((item, index) => (
              <button key={item.title} type="button" role="tab" aria-selected={selected === index} className={selected === index ? "active" : ""} onClick={() => setSelected(index)}>
                <span className="blueprint-index">0{index + 1}</span>
                <span>{item.title}</span>
                <ArrowRight size={15}/>
              </button>
            ))}
          </div>
          <div className="automation-pipeline" role="tabpanel">
            <div className="pipeline-headline"><span>LIVE AUTOMATION BLUEPRINT</span><span className="pipeline-state"><span/> Editable in workspace</span></div>
            <div className="pipeline-stage">
              <div className="pipeline-number">01</div>
              <div className="pipeline-icon"><Webhook size={20}/></div>
              <div><small>LIVE TRIGGER</small><strong>{blueprint.trigger}</strong><p>Active-session payload, scheduler, file/text input; public webhook intake receipts events only.</p></div>
            </div>
            <div className="pipeline-connector"><i/></div>
            <div className="pipeline-stage">
              <div className="pipeline-number">02</div>
              <div className="pipeline-icon brain"><Bot size={20}/></div>
              <div><small>AI & VERIFICATION BRAIN</small><strong>{blueprint.brain}</strong><p>Optional BYOK model calls, schema mapping, and deterministic guardrails.</p></div>
            </div>
            <div className="pipeline-connector"><i/></div>
            <div className="pipeline-stage">
              <div className="pipeline-number">03</div>
              <div className="pipeline-icon action"><CheckCircle2 size={20}/></div>
              <div><small>REAL OUTBOUND ACTION</small><strong>{blueprint.action}</strong><p>Configured HTTPS requests run only after checks and required approval.</p></div>
            </div>
            <div className="pipeline-note"><ShieldCheck size={16}/>{blueprint.note}</div>
            <Link href="/app" className="pipeline-cta">Build this automation <ArrowRight size={15}/></Link>
          </div>
        </div>
      </section>

      <section className="automation-principles" id="how">
        <div><span className="principle-icon"><GitBranch size={19}/></span><strong>No node spiderwebs</strong><p>Start with a plain-English instruction and edit the three stages directly.</p></div>
        <div><span className="principle-icon"><ShieldCheck size={19}/></span><strong>Checks before effects</strong><p>Validate data, detect duplicates, and hold exceptions before external actions fire.</p></div>
        <div><span className="principle-icon"><Clock3 size={19}/></span><strong>Useful on a free stack</strong><p>Run local workflows and active-session polling without a paid model account.</p></div>
      </section>

      <section className="automation-compare-section" id="compare">
        <div className="automation-section-head">
          <div className="automation-eyebrow">A DIFFERENT TRADE-OFF</div>
          <h2>Automation without the busywork.</h2>
          <p>Compare the building model, recovery approach, controls, and entry pricing. Plans and features can change.</p>
        </div>
        <div className="automation-table-wrap">
          <table className="automation-compare">
            <thead><tr><th>Capability</th><th>Lenvik</th><th>n8n Cloud</th><th>Zapier</th></tr></thead>
            <tbody>{comparison.map(row => <tr key={row[0]}>{row.map((cell, index) => <td key={index} className={index === 1 ? "lenvik-cell" : ""}>{cell}</td>)}</tr>)}</tbody>
          </table>
        </div>
        <p className="automation-footnote">Pricing snapshot checked 31 Dec 2026. Lenvik's local core is designed to run on the Vercel Hobby hosting allowance, not to provide unlimited hosted execution. External model and webhook providers may have their own charges, rate limits, and browser CORS rules.</p>
      </section>

      <section className="automation-final-cta">
        <div className="automation-eyebrow">YOUR NEXT WORKFLOW STARTS HERE</div>
        <h2>Say what should happen. Keep control of what actually runs.</h2>
        <p>Build a local automation, test its rules, and connect an outbound action when you are ready.</p>
        <Link href="/app" className="automation-primary">Build an Automation (Free) <ArrowRight size={17}/></Link>
      </section>

      <footer className="automation-footer">
        <Link href="/" className="automation-brand">lenvik<span>.</span></Link>
        <span>Local-first automation with visible rules and accountable actions.</span>
        <Link href="/documents">Keep document audit available <FileCheck2 size={14}/></Link>
      </footer>
    </main>
  );
}
