"use client";

import { useState, type FormEvent } from "react";
import { derivePromptPlan } from "@/lib/engine/prompt-parser";
import { putRecord } from "@/lib/storage/db";

type BuilderDraft = { id: string; prompt: string; createdAt: number };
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

const suggestions = [
  "When a Bill of Lading, Commercial Invoice, and Packing List arrive, verify ISO container numbers, gross/net weights, and alert Slack if mismatched",
  "When a supplier invoice arrives, verify line-item math, block duplicate invoice numbers, and pause anything over $2,500 for approval",
  "When a new lead webhook arrives, score budget and company domain, and send a formatted alert to Discord",
  "When a refund request arrives, check order age and customer history, auto-approve under $50, and flag high-risk claims"
];

const comparison = [
  ["Setup method", "Plain English + editable pipeline", "Visual node canvas + templates", "Step-by-step builder"],
  ["Broken API handling", "Confidence-gated renamed-field mapping", "Error workflows, retries, and manual recovery", "Autoreplay and recovery tools"],
  ["Mistake protection", "Built-in deterministic checks + approval gate", "IF / Code nodes + error workflows", "Filters, Paths + Formatter"],
  ["Starting cost", "$0 browser-local core; device and free-tier limits apply", "€20/mo Starter, billed annually; free self-hosted Community Edition", "From $19.99/mo Professional, billed annually; free plan available"]
];

