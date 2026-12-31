"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, Check, FileImage, FileSpreadsheet, FileText, ShieldCheck } from "lucide-react";
import DocumentCard from "@/components/document-card";
import { compileIntent } from "@/lib/engine/compiler";
import { evaluate } from "@/lib/engine/runtime";
import { visualChecks } from "@/lib/engine/batch";

const challengeIntent = "When an invoice arrives, reconcile line items against subtotal and tax, block duplicate invoice IDs, require vendor details, and pause mismatches for review.";
const challengeSeed: Record<string, unknown> = {
  id: "INV-SAMPLE-180",
  invoiceId: "INV-SAMPLE-180",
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

export default function Home() {
  const [invoice, setInvoice] = useState<Record<string, unknown>>(challengeSeed);
  const [checked, setChecked] = useState(false);
  const [choice, setChoice] = useState<"approve" | "check" | null>(null);
  const worker = useMemo(() => compileIntent(challengeIntent), []);
  const result = useMemo(() => checked ? evaluate(worker, invoice) : null, [checked, invoice, worker]);
  const visual = useMemo(() => result ? visualChecks(invoice, result.checks) : null, [invoice, result]);

  const runChallenge = () => {
    setChoice("check");
    setChecked(true);
  };

  const approveSample = () => {
    setChoice("approve");
    setChecked(false);
  };

  const discrepancy = Math.abs(
    Number(invoice.total ?? 0) - Number(invoice.subtotal ?? 0) - Number(invoice.tax ?? 0)
  );

  return <main className="real-landing">
    <header className="real-landing-top">
      <Link href="/" className="real-landing-brand">lenvik<span>.</span></Link>
      <Link href="/app#dropzone" className="real-landing-top-cta">Open document checker <ArrowRight size={15}/></Link>
    </header>

    <section className="real-landing-hero">
      <div className="real-landing-kicker"><ShieldCheck size={15}/> DOCUMENT CHECKING THAT SHOWS ITS WORK</div>
      <h1>Drop your invoices, receipts, and shipping docs. Catch every math and weight mistake before you pay.</h1>
      <p className="real-landing-lead">Upload PDFs, receipt photos, or Excel sheets. Lenvik extracts the numbers, cross-checks totals and duplicates in your browser, and exports a clean Excel audit report. Free to use, zero server uploads.</p>
      <div className="real-landing-actions">
        <Link href="/app#dropzone" className="real-landing-primary">Start Checking Files (No Sign-Up) <ArrowRight size={16}/></Link>
        <a href="#invoice-test" className="real-landing-secondary">Try the invoice test</a>
      </div>
      <div className="real-landing-file-row">
        <span><FileText size={16}/> PDFs</span>
        <span><FileImage size={16}/> Receipt photos</span>
        <span><FileSpreadsheet size={16}/> Excel and CSV</span>
        <span>WhatsApp and email text</span>
      </div>
    </section>

    <section className="real-landing-steps" aria-label="How Lenvik works">
      <div className="real-landing-step"><b>1</b><div><strong>Drop PDFs, Photos, or Excel</strong><span>Choose more than one file or paste the message you received.</span></div></div>
      <div className="real-landing-step"><b>2</b><div><strong>Lenvik checks the numbers</strong><span>Compare item totals, tax, duplicate references, and matching shipment details.</span></div></div>
      <div className="real-landing-step"><b>3</b><div><strong>Download a clean Excel report</strong><span>Keep approved records separate from exceptions that need a person.</span></div></div>
    </section>

    <section className="real-landing-challenge" id="invoice-test">
      <div className="real-landing-challenge-copy">
        <div className="real-landing-kicker">A QUICK SAMPLE TEST</div>
        <h2>Would you pay this invoice?</h2>
        <p>This sample supplier invoice contains a $180 difference. Edit the figures, decide what you would do, then run the check. This is a sample only. No payment is made.</p>
        <div className="real-landing-challenge-actions">
          <button className="real-landing-secondary" onClick={approveSample}>Approve Payment</button>
          <button className="real-landing-primary" onClick={runChallenge}>Let Lenvik Check First</button>
        </div>
        {choice === "approve" && <div className="real-landing-warning">You selected approve on the sample. Its items and tax add up to {new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(Number(invoice.subtotal ?? 0)+Number(invoice.tax ?? 0))}, not {new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(Number(invoice.total ?? 0))}. No real payment was made.</div>}
        {choice === "check" && result && <div className="real-landing-result"><strong>{result.status === "approved" ? "No mismatch found in the available checks." : "Review required."}</strong><span>{result.reasons.join(" ") || "The configured checks passed."}</span><b>Difference detected: {new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(discrepancy)}</b></div>}
      </div>
      <div className="real-landing-challenge-card">
        <DocumentCard
          payload={invoice}
          onChange={next => { setInvoice(next); setChecked(false); setChoice(null); }}
          status={result?.status ?? "ready"}
          checks={visual?.checks ?? []}
          scanning={false}
          scanStep={visual?.checks.length ?? -1}
          blockedMessage={visual?.blockedMessage ?? null}
        />
      </div>
    </section>

    <section className="real-landing-trust">
      <div><strong>Local processing</strong><span>Your chosen files are read in this browser. The file contents are not sent to a Lenvik server.</span></div>
      <div><strong>Editable extraction</strong><span>Check and correct every field before you rely on the result.</span></div>
      <div><strong>Human decisions stay human</strong><span>Flagged records remain visible for approval, correction, or rejection.</span></div>
    </section>

    <footer className="real-landing-footer">
      <p>© 2026 Lenvik</p>
      <Link href="/app#dropzone">Start checking documents <ArrowRight size={14}/></Link>
    </footer>
  </main>;
}
