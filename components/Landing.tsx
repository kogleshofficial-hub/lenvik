"use client";

import { useState, type FormEvent } from "react";
import { derivePromptPlan } from "@/lib/engine/prompt-parser";
import { putRecord } from "@/lib/storage/db";

type BuilderDraft = { id: string; prompt: string; createdAt: number };
import Link from "next/link";
import ThemeToggle from "@/components/ThemeToggle";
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
  ["Build method", "Type plain words instead of wiring boxes", "Build with connected nodes", "Use a step-by-step builder"],
  ["Broken API handling", "Confidence-gated renamed-field mapping", "Error workflows, retries, and manual recovery", "Autoreplay and recovery tools"],
  ["Mistake checks", "Catches math and duplicate mistakes before sending", "Build checks with nodes", "Use filters and paths"],
  ["Starting cost", "$0 to start in your browser", "Free self-hosted option, paid cloud plans", "Free plan, paid plans available"]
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
        <ThemeToggle />
        <Link href="/app" className="automation-nav-cta">Open workspace <ArrowRight size={15}/></Link>
      </header>

      <section className="automation-hero">
        <div className="automation-eyebrow"><span className="eyebrow-dot"/> AI AUTOMATION SERVICE</div>
        <h1>Describe the automation. <em>Lenvik builds it, checks every step, and runs it.</em></h1>
        <div className="automation-prompt-builder">
          <div className="prompt-builder-label">DESCRIBE YOUR AUTOMATION</div>
          <form className="prompt-builder-form" onSubmit={buildPrompt}>
            <textarea
              aria-label="Describe your automation"
              value={prompt}
              onChange={event => setPrompt(event.target.value)}
              rows={2}
              placeholder="Example: Check incoming invoices for math errors and alert my Slack."
            />
            <button type="submit">Build My Automation <ArrowRight size={17}/></button>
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
        <p className="automation-lead">Skip the complicated flowcharts. Tell Lenvik what you want in plain words, connect your apps, and let it handle repetitive work while checking for costly mistakes. Browser runs stay on your device. Hosted runs and always-on webhooks require hosted services.</p>
        <div className="automation-hero-actions">
          <Link href="/app" className="automation-primary">Start Free Now <ArrowRight size={17}/></Link>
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
              <div><small>AI & VERIFICATION BRAIN</small><strong>{blueprint.brain}</strong><p>Optional Optional AI help, renamed field checks, and automatic safety checks.</p></div>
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
          <div className="automation-eyebrow">SIMPLE PRICING</div>
          <h2>Start free. Add cloud power when you need it.</h2>
          <p>The free plan runs in your browser. Cloud and team plans are proposed services and are not available to buy yet.</p>
        </div>
        <div className="pricing-grid">
          <article className="pricing-card pricing-current">
            <span className="pricing-status">FREE FOREVER</span>
            <h3>Starter</h3>
            <div className="pricing-amount">$0 <small>/ month</small></div>
            <p>Start automating your work today with zero risk and no credit card.</p>
            <ul>
              <li>Build automations in your browser</li>
              <li>Read PDFs, receipt photos, Excel, and CSV files</li>
              <li>Automatic math, duplicate, and error checks</li>
              <li>Connect your own free Gemini, Groq, or OpenAI key</li>
              <li>Send real alerts to Discord, Slack, and webhooks</li>
              <li>Download Excel reports anytime</li>
            </ul>
            <Link href="/app" className="pricing-cta">Start Free Now <ArrowRight size={15}/></Link>
          </article>
          <article className="pricing-card pricing-featured">
            <span className="pricing-status roadmap">MOST POPULAR · WAITLIST</span>
            <h3>Pro Cloud</h3>
            <div className="pricing-amount">$7 <small>/ month, proposed</small></div>
            <p>For work that needs to keep running when your computer is off.</p>
            <ul>
              <li>Everything in Starter</li>
              <li>Runs in the cloud when your computer is off</li>
              <li>Background webhook handling</li>
              <li>Email and WhatsApp status alerts</li>
              <li>90-day cloud history for runs and receipts</li>
              <li>Priority support</li>
            </ul>
            <a href="mailto:hello@lenvik.com?subject=Pro%20Cloud%20waitlist" className="pricing-cta">Join Pro Waitlist <ArrowRight size={15}/></a>
          </article>
          <article className="pricing-card">
            <span className="pricing-status roadmap">TEAM PLAN PROPOSAL</span>
            <h3>Business Team</h3>
            <div className="pricing-amount">$49 <small>/ month, proposed</small></div>
            <p>Made for growing businesses and busy operations teams.</p>
            <ul>
              <li>Everything in Pro Cloud</li>
              <li>Shared approval inbox for up to 10 team members</li>
              <li>Connect accounting and shipping portals</li>
              <li>Team activity logs and staff permissions</li>
              <li>One-on-one setup help for custom workflows</li>
            </ul>
            <a href="mailto:hello@lenvik.com?subject=Business%20Team%20access" className="pricing-cta">Request Team Access <ArrowRight size={15}/></a>
          </article>
        </div>
        <p className="pricing-footnote">Pro Cloud and Business Team are proposed prices, not active subscriptions. Always-on cloud runs, WhatsApp delivery, and shared team access need hosted services and are not included in the free browser plan.</p>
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