export default function Landing() {
  const [selected, setSelected] = useState(1);
  const blueprint = blueprints[selected];
  const [prompt, setPrompt] = useState("");
  const [builtPrompt, setBuiltPrompt] = useState("");
  const [promptError, setPromptError] = useState("");
  const [openingWorkspace, setOpeningWorkspace] = useState(false);
  const builtPlan = builtPrompt ? derivePromptPlan(builtPrompt) : null;

  const buildPrompt = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt) {
      setPromptError("Describe one thing you want to happen.");
      return;
    }
    setBuiltPrompt(cleanPrompt);
    setPromptError("");
  };

  const openWorkspace = async () => {
    if (!builtPrompt || openingWorkspace) return;
    setOpeningWorkspace(true);
    try {
      const id = "homepage-" + crypto.randomUUID();
      const draft: BuilderDraft = { id, prompt: builtPrompt, createdAt: Date.now() };
      await putRecord("builderDrafts", draft);
      window.location.assign("/app?draft=" + encodeURIComponent(id));
    } catch (error) {
      setPromptError("The prompt could not be saved in this browser. " + (error instanceof Error ? error.message : String(error)));
      setOpeningWorkspace(false);
    }
  };

  return (
    <main className="automation-landing">
      <header className="automation-nav">
        <Link href="/" className="automation-brand">lenvik<span>.</span></Link>
        <nav aria-label="Main navigation">
          <a href="#how">How it works</a>
          <a href="#pricing">Pricing</a>
          <a href="#compare">Compare</a>
          <Link href="/documents">Document audit</Link>
        </nav>
        <Link href="/app" className="automation-nav-cta">Open workspace <ArrowRight size={15}/></Link>
      </header>

      <section className="automation-hero">
        <div className="automation-eyebrow"><span className="eyebrow-dot"/> AI AUTOMATION WITHOUT THE NODE SPAGHETTI</div>
        <h1>Describe the automation. <em>Lenvik builds, verifies, and runs it.</em></h1>
        <div className="automation-prompt-builder">
          <div className="prompt-builder-label">DESCRIBE YOUR AUTOMATION</div>
          <form className="prompt-builder-form" onSubmit={buildPrompt}>
            <textarea
              aria-label="Describe your automation"
              value={prompt}
              onChange={event => setPrompt(event.target.value)}
              rows={2}
              placeholder="Describe what you want to automate. Lenvik builds the three stages and tests them live."
            />
            <button type="submit">Build Pipeline <ArrowRight size={17}/></button>
          </form>
          <div className="prompt-suggestions-label">OR START WITH AN EXAMPLE</div>
          <div className="prompt-suggestion-chips">
            {suggestions.map((suggestion, index) => (
              <button key={suggestion} type="button" onClick={() => { setPrompt(suggestion); setPromptError(""); }}>
                <span>0{index + 1}</span>{["Freight & Trade", "Finance & AP", "Sales & Leads", "E-Commerce & Support"][index]}
              </button>
            ))}
          </div>
          {promptError && <p className="prompt-builder-error" role="alert">{promptError}</p>}
          {builtPlan && (
            <section className="hero-generated-pipeline" aria-live="polite">
              <div className="hero-generated-head">
                <div><span>LIVE AUTOMATION BLUEPRINT</span><strong>Your request, mapped into three stages</strong></div>
                <small>LOCAL DRAFT</small>
              </div>
              <div className="hero-generated-stages">
                <article><span>01 / TRIGGER</span><strong>{builtPlan.trigger}</strong></article>
                <article><span>02 / AI &amp; VERIFICATION RULES</span><strong>{builtPlan.verification}</strong></article>
                <article><span>03 / OUTBOUND ACTION</span><strong>{builtPlan.action}</strong></article>
              </div>
              <button className="hero-generated-cta" type="button" onClick={openWorkspace} disabled={openingWorkspace}>
                {openingWorkspace ? "Saving your automation..." : "Open & Run in Workspace"} <ArrowRight size={16}/>
              </button>
              <p className="hero-generated-note">Your exact instruction will open in the workspace, ready to test. External actions stay off until you connect and run them.</p>
            </section>
          )}
        </div>
        <p className="automation-lead">An AI automation platform for plain-English workflows. Process files and text, poll APIs while your workspace is open, map changed fields with confidence checks, and send real Slack, Discord, or custom HTTPS actions after deterministic rules pass. Test email-provider connections in Runs &amp; Connections. Signed inbound webhooks currently validate and receipt events; background webhook execution is not part of the browser-local engine.</p>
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

      <section className="automation-pricing" id="pricing">
        <div className="automation-section-head">
          <div className="automation-eyebrow">TRANSPARENT PRODUCT ROADMAP</div>
          <h2>Start local. Pay only when hosted operations exist.</h2>
          <p>The browser-local product is available now. Hosted and team plans below are roadmap proposals, not purchasable subscriptions.</p>
        </div>
        <div className="pricing-grid">
          <article className="pricing-card pricing-current">
            <span className="pricing-status">AVAILABLE NOW</span>
            <h3>Local Core</h3>
            <div className="pricing-amount">$0 <small>Forever</small></div>
            <p>Run operational checks in your browser without a Lenvik usage bill.</p>
            <ul>
              <li>Browser-based workflow runs, limited by your device</li>
              <li>PDF text extraction, image OCR, Excel and CSV processing</li>
              <li>Bring your own model key, encrypted in browser storage</li>
              <li>Local audit receipts, approval queue, and workspace backup</li>
              <li>Signed webhook intake receipts. Not a background workflow runner</li>
            </ul>
          </article>
          <article className="pricing-card">
            <span className="pricing-status roadmap">COMING SOON / WAITLIST</span>
            <h3>Pro Cloud Relay</h3>
            <div className="pricing-amount">$9 <small>/ month, proposed</small></div>
            <p>For workflows that need a hosted queue beyond an open browser session.</p>
            <ul>
              <li>Persistent cloud relay queue</li>
              <li>Expanded outbound connector allowance</li>
              <li>Extended audit retention</li>
            </ul>
          </article>
          <article className="pricing-card">
            <span className="pricing-status roadmap">ROADMAP</span>
            <h3>Team &amp; Enterprise</h3>
            <div className="pricing-amount">$29 to $299+ <small>/ month, proposed</small></div>
            <p>Shared operational controls for teams and larger deployments.</p>
            <ul>
              <li>Shared approval queues</li>
              <li>Background schedulers and ERP sync</li>
              <li>Role-based access control and service-level options</li>
            </ul>
          </article>
        </div>
        <p className="pricing-footnote">Roadmap prices are indicative only. No subscription checkout, persistent hosted queue, background scheduler, or team workspace is being sold in this release.</p>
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
        <p className="automation-footnote">Pricing checked 31 Dec 2026. n8n Cloud Starter is €20/mo billed annually and its Community Edition is free to self-host; Zapier Professional starts at $19.99/mo billed annually and has a free plan. Lenvik's $0 refers to its browser-local core and available Vercel Hobby allowance, not unlimited hosted execution. Saved workflows and model keys remain in this browser. The 1/5/15-minute poller runs only while the workspace is open. The signed webhook endpoint verifies inbound events and issues a receipt, but does not execute browser-stored automations. External model and webhook providers may charge separately.</p>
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
