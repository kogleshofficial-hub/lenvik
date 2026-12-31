"use client";
import { useEffect, useState, type ChangeEvent } from "react";
import { AlertTriangle, CheckCircle2, Clock3, FileCheck2, FileText, ShieldCheck, Upload } from "lucide-react";
import { auditFreightDocuments, parseFreightDocument, type FreightAudit, type FreightDocument } from "@/lib/engine/freight-validator";
import { extractLocalFile, type FileProgress } from "@/lib/engine/file-compute";
import { relayRequest } from "@/lib/engine/connectors";
import * as XLSX from "xlsx";
import { getRecords, putRecord } from "@/lib/storage/db";

type TrustedVendor = { id: string; name: string; createdAt: number };
const samples = [
  { name: "Bill of Lading sample", kind: "bill-of-lading", containerNumber: "MSKU1234565", sealNumber: "SEAL-8821", packageCount: 120, grossWeightKg: 18750, netWeightKg: 17400, eta: "2027-01-02", portFreeDays: 5, incoterm: "FOB", hsCode: "847130", vendor: "Meridian Freight" },
  { name: "Commercial Invoice sample", kind: "commercial-invoice", containerNumber: "MSKU1234565", sealNumber: "SEAL-8821", invoiceValue: 28500, currency: "USD", incoterm: "FOB", hsCode: "847130", vendor: "Meridian Freight" },
  { name: "Packing List sample", kind: "packing-list", containerNumber: "MSKU1234565", sealNumber: "SEAL-8821", packageCount: 120, grossWeightKg: 18750, netWeightKg: 17400, vendor: "Meridian Freight" }
];
export default function FreightVerification() {
  const [documents, setDocuments] = useState<FreightDocument[]>([]);
  const [audit, setAudit] = useState<FreightAudit | null>(null);
  const [documentView, setDocumentView] = useState<"visual" | "json">("visual");
  const [progress, setProgress] = useState<FileProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [alertChannel, setAlertChannel] = useState<"slack" | "discord">("slack");
  const [alertUrl, setAlertUrl] = useState("");
  const [alertBusy, setAlertBusy] = useState(false);
  const [vendors, setVendors] = useState<TrustedVendor[]>([]);
  const [rawText, setRawText] = useState("");
  useEffect(() => {
    let active = true;
    void getRecords<TrustedVendor>("trustedVendors").then(items => { if (active) setVendors(items); }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  const runAudit = async (next: FreightDocument[]) => {
    const result = auditFreightDocuments(next);
    setDocuments(next);
    setAudit(result);
    const receipt = { id: crypto.randomUUID(), at: Date.now(), sources: next.map(item => item.source), audit: result };
    await putRecord("freightReceipts", receipt);
    setMessage("Audit receipt saved locally. Extracted fields and rule results are shown below.");
  };
  const loadSamples = async () => {
    setBusy(true);
    try {
      await runAudit(samples.map(item => parseFreightDocument(item, item.name)));
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  };
  const readFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(event.target.files || []).slice(0, 3);
    event.target.value = "";
    if (!selected.length) return;
    setBusy(true);
    setMessage("");
    try {
      const parsed: FreightDocument[] = [];
      for (const file of selected) {
        const extracted = await extractLocalFile(file, setProgress);
        parsed.push(parseFreightDocument(extracted.text, extracted.fileName));
      }
      await runAudit(parsed);
    } catch (error) {
      setMessage("Local file audit could not finish: " + (error instanceof Error ? error.message : String(error)));
    } finally { setBusy(false); setProgress(null); }
  };
  const addPastedDocument = async () => {
    if (!rawText.trim()) return;
    try {
      await runAudit([...documents, parseFreightDocument(rawText, "Pasted trade document")].slice(-3));
      setRawText("");
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
  };
  const trustVendor = async (name: string) => {
    const clean = name.trim();
    if (!clean) return;
    const id = clean.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const vendor = { id, name: clean, createdAt: Date.now() };
    await putRecord("trustedVendors", vendor);
    setVendors(previous => previous.some(item => item.id === id) ? previous : [...previous, vendor]);
    setMessage("Trusted vendor saved to this browser.");
  };
  const vendorName = documents.find(item => item.vendor)?.vendor || "";
  const exportAuditWorkbook = () => {
    if (!audit) return;
    const workbook = XLSX.utils.book_new();
    const documentRows = documents.map(document => ({
      Source: document.source,
      Type: document.kind,
      Containers: document.containerNumbers.join(", "),
      Seals: document.sealNumbers.join(", "),
      PackageCount: document.packageCount ?? "",
      GrossWeightKg: document.grossWeightKg ?? "",
      NetWeightKg: document.netWeightKg ?? "",
      InvoiceValue: document.invoiceValue ?? "",
      Currency: document.currency ?? "",
      HSCode: document.hsCodes.join(", "),
      Incoterms: document.incoterms.join(", "),
      ETA: document.eta ?? "",
      PortFreeDays: document.portFreeDays ?? "",
      Vendor: document.vendor ?? ""
    }));
    const ruleRows = audit.checks.map(check => ({
      Rule: check.rule,
      Status: check.passed ? "PASSED" : check.severity.toUpperCase(),
      Detail: check.detail,
      Sources: check.sources.join(", ")
    }));
    const summaryRows = [
      { Metric: "Audit status", Value: audit.status },
      { Metric: "Errors", Value: audit.summary.errors },
      { Metric: "Warnings", Value: audit.summary.warnings },
      { Metric: "Passed checks", Value: audit.summary.passed },
      { Metric: "Free-time deadline", Value: audit.freeTime?.deadline || "Not supplied" },
      { Metric: "Free-time remaining hours", Value: audit.freeTime?.remainingHours ?? "Not calculated" },
      { Metric: "Free-time status", Value: audit.freeTime?.status || "Not calculated" },
      { Metric: "Generated at", Value: new Date().toISOString() }
    ];
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(summaryRows), "Audit Summary");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(documentRows), "Documents");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(ruleRows), "Rule Checks");
    XLSX.writeFile(workbook, "lenvik-freight-audit.xlsx");
    setMessage("A three-sheet audit workbook was generated in this browser.");
  };

  const sendAuditAlert = async () => {
    if (!audit || !alertUrl.trim()) return;
    setAlertBusy(true);
    try {
      const failed = audit.checks.filter(check => !check.passed);
      const details = failed.length
        ? failed.slice(0, 12).map(check => check.rule + ": " + check.detail).join("\\n")
        : "No failed rules were found. " + audit.summary.passed + " deterministic checks passed.";
      const freeTimeLine = audit.freeTime
        ? "\\nFree-time status: " + audit.freeTime.status + ". Deadline: " + new Date(audit.freeTime.deadline).toISOString()
        : "";
      const text = ("Lenvik freight audit: " + audit.status.toUpperCase() + "\\n" + details + freeTimeLine).slice(0, 3600);
      const body = alertChannel === "slack"
        ? { text, blocks: [{ type: "section", text: { type: "mrkdwn", text: "*" + "Lenvik freight audit: " + audit.status.toUpperCase() + "*\\n" + details + freeTimeLine } }] }
        : { content: text.slice(0, 1800), embeds: [{ title: "Lenvik freight audit: " + audit.status.toUpperCase(), description: (details + freeTimeLine).slice(0, 3800) }] };
      const response = await relayRequest({
        targetUrl: alertUrl.trim(),
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body
      });
      setMessage("Real " + alertChannel.toUpperCase() + " alert sent. HTTP " + response.status + " in " + response.latencyMs + " ms.");
    } catch (error) {
      setMessage("Audit alert was not delivered: " + (error instanceof Error ? error.message : String(error)));
    } finally {
      setAlertBusy(false);
    }
  };
  return (
    <section className="workspace-content">
      <div className="workspace-section-heading">
        <div><span>05 / FREIGHT AND TRADE</span><h2>Shipping document verification</h2><p>Compare two or three related documents. Files are parsed on this device, then checked using visible deterministic rules.</p></div>
        <span className="local-pill"><ShieldCheck size={13}/> Browser processing</span>
      </div>
      <div className="workspace-two-col">
        <div className="workspace-config-card">
          <div className="config-card-title"><FileCheck2 size={17}/><div><strong>Load related documents</strong><span>Bill of lading, invoice, packing list</span></div></div>
          <label className="file-drop" htmlFor="freight-files"><Upload size={18}/><span>Select up to three PDF, image, Excel, CSV, JSON, or text files.</span></label>
          <input id="freight-files" className="visually-hidden" type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.webp,.tif,.tiff,.xlsx,.xls,.csv,.json,.txt,.md" onChange={readFiles}/>
          <button className="automation-secondary" type="button" onClick={() => void loadSamples()} disabled={busy}>Load clearly labelled sample documents</button>
          {progress && <div className="mapping-card"><div className="mapping-head"><strong>{progress.fileName}</strong><span>{progress.progress}%</span></div><p>{progress.detail}</p><progress max={100} value={progress.progress}/></div>}
        </div>
        <div className="workspace-config-card">
          <div className="config-card-title"><FileText size={17}/><div><strong>Paste a document</strong><span>Useful for extracted portal text</span></div></div>
          <textarea rows={7} value={rawText} onChange={event => setRawText(event.target.value)} placeholder={"Bill of Lading\nContainer: MSKU1234565\nSeal: SEAL-8821\nGross Weight: 18750 kg\nNet Weight: 17400 kg"}/>
          <button className="automation-secondary" type="button" onClick={() => void addPastedDocument()} disabled={!rawText.trim() || busy}>Add pasted document and audit</button>
        </div>
      </div>
      {message && <p className="connection-result" role="status">{message}</p>}
      {documents.length > 0 && <div className="workspace-config-card">
        <div className="workspace-section-heading"><div><span>EXTRACTED FIELDS</span><h3>{documents.length} document(s) loaded</h3></div><span className="run-status success">Local only</span></div>
        <div className="document-view-toggle" role="group" aria-label="Document display mode">
          <button type="button" className={documentView === "visual" ? "active" : ""} onClick={() => setDocumentView("visual")}>Visual Card</button>
          <button type="button" className={documentView === "json" ? "active" : ""} onClick={() => setDocumentView("json")}>Raw JSON</button>
        </div>
        {documentView === "visual" ? (
          <div className="freight-document-grid">
            {documents.map((doc, index) => (
              <article className="freight-document-card" key={doc.source + index}>
                <div className="freight-document-card-head"><FileText size={16}/><div><strong>{doc.source}</strong><span>{doc.kind.replace(/-/g, " ")}</span></div></div>
                <dl>
                  <div><dt>Container</dt><dd>{doc.containerNumbers.join(", ") || "Not detected"}</dd></div>
                  <div><dt>Seal</dt><dd>{doc.sealNumbers.join(", ") || "Not detected"}</dd></div>
                  <div><dt>Packages</dt><dd>{doc.packageCount ?? "Not detected"}</dd></div>
                  <div><dt>Gross / Net weight</dt><dd>{doc.grossWeightKg ?? "?"} / {doc.netWeightKg ?? "?"} kg</dd></div>
                  <div><dt>Invoice value</dt><dd>{doc.invoiceValue ?? "Not detected"} {doc.currency || ""}</dd></div>
                  <div><dt>HS code / Incoterm</dt><dd>{doc.hsCodes.join(", ") || "Not detected"} / {doc.incoterms.join(", ") || "Not detected"}</dd></div>
                </dl>
              </article>
            ))}
          </div>
        ) : (
          <pre className="terminal freight-raw-json">{JSON.stringify(documents, null, 2)}</pre>
        )}
      </div>}
      {audit && <div className="workspace-config-card">
        <div className="workspace-section-heading">
          <div><span>DETERMINISTIC AUDIT</span><h3>Rule-by-rule result</h3><p>{audit.summary.errors} errors, {audit.summary.warnings} warnings, {audit.summary.passed} passed.</p></div>
          <span className={"run-status " + (audit.status === "passed" ? "success" : audit.status === "review" ? "waiting_approval" : "blocked")}>{audit.status}</span>
        </div>
        <button type="button" className="automation-secondary" onClick={exportAuditWorkbook}><FileText size={14}/> Export multi-sheet Excel report</button>
        <div className="rule-list">{audit.checks.map((check, index) => <div className="rule-row" key={check.rule + index}>
          {check.passed ? <CheckCircle2 size={15}/> : <AlertTriangle size={15}/>}
          <div><strong>{check.rule}</strong><p>{check.detail}</p><small>{check.sources.join(", ") || "Workspace rule"}</small></div>
          <span className={"run-status " + (check.passed ? "success" : check.severity === "warning" ? "waiting_approval" : "blocked")}>{check.passed ? "PASSED" : check.severity.toUpperCase()}</span>
        </div>)}</div>
        <div className="mapping-card">
          <div className="mapping-head"><strong>Send a real audit alert</strong><span>Outbound action</span></div>
          <div className="workspace-two-col">
            <div>
              <label className="field-label" htmlFor="freight-alert-channel">Destination type</label>
              <select id="freight-alert-channel" value={alertChannel} onChange={event => setAlertChannel(event.target.value as "slack" | "discord")}>
                <option value="slack">Slack Incoming Webhook</option>
                <option value="discord">Discord Webhook</option>
              </select>
            </div>
            <div>
              <label className="field-label" htmlFor="freight-alert-url">Webhook HTTPS URL</label>
              <input id="freight-alert-url" type="url" value={alertUrl} onChange={event => setAlertUrl(event.target.value)} placeholder={alertChannel === "slack" ? "https://hooks.slack.com/services/..." : "https://discord.com/api/webhooks/..."}/>
            </div>
          </div>
          <button type="button" className="automation-primary compact" onClick={() => void sendAuditAlert()} disabled={alertBusy || !alertUrl.trim()}>
            {alertBusy ? "Sending alert..." : "Send real audit alert"}
          </button>
          <p className="field-note">Clicking sends this audit summary to the selected channel. The webhook URL is held in this page state and is not saved to workspace storage.</p>
        </div>
        {audit.freeTime && <div className="notice-card"><Clock3 size={16}/><p>Free-time deadline: {new Date(audit.freeTime.deadline).toLocaleString()}. Remaining: {audit.freeTime.remainingDays.toFixed(2)} days. Status: {audit.freeTime.status.toUpperCase()}.</p></div>}
        {vendorName && <div className="mapping-card"><div className="mapping-head"><strong>Supplier: {vendorName}</strong><button type="button" className="text-button" onClick={() => void trustVendor(vendorName)}>Mark vendor trusted</button></div><p>Trust decisions are saved locally and do not replace document checks.</p></div>}
      </div>}
      <div className="workspace-config-card">
        <div className="config-card-title"><ShieldCheck size={17}/><div><strong>Trusted vendors on this device</strong><span>{vendors.length} saved entries</span></div></div>
        {vendors.length ? vendors.map(vendor => <div className="snapshot-row" key={vendor.id}><strong>{vendor.name}</strong><small>Saved {new Date(vendor.createdAt).toLocaleDateString()}</small></div>) : <p className="field-note">No vendors are marked trusted yet. A trusted vendor label does not bypass the deterministic audit.</p>}
      </div>
    </section>
  );
}
