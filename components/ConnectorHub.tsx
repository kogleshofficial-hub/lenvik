"use client";
import { useEffect, useMemo, useState, type ChangeEvent } from "react";
import { Activity, ArrowDownToLine, ArrowUpFromLine, Download, Loader2, ShieldCheck, Webhook } from "lucide-react";
import { zipSync, strToU8 } from "fflate";
import { connectorTemplates, connectorTestBody, relayRequest, type ConnectorId } from "@/lib/engine/connectors";
import { getLocalInferenceStatus } from "@/lib/engine/llm-adapters";
import { exportWorkspaceData, getTelemetrySummary, importWorkspaceData } from "@/lib/storage/db";

function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}
function companionFiles() {
  const manifest = {
    manifest_version: 3,
    name: "Lenvik Browser Companion",
    version: "1.0.0",
    description: "Capture a visible HTML table from the active tab and copy rows for Lenvik.",
    permissions: ["activeTab", "scripting", "clipboardWrite"],
    background: { service_worker: "service-worker.js" },
    action: { default_title: "Capture visible table for Lenvik" }
  };
  const serviceWorker = `chrome.action.onClicked.addListener((tab) => {
  if (!tab.id) return;
  chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
});
`;
  const content = `(() => {
  const existing = document.getElementById("lenvik-capture-button");
  if (existing) { existing.remove(); return; }
  const button = document.createElement("button");
  button.id = "lenvik-capture-button";
  button.textContent = "Copy table to Lenvik";
  Object.assign(button.style, { position: "fixed", zIndex: "2147483647", right: "18px", bottom: "18px", padding: "12px 16px", border: "0", borderRadius: "8px", background: "#18181b", color: "#fff", font: "600 13px system-ui", cursor: "pointer", boxShadow: "0 4px 20px #0004" });
  button.addEventListener("click", async () => {
    const tables = Array.from(document.querySelectorAll("table"));
    const table = tables[0];
    if (!table) { button.textContent = "No visible table found"; return; }
    const cells = Array.from(table.querySelectorAll("tr")).map(row => Array.from(row.querySelectorAll("th,td")).map(cell => cell.innerText.trim()));
    const headings = cells.shift() || [];
    const records = cells.filter(row => row.length).map(row => Object.fromEntries(row.map((value, index) => [headings[index] || "column_" + (index + 1), value])));
    const payload = JSON.stringify({ source: location.href, capturedAt: new Date().toISOString(), records }, null, 2);
    try {
      await navigator.clipboard.writeText(payload);
      button.textContent = "Copied " + records.length + " rows. Paste in Lenvik.";
    } catch {
      button.textContent = "Clipboard blocked by this page";
    }
  });
  document.documentElement.appendChild(button);
  button.scrollIntoView({ block: "nearest" });
})();
`;
  return { "manifest.json": JSON.stringify(manifest, null, 2), "service-worker.js": serviceWorker, "content.js": content, "README.txt": "Load this folder as an unpacked extension in Chrome or Edge. Open a page with a table, click the extension action, then click Copy table to Lenvik. The extension only reads the first HTML table in the active tab and copies rows to your clipboard. Review the data before pasting it into Lenvik." };
}
export default function ConnectorHub() {
  const [selected, setSelected] = useState<ConnectorId>("slack");
  const template = useMemo(() => connectorTemplates.find(item => item.id === selected) || connectorTemplates[0], [selected]);
  const [url, setUrl] = useState("");
  const [headersText, setHeadersText] = useState(JSON.stringify(template.headers, null, 2));
  const [bodyText, setBodyText] = useState(JSON.stringify(connectorTestBody(template), null, 2));
  const [result, setResult] = useState("");
  const [busy, setBusy] = useState(false);
  const [telemetry, setTelemetry] = useState<{ runs: number; preventedBadRecords: number; valuesByCurrency: Record<string, number> }>({ runs: 0, preventedBadRecords: 0, valuesByCurrency: {} });
  const [webgpu, setWebgpu] = useState("Checking browser inference support...");
  const [fileMessage, setFileMessage] = useState("");
  useEffect(() => {
    void getTelemetrySummary().then(setTelemetry).catch(() => undefined);
    void getLocalInferenceStatus().then(status => setWebgpu(status.detail));
  }, []);
  useEffect(() => {
    setHeadersText(JSON.stringify(template.headers, null, 2));
    setBodyText(JSON.stringify(connectorTestBody(template), null, 2));
    setUrl("");
    setResult("");
  }, [template]);
  const sendTest = async () => {
    setBusy(true);
    setResult("Sending a real test request through the Lenvik HTTPS relay...");
    try {
      const headers = JSON.parse(headersText) as Record<string, string>;
      const body = JSON.parse(bodyText) as Record<string, unknown>;
      if (!url.trim()) throw new Error("Enter the public HTTPS endpoint first.");
      if (/(YOUR_|REPLACE_WITH|replace-with|example\.com)/i.test(JSON.stringify({ url, headers, body }))) throw new Error("Replace all visible placeholder values before sending.");
      const response = await relayRequest({ targetUrl: url.trim(), method: template.method, headers, body });
      setResult("HTTP " + response.status + " in " + response.latencyMs + " ms\n" + JSON.stringify(response.body, null, 2).slice(0, 1800));
    } catch (error) { setResult(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  };
  const downloadCompanion = () => {
    const files = companionFiles();
    const zipped = zipSync(Object.fromEntries(Object.entries(files).map(([name, content]) => [name, strToU8(content)])));
    downloadBlob(new Blob([zipped as unknown as BlobPart], { type: "application/zip" }), "lenvik-browser-companion-mv3.zip");
  };
  const exportWorkspace = async () => {
    try {
      const data = await exportWorkspaceData();
      downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }), "lenvik-workspace-export.json");
      setFileMessage("Workspace JSON export created. Provider credentials are excluded.");
    } catch (error) { setFileMessage(error instanceof Error ? error.message : String(error)); }
  };
  const importWorkspace = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const data = JSON.parse(await file.text()) as unknown;
      const count = await importWorkspaceData(data);
      setFileMessage("Imported " + count + " local records. Reloading the workspace.");
      window.setTimeout(() => window.location.reload(), 500);
    } catch (error) { setFileMessage("Import refused: " + (error instanceof Error ? error.message : String(error))); }
  };
  return (
    <section className="workspace-content">
      <div className="workspace-section-heading"><div><span>06 / CONNECTORS AND DATA</span><h2>Connect real services</h2><p>Configure a destination, review the exact request, then send an actual test. Credentials and payloads are not saved by this screen.</p></div><span className="local-pill"><ShieldCheck size={13}/> No server-side storage</span></div>
      <div className="stat-grid">
        <div><b>{telemetry.runs}</b><span>Real pipeline runs</span></div>
        <div><b>{telemetry.preventedBadRecords}</b><span>Bad records blocked</span></div>
        <div><b>{Object.entries(telemetry.valuesByCurrency).map(([currency, value]) => currency === "Unspecified" ? value.toFixed(2) : currency + " " + value.toFixed(2)).join(" | ") || "0.00"}</b><span>Potential error value blocked</span></div>
      </div>
      <p className="field-note">Lenvik prevented {telemetry.preventedBadRecords} bad records across {telemetry.runs} recorded runs. Only blocked records with a failed deterministic check contribute to this counter. Amounts are input values, not independently verified losses.</p>
      <div className="workspace-config-card">
        <div className="config-card-title"><Webhook size={17}/><div><strong>Outbound connector templates</strong><span>Each request leaves this browser through the edge relay</span></div></div>
        <label className="field-label" htmlFor="connector-type">Connector</label>
        <select id="connector-type" value={selected} onChange={event => setSelected(event.target.value as ConnectorId)}>{connectorTemplates.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
        <p className="field-note">{template.description} {template.notes}</p>
        <label className="field-label" htmlFor="connector-url">Public HTTPS endpoint</label>
        <input id="connector-url" type="url" value={url} onChange={event => setUrl(event.target.value)} placeholder={template.urlHint}/>
        <div className="workspace-two-col">
          <div><label className="field-label" htmlFor="connector-headers">Request headers as JSON</label><textarea id="connector-headers" rows={7} value={headersText} onChange={event => setHeadersText(event.target.value)} spellCheck={false}/></div>
          <div><label className="field-label" htmlFor="connector-body">Request body as JSON</label><textarea id="connector-body" rows={7} value={bodyText} onChange={event => setBodyText(event.target.value)} spellCheck={false}/></div>
        </div>
        <button className="automation-primary compact" type="button" onClick={() => void sendTest()} disabled={busy || !url.trim()}>{busy ? <Loader2 className="spin" size={15}/> : <Activity size={15}/>} Send Test Ping</button>
        {result && <pre className="terminal">{result}</pre>}
      </div>
      <div className="workspace-two-col">
        <div className="workspace-config-card">
          <div className="config-card-title"><Download size={17}/><div><strong>Browser companion starter pack</strong><span>Manifest V3 with a visible table capture action</span></div></div>
          <p className="field-note">Downloads manifest.json, service-worker.js, content.js, and a setup note. The extension reads the first HTML table on the active tab and copies rows to your clipboard. Inspect the source before loading it.</p>
          <button className="automation-secondary" type="button" onClick={downloadCompanion}><ArrowDownToLine size={15}/> Download starter ZIP</button>
        </div>
        <div className="workspace-config-card">
          <div className="config-card-title"><Activity size={17}/><div><strong>Local inference status</strong><span>Browser capability check only</span></div></div>
          <p className="field-note">{webgpu} Transformers.js model weights are not bundled in this release.</p>
        </div>
      </div>
      <div className="workspace-config-card">
        <div className="config-card-title"><ArrowUpFromLine size={17}/><div><strong>Full workspace JSON backup</strong><span>Automations, runs, approvals, freight receipts, trusted vendors, and telemetry</span></div></div>
        <div className="connection-actions"><button className="automation-secondary" type="button" onClick={() => void exportWorkspace()}><Download size={14}/> Export workspace</button><label className="automation-secondary file-button" htmlFor="workspace-import"><ArrowUpFromLine size={14}/> Import JSON<input id="workspace-import" type="file" accept=".json,application/json" onChange={importWorkspace}/></label></div>
        {fileMessage && <p className="connection-result" role="status">{fileMessage}</p>}
        <p className="field-note">Import merges valid records by ID. It does not import model API keys or overwrite records with the same ID.</p>
      </div>
    </section>
  );
}
