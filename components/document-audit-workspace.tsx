'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import Link from 'next/link';
import {
  AlertCircle, ArrowRight, CheckCircle2, ClipboardCopy, Download, FileImage, FileSpreadsheet,
  FileText, FileUp, History, Loader2, Search, ShieldCheck, Upload, X
} from 'lucide-react';
import * as XLSX from 'xlsx';
import dynamic from 'next/dynamic';
import type { EntityMemory } from '@/lib/engine/types';
import { getRecords, putRecord } from '@/lib/storage/db';
import {
  auditIncoming, disputeMessage, money, parseLooseNumber, parseSpreadsheetRows, parseTextDocument,
  type AuditDocument, type AuditLineItem, type AuditStatus
} from '@/lib/engine/document-reconciliation';

const AdvancedWorkspace = dynamic(() => import('@/components/advanced-developer-tools'), { ssr: false });

type AuditBatch = {
  id: string;
  createdAt: number;
  sourceFiles: string[];
  recordIds: string[];
  documentCount: number;
  approvedCount: number;
  flaggedCount: number;
  moneyDisputed: number;
};

type AuditSource = {
  id: string;
  name: string;
  mimeType: string;
  blob: Blob;
  createdAt: number;
};

type SavedExport = {
  id: string;
  batchId: string;
  fileName: string;
  format: 'xlsx' | 'csv';
  createdAt: number;
  blob: Blob;
};

type ProgressState = { file: string; message: string; percent: number };

const CURRENCY_CODES = ['UNK', 'MYR', 'USD', 'SGD', 'EUR', 'GBP', 'AUD', 'CAD'];
const MAX_FILE_BYTES = 30 * 1024 * 1024;

function formatDate(value: number): string {
  return new Date(value).toLocaleString();
}

function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('The scanned PDF page could not be prepared for text recognition.')), 'image/png');
  });
}

async function readPdfFile(
  file: File,
  batchId: string,
  previewUrl: string,
  updateProgress: (value: ProgressState) => void
): Promise<AuditDocument[]> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
  updateProgress({ file: file.name, message: 'Opening PDF in this browser...', percent: 4 });
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const pages: string[] = [];
  let currentPageNumber = 1;
  let ocrWorker: Awaited<ReturnType<(typeof import('tesseract.js'))['createWorker']>> | null = null;
  try {
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      currentPageNumber = pageNumber;
      updateProgress({ file: file.name, message: 'Reading PDF page ' + pageNumber + ' of ' + pdf.numPages + '...', percent: Math.round((pageNumber - 1) / pdf.numPages * 100) });
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      const textRows = new Map<number, string[]>();
      for (const item of content.items) {
        if (!('str' in item) || !item.str.trim()) continue;
        const y = Math.round(item.transform[5]);
        const current = textRows.get(y) ?? [];
        current.push(item.str.trim());
        textRows.set(y, current);
      }
      const text = [...textRows.entries()].sort((a, b) => b[0] - a[0]).map(([, words]) => words.join(' ')).join('\n');
      if (text.trim().length > 12) {
        pages.push('PAGE ' + pageNumber + '\n' + text);
      } else {
        updateProgress({ file: file.name, message: 'No text layer on page ' + pageNumber + '. Reading the page image...', percent: Math.round((pageNumber - 1) / pdf.numPages * 100) });
        if (!ocrWorker) {
          const tesseract = await import('tesseract.js');
          ocrWorker = await tesseract.createWorker('eng', 1, {
            logger: message => updateProgress({
              file: file.name,
              message: 'Reading scanned PDF page ' + currentPageNumber + '... ' + Math.round((message.progress ?? 0) * 100) + '%',
              percent: Math.round(((currentPageNumber - 1) + (message.progress ?? 0)) / pdf.numPages * 100)
            })
          });
        }
        const viewport = page.getViewport({ scale: 1.6 });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Canvas is unavailable for scanned PDF recognition.');
        await page.render({ canvasContext: context, viewport }).promise;
        const imageBlob = await canvasToBlob(canvas);
        const result = await ocrWorker.recognize(imageBlob);
        pages.push('PAGE ' + pageNumber + '\n' + result.data.text);
        canvas.width = 0;
        canvas.height = 0;
      }
      updateProgress({ file: file.name, message: 'Read PDF page ' + pageNumber + ' of ' + pdf.numPages, percent: Math.round(pageNumber / pdf.numPages * 100) });
    }
  } finally {
    if (ocrWorker) await ocrWorker.terminate();
    await pdf.destroy();
  }
  const extractedText = pages.join('\n\n');
  return [parseTextDocument({
    text: extractedText,
    sourceFile: file.name,
    sourceKind: 'PDF',
    mimeType: file.type || 'application/pdf',
    batchId,
    previewUrl
  })];
}

async function readImageFile(
  file: File,
  batchId: string,
  previewUrl: string,
  updateProgress: (value: ProgressState) => void
): Promise<AuditDocument[]> {
  const tesseract = await import('tesseract.js');
  updateProgress({ file: file.name, message: 'Preparing receipt photo for reading...', percent: 4 });
  const worker = await tesseract.createWorker('eng', 1, {
    logger: message => updateProgress({
      file: file.name,
      message: 'Reading image... ' + Math.round((message.progress ?? 0) * 100) + '%',
      percent: Math.round((message.progress ?? 0) * 100)
    })
  });
  try {
    const result = await worker.recognize(file);
    updateProgress({ file: file.name, message: 'Image text recognition complete', percent: 100 });
    return [parseTextDocument({
      text: result.data.text,
      sourceFile: file.name,
      sourceKind: 'Image',
      mimeType: file.type,
      batchId,
      previewUrl
    })];
  } finally {
    await worker.terminate();
  }
}

async function readSpreadsheetFile(
  file: File,
  batchId: string,
  previewUrl: string,
  updateProgress: (value: ProgressState) => void
): Promise<AuditDocument[]> {
  updateProgress({ file: file.name, message: 'Reading spreadsheet sheets and rows...', percent: 10 });
  const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true, raw: false });
  const results: AuditDocument[] = [];
  let rowsRead = 0;
  const totalSheets = workbook.SheetNames.length;
  for (let sheetIndex = 0; sheetIndex < totalSheets; sheetIndex += 1) {
    const sheetName = workbook.SheetNames[sheetIndex];
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '', raw: false });
    rowsRead += rows.length;
    results.push(...parseSpreadsheetRows({
      rows,
      sourceFile: file.name,
      batchId,
      sheetName,
      previewUrl
    }));
    updateProgress({
      file: file.name,
      message: 'Read ' + rowsRead + ' rows from sheet ' + (sheetIndex + 1) + ' of ' + totalSheets,
      percent: Math.round((sheetIndex + 1) / Math.max(1, totalSheets) * 100)
    });
  }
  if (!results.length) throw new Error('No data rows were found. Check that the first row contains column headings.');
  return results;
}

function isSpreadsheet(file: File): boolean {
  return /\.(xlsx|xls|csv)$/i.test(file.name) || /spreadsheet|excel|csv/i.test(file.type);
}

function isPdf(file: File): boolean {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
}

function isImage(file: File): boolean {
  return ['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || /\.(png|jpe?g|webp)$/i.test(file.name);
}

function documentLabel(doc: AuditDocument): string {
  return doc.documentId || doc.sourceFile + ' (reference not detected)';
}

function recordForStorage(doc: AuditDocument): AuditDocument {
  const { previewUrl: _previewUrl, ...stored } = doc;
  return stored as AuditDocument;
}

function lineItemAmount(items: AuditLineItem[]): number {
  return items.reduce((sum, item) => sum + (Number.isFinite(item.amount) ? item.amount : 0), 0);
}

function makeSamplePdf(): Blob {
  const textLines = [
    'SUPPLIER INVOICE',
    'Vendor: Northstar Supply',
    'Invoice Number: INV-SAMPLE-2048',
    'PO Number: PO-SAMPLE-2048',
    'Date: 31 Dec 2026',
    'Tax ID: MY123456789',
    'Currency: USD',
    'Widget A 2 250.00 500.00',
    'Widget B 1 700.00 700.00',
    'Subtotal: 1200.00',
    'Tax: 40.00',
    'Grand Total: 1420.00',
    'Declared Weight: 1250 kg'
  ];
  const commands = ['BT', '/F1 15 Tf', '50 744 Td', '(' + textLines[0] + ') Tj', '/F1 10 Tf'];
  for (let index = 1; index < textLines.length; index += 1) {
    commands.push('0 -28 Td');
    commands.push('(' + textLines[index].replace(/[()\\]/g, '') + ') Tj');
  }
  commands.push('ET');
  const stream = commands.join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream'
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(pdf.length);
    pdf += (index + 1) + ' 0 obj\n' + object + '\nendobj\n';
  });
  const xrefOffset = pdf.length;
  pdf += 'xref\n0 6\n0000000000 65535 f \n';
  for (let index = 1; index <= 5; index += 1) {
    pdf += String(offsets[index]).padStart(10, '0') + ' 00000 n \n';
  }
  pdf += 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xrefOffset + '\n%%EOF';
  return new Blob([pdf], { type: 'application/pdf' });
}

const REPORT_COLUMNS = ['Document Type', 'Document ID', 'Reference / PO', 'Date', 'Vendor', 'Tax / Registration ID', 'Currency', 'Line Items', 'Line Items Total', 'Subtotal', 'Tax', 'Grand Total', 'Quantity', 'Declared Weight (kg)', 'Status', 'Discrepancy Reason', 'Money Disputed', 'Source File'];

const SAMPLE_CSV = [
  'Document Type,Document Number,Reference / PO,Date,Vendor,Tax ID,Currency,Item,Quantity,Unit Price,Line Amount,Subtotal,Tax,Grand Total,Declared Weight (kg),Total Quantity',
  'Invoice,INV-SAMPLE-2048,PO-SAMPLE-2048,2026-12-31,Northstar Supply,MY123456789,USD,Widget A,2,250.00,500.00,1200.00,40.00,1420.00,1250,3',
  'Invoice,INV-SAMPLE-2048,PO-SAMPLE-2048,2026-12-31,Northstar Supply,MY123456789,USD,Widget B,1,700.00,700.00,1200.00,40.00,1420.00,1250,3',
  'Purchase Order,PO-SAMPLE-2048,PO-SAMPLE-2048,2026-12-30,Northstar Supply,MY123456789,USD,Ordered goods,3,400.00,1200.00,1200.00,40.00,1240.00,,3',
  'Packing List,PL-SAMPLE-2048,PO-SAMPLE-2048,2026-12-30,Northstar Supply,MY123456789,USD,Shipment,3,0,0,,,,1180,3'
].join('\n');

function sampleDownload(format: 'pdf' | 'csv') {
  if (format === 'csv') {
    downloadBlob(new Blob([SAMPLE_CSV], { type: 'text/csv;charset=utf-8' }), 'sample-messy-invoice-and-shipping.csv');
  } else {
    downloadBlob(makeSamplePdf(), 'sample-messy-invoice.pdf');
  }
}

export default function DocumentAuditWorkspace() {
  const [tab, setTab] = useState<'audit' | 'review' | 'history'>('audit');
  const [documents, setDocuments] = useState<AuditDocument[]>([]);
  const [batches, setBatches] = useState<AuditBatch[]>([]);
  const [exports, setExports] = useState<SavedExport[]>([]);
  const [vendors, setVendors] = useState<EntityMemory[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [activeBatchId, setActiveBatchId] = useState('');
  const [pasteText, setPasteText] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState<ProgressState | null>(null);
  const [fileErrors, setFileErrors] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [message, setMessage] = useState('');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [loadingArchive, setLoadingArchive] = useState(true);
  const inputRef = useRef<HTMLInputElement>(null);
  const previewUrlsRef = useRef<Set<string>>(new Set());
  const editVersionRef = useRef(0);

  const reloadArchive = useCallback(async () => {
    setLoadingArchive(true);
    try {
      const [storedDocuments, storedBatches, storedExports, storedVendors, storedSources] = await Promise.all([
        getRecords<AuditDocument>('auditRecords'),
        getRecords<AuditBatch>('auditBatches'),
        getRecords<SavedExport>('auditExports'),
        getRecords<EntityMemory>('memory'),
        getRecords<AuditSource>('auditSources')
      ]);
      previewUrlsRef.current.forEach(url => URL.revokeObjectURL(url));
      previewUrlsRef.current.clear();
      const sourceMap = new Map(storedSources.map(source => [source.id, source] as const));
      const previewBySource = new Map<string, string>();
      const hydratedDocuments = storedDocuments.map(item => {
        const source = item.sourceId ? sourceMap.get(item.sourceId) : undefined;
        if (!source || !item.sourceId) return item;
        let previewUrl = previewBySource.get(item.sourceId);
        if (!previewUrl) {
          previewUrl = URL.createObjectURL(source.blob);
          previewBySource.set(item.sourceId, previewUrl);
          previewUrlsRef.current.add(previewUrl);
        }
        return { ...item, previewUrl };
      });
      setDocuments(hydratedDocuments.sort((a, b) => b.processedAt - a.processedAt));
      setBatches(storedBatches.sort((a, b) => b.createdAt - a.createdAt));
      setExports(storedExports.sort((a, b) => b.createdAt - a.createdAt));
      setVendors(storedVendors);
    } catch (error) {
      setMessage('Local archive could not be opened: ' + (error instanceof Error ? error.message : String(error)));
    } finally {
      setLoadingArchive(false);
    }
  }, []);

  useEffect(() => {
    void reloadArchive();
    if (window.location.hash === '#dropzone') {
      window.setTimeout(() => document.getElementById('dropzone')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 180);
    }
    return () => {
      previewUrlsRef.current.forEach(url => URL.revokeObjectURL(url));
      previewUrlsRef.current.clear();
    };
  }, [reloadArchive]);

  const selected = useMemo(() => documents.find(item => item.id === selectedId) ?? null, [documents, selectedId]);
  const activeBatch = useMemo(() => batches.find(item => item.id === activeBatchId) ?? null, [batches, activeBatchId]);
  const activeRecords = useMemo(
    () => activeBatchId ? documents.filter(item => item.batchId === activeBatchId) : [],
    [documents, activeBatchId]
  );
  const reviewRecords = useMemo(() => documents.filter(item => item.status === 'review'), [documents]);
  const approvedRecords = useMemo(() => activeRecords.filter(item => item.status === 'approved' || (item.status === 'approved_by_user' && item.reasons.length === 0)), [activeRecords]);
  const exceptionRecords = useMemo(() => activeRecords.filter(item => item.reasons.length > 0 || item.status === 'review' || item.status === 'rejected'), [activeRecords]);
  const disputedByCurrency = useMemo(() => activeRecords.reduce<Record<string, number>>((totals, item) => {
    if (item.discrepancyAmount > 0) totals[item.currency] = (totals[item.currency] ?? 0) + item.discrepancyAmount;
    return totals;
  }, {}), [activeRecords]);
  const totalDisputedLabel = Object.entries(disputedByCurrency).length
    ? Object.entries(disputedByCurrency).map(([currency, amount]) => money(amount, currency)).join(' + ')
    : money(0, activeRecords[0]?.currency ?? 'USD');
  const totalChecked = documents.length;

  const setProgressState = (value: ProgressState) => setProgress(value);

  const persistDocuments = async (items: AuditDocument[]) => {
    await Promise.all(items.map(item => putRecord('auditRecords', recordForStorage(item))));
  };

  const hydrateSourcePreviews = (records: AuditDocument[], sources: AuditSource[]): AuditDocument[] => {
    const sourceMap = new Map(sources.map(source => [source.id, source] as const));
    const previewBySource = new Map<string, string>();
    return records.map(item => {
      const source = item.sourceId ? sourceMap.get(item.sourceId) : undefined;
      if (!source || !item.sourceId) return item;
      let previewUrl = previewBySource.get(item.sourceId);
      if (!previewUrl) {
        previewUrl = URL.createObjectURL(source.blob);
        previewBySource.set(item.sourceId, previewUrl);
        previewUrlsRef.current.add(previewUrl);
      }
      return { ...item, previewUrl };
    });
  };

  const processDrafts = async (drafts: AuditDocument[], fileNames: string[], sources: AuditSource[] = []) => {
    if (!drafts.length) {
      setMessage('No usable documents or data rows were found in those files.');
      return;
    }
    const stored = await getRecords<AuditDocument>('auditRecords');
    const audited = await auditIncoming(drafts, stored);
    await Promise.all(sources.map(source => putRecord('auditSources', source)));
    const batch: AuditBatch = {
      id: drafts[0].batchId,
      createdAt: Date.now(),
      sourceFiles: fileNames,
      recordIds: audited.map(item => item.id),
      documentCount: audited.length,
      approvedCount: audited.filter(item => item.status === 'approved').length,
      flaggedCount: audited.filter(item => item.status === 'review').length,
      moneyDisputed: Number(audited.reduce((sum, item) => sum + item.discrepancyAmount, 0).toFixed(2))
    };
    await persistDocuments(audited);
    await putRecord('auditBatches', batch);
    const [allDocuments, allBatches, allSources] = await Promise.all([
      getRecords<AuditDocument>('auditRecords'),
      getRecords<AuditBatch>('auditBatches'),
      getRecords<AuditSource>('auditSources')
    ]);
    previewUrlsRef.current.forEach(url => URL.revokeObjectURL(url));
    previewUrlsRef.current.clear();
    setDocuments(hydrateSourcePreviews(allDocuments, allSources).sort((a, b) => b.processedAt - a.processedAt));
    setBatches(allBatches.sort((a, b) => b.createdAt - a.createdAt));
    setActiveBatchId(batch.id);
    setSelectedId(audited[0].id);
    setTab('audit');
    setMessage('Checked ' + audited.length + ' records from ' + fileNames.length + ' file or text source(s). ' + batch.flaggedCount + ' need review.');
  };

  const processFiles = async (files: File[]) => {
    if (!files.length) return;
    setProcessing(true);
    setFileErrors([]);
    setMessage('');
    setProgress({ file: '', message: 'Preparing files...', percent: 0 });
    const batchId = crypto.randomUUID();
    const drafts: AuditDocument[] = [];
    const sources: AuditSource[] = [];
    const names: string[] = [];
    const errors: string[] = [];
    try {
      for (const file of files) {
        names.push(file.name);
        if (file.size > MAX_FILE_BYTES) {
          errors.push(file.name + ': file is larger than the 30 MB per-file limit.');
          continue;
        }
        const previewUrl = '';
        const sourceId = crypto.randomUUID();
        try {
          let parsed: AuditDocument[];
          if (isPdf(file)) {
            parsed = await readPdfFile(file, batchId, previewUrl, setProgressState);
          } else if (isImage(file)) {
            parsed = await readImageFile(file, batchId, previewUrl, setProgressState);
          } else if (isSpreadsheet(file)) {
            parsed = await readSpreadsheetFile(file, batchId, previewUrl, setProgressState);
          } else {
            const text = await file.text();
            parsed = [parseTextDocument({
              text, sourceFile: file.name, sourceKind: 'Text', mimeType: file.type || 'text/plain',
              batchId, previewUrl
            })];
          }
          drafts.push(...parsed.map(item => ({ ...item, sourceId })));
          sources.push({ id: sourceId, name: file.name, mimeType: file.type || '', blob: file, createdAt: Date.now() });
        } catch (error) {
          errors.push(file.name + ': ' + (error instanceof Error ? error.message : String(error)));
        }
      }
      setFileErrors(errors);
      await processDrafts(drafts, names.filter(name => !errors.some(error => error.startsWith(name + ':'))), sources);
    } catch (error) {
      setMessage('Document processing stopped: ' + (error instanceof Error ? error.message : String(error)));
    } finally {
      setProgress(null);
      setProcessing(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const handleFileInput = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    void processFiles(files);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragOver(false);
    void processFiles(Array.from(event.dataTransfer.files));
  };

  const processPaste = async () => {
    if (!pasteText.trim()) return;
    setProcessing(true);
    setFileErrors([]);
    setProgress({ file: 'Pasted text', message: 'Reading pasted supplier or order text...', percent: 35 });
    try {
      const batchId = crypto.randomUUID();
      const draft = parseTextDocument({
        text: pasteText,
        sourceFile: 'pasted-message-' + new Date().toISOString().slice(0, 10) + '.txt',
        sourceKind: 'Text',
        mimeType: 'text/plain',
        batchId
      });
      await processDrafts([draft], [draft.sourceFile]);
      setPasteText('');
    } catch (error) {
      setMessage('Pasted text could not be checked: ' + (error instanceof Error ? error.message : String(error)));
    } finally {
      setProgress(null);
      setProcessing(false);
    }
  };

  const recheckBatch = async (batchId: string, changed: AuditDocument) => {
    const version = ++editVersionRef.current;
    const sameBatch = documents.filter(item => item.batchId === batchId && item.id !== changed.id);
    const incoming = [...sameBatch, changed];
    const history = documents.filter(item => item.batchId !== batchId);
    const assessed = await auditIncoming(incoming, history);
    if (version !== editVersionRef.current) return;
    await persistDocuments(assessed);
    setDocuments(previous => previous.map(item => {
      const next = assessed.find(checked => checked.id === item.id);
      return next ?? item;
    }));
    const batch = batches.find(item => item.id === batchId);
    if (batch) {
      const updatedBatch: AuditBatch = {
        ...batch,
        approvedCount: assessed.filter(item => item.status === 'approved').length,
        flaggedCount: assessed.filter(item => item.status === 'review').length,
        moneyDisputed: Number(assessed.reduce((sum, item) => sum + item.discrepancyAmount, 0).toFixed(2))
      };
      await putRecord('auditBatches', updatedBatch);
      setBatches(previous => previous.map(item => item.id === batchId ? updatedBatch : item));
    }
  };

  const updateSelected = (patch: Partial<AuditDocument>) => {
    if (!selected) return;
    const changed = { ...selected, ...patch, status: 'review' as AuditStatus, decisionNote: undefined };
    setDocuments(previous => previous.map(item => item.id === changed.id ? changed : item));
    void recheckBatch(changed.batchId, changed);
  };

  const updateLineItem = (lineId: string, patch: Partial<AuditLineItem>) => {
    if (!selected) return;
    updateSelected({
      lineItems: selected.lineItems.map(item => {
        if (item.id !== lineId) return item;
        const next = { ...item, ...patch };
        if (patch.quantity !== undefined || patch.unitPrice !== undefined) {
          next.amount = next.quantity !== null && next.unitPrice !== null
            ? Number((next.quantity * next.unitPrice).toFixed(2))
            : 0;
        }
        return next;
      })
    });
  };

  const addLineItem = () => {
    if (!selected) return;
    updateSelected({
      lineItems: [...selected.lineItems, { id: crypto.randomUUID(), description: 'New line item', quantity: 1, unitPrice: 0, amount: 0 }]
    });
  };

  const removeLineItem = (lineId: string) => {
    if (!selected) return;
    updateSelected({ lineItems: selected.lineItems.filter(item => item.id !== lineId) });
  };

  const decideRecord = async (record: AuditDocument, decision: 'approved_by_user' | 'rejected') => {
    const updated: AuditDocument = {
      ...record,
      status: decision,
      decisionNote: decision === 'approved_by_user' ? 'Approved by a human reviewer.' : 'Rejected by a human reviewer.'
    };
    await putRecord('auditRecords', recordForStorage(updated));
    setDocuments(previous => previous.map(item => item.id === record.id ? updated : item));
    setMessage(decision === 'approved_by_user'
      ? documentLabel(record) + ' was approved by the human reviewer. The original findings remain in the audit trail.'
      : documentLabel(record) + ' was rejected and retained in the audit archive.');
  };

  const openFix = (record: AuditDocument) => {
    setSelectedId(record.id);
    setActiveBatchId(record.batchId);
    setTab('audit');
    window.setTimeout(() => document.getElementById('document-inspector')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
  };

  const setVendorFlag = async (vendor: string, flagged: boolean) => {
    const existing = vendors.find(item => item.entity.toLowerCase() === vendor.toLowerCase());
    const updated: EntityMemory = {
      id: existing?.id ?? vendor.toLowerCase(),
      entity: vendor,
      flagged,
      trustScore: flagged ? Math.min(existing?.trustScore ?? 70, 25) : Math.max(existing?.trustScore ?? 70, 80),
      updatedAt: Date.now(),
      dailySpend: existing?.dailySpend ?? {}
    };
    await putRecord('memory', updated);
    setVendors(previous => [updated, ...previous.filter(item => item.id !== updated.id)]);
    setMessage(vendor + (flagged ? ' was marked for vendor review.' : ' was marked as trusted in this browser.'));
  };

  const createReportRows = (items: AuditDocument[]) => items.map(item => ({
    'Document Type': item.documentType,
    'Document ID': item.documentId,
    'Reference / PO': item.referenceId,
    Date: item.date,
    Vendor: item.vendor,
    'Tax / Registration ID': item.taxId,
    Currency: item.currency,
    'Line Items': item.lineItems.map(line => line.description + ': ' + line.amount.toFixed(2)).join(' | '),
    'Line Items Total': Number(lineItemAmount(item.lineItems).toFixed(2)),
    Subtotal: item.subtotal,
    Tax: item.tax,
    'Grand Total': item.grandTotal,
    Quantity: item.quantity,
    'Declared Weight (kg)': item.declaredWeight,
    Status: item.status,
    'Discrepancy Reason': item.reasons.join(' | '),
    'Money Disputed': item.discrepancyAmount,
    'Source File': item.sourceFile
  }));

  const downloadExcel = async () => {
    if (!activeBatch || !activeRecords.length) return;
    const summary = [
      ['Lenvik Audit Summary', 'Value'],
      ['Files checked', activeBatch.sourceFiles.length],
      ['Documents / rows checked', activeRecords.length],
      ['Clean Approved', approvedRecords.length],
      ['Flagged Errors', exceptionRecords.length],
      ['Human Approved Despite Findings', activeRecords.filter(item => item.status === 'approved_by_user' && item.reasons.length > 0).length],
      ['Total Money Disputed', Object.entries(disputedByCurrency).length ? Object.entries(disputedByCurrency).map(([currency, amount]) => money(amount, currency)).join(' + ') : '0.00 (no monetary difference recorded)'],
      ...Object.entries(disputedByCurrency).map(([currency, amount]) => ['Money Disputed (' + currency + ')', Number(amount.toFixed(2))]),
      ['Currency note', 'Amounts remain separated by their original document currency.'],
      ['Generated at', new Date().toISOString()]
    ];
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(summary), 'Audit Summary');
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(createReportRows(approvedRecords), { header: REPORT_COLUMNS }), 'Approved Ready to Pay');
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(createReportRows(exceptionRecords), { header: REPORT_COLUMNS }), 'Flagged Exceptions');
    const bytes = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
    const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const fileName = 'lenvik-audit-' + new Date().toISOString().replace(/[:.]/g, '-') + '.xlsx';
    downloadBlob(blob, fileName);
    const saved: SavedExport = { id: crypto.randomUUID(), batchId: activeBatch.id, fileName, format: 'xlsx', createdAt: Date.now(), blob };
    await putRecord('auditExports', saved);
    setExports(previous => [saved, ...previous]);
    setMessage('Excel report created from ' + activeRecords.length + ' checked records and saved in this browser history.');
  };

  const downloadCsv = async () => {
    if (!activeBatch) return;
    const sheet = XLSX.utils.json_to_sheet(createReportRows(approvedRecords), { header: REPORT_COLUMNS });
    const csv = XLSX.utils.sheet_to_csv(sheet);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const fileName = 'lenvik-approved-' + new Date().toISOString().replace(/[:.]/g, '-') + '.csv';
    downloadBlob(blob, fileName);
    const saved: SavedExport = { id: crypto.randomUUID(), batchId: activeBatch.id, fileName, format: 'csv', createdAt: Date.now(), blob };
    await putRecord('auditExports', saved);
    setExports(previous => [saved, ...previous]);
    setMessage('Clean CSV created from ' + approvedRecords.length + ' approved records and saved in this browser history.');
  };

  const copyDispute = async (record: AuditDocument) => {
    const related = documents.filter(item => record.matchedDocumentIds.includes(item.id));
    const draft = disputeMessage(record, related);
    try {
      await navigator.clipboard.writeText(draft);
      setMessage('Supplier dispute message copied. Check the figures and recipient before sending.');
    } catch {
      setMessage('Clipboard permission is unavailable. Select the dispute text below and copy it manually.');
    }
  };

  const filteredDocuments = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return documents;
    return documents.filter(item => [
      item.sourceFile, item.documentId, item.referenceId, item.vendor, item.documentType, item.status, item.reasons.join(' ')
    ].join(' ').toLowerCase().includes(query));
  }, [documents, search]);

  const archiveVendors = useMemo(() => {
    const names = [...new Set(documents.map(item => item.vendor).filter(Boolean))];
    return names.map(name => {
      const entries = documents.filter(item => item.vendor.toLowerCase() === name.toLowerCase());
      const trust = vendors.find(item => item.entity.toLowerCase() === name.toLowerCase());
      return { name, count: entries.length, flaggedCount: entries.filter(item => item.reasons.length > 0 || item.status === 'rejected').length, known: Boolean(trust), flagged: trust?.flagged ?? false };
    }).sort((a, b) => b.count - a.count);
  }, [documents, vendors]);

  const filteredBatches = useMemo(() => {
    const query = search.trim().toLowerCase();
    return query ? batches.filter(item => item.sourceFiles.join(' ').toLowerCase().includes(query)) : batches;
  }, [batches, search]);
  const filteredExports = useMemo(() => {
    const query = search.trim().toLowerCase();
    return query ? exports.filter(item => item.fileName.toLowerCase().includes(query) || item.format.includes(query)) : exports;
  }, [exports, search]);
  const filteredArchiveVendors = useMemo(() => {
    const query = search.trim().toLowerCase();
    return query ? archiveVendors.filter(item => item.name.toLowerCase().includes(query)) : archiveVendors;
  }, [archiveVendors, search]);

  const openSavedExport = (item: SavedExport) => {
    if (!(item.blob instanceof Blob)) {
      setMessage('This saved export is unavailable in this browser. Generate a new report from its audit batch.');
      return;
    }
    downloadBlob(item.blob, item.fileName);
  };

  return <div className="real-audit-app">
    <header className="real-audit-topbar">
      <Link href="/" className="real-audit-brand">lenvik<span>.</span></Link>
      <div className="real-audit-status"><span className="real-audit-live-dot" /> PRIVATE BROWSER CHECKS <span className="real-audit-separator">|</span> {totalChecked} records in this browser</div>
      <Link href="/" className="real-audit-home">Home</Link>
    </header>
    <main className="real-audit-content">
      <section className="real-audit-intro">
        <div><div className="real-audit-eyebrow">DOCUMENT RECONCILIATION</div><h1>Check the paperwork before you pay.</h1><p>Drop the files you already receive. Lenvik reads the documents in this browser, compares the numbers it can detect, and keeps the original findings beside every edit.</p></div>
        <div className="real-audit-stat"><strong>{totalChecked}</strong><span>records checked<br/>in this browser</span></div>
      </section>

      <nav className="real-audit-tabs" aria-label="Main workspace">
        <button className={tab === 'audit' ? 'active' : ''} onClick={() => setTab('audit')}><FileUp size={15}/> Audit Documents</button>
        <button className={tab === 'review' ? 'active' : ''} onClick={() => setTab('review')}><ShieldCheck size={15}/> Needs Review <b>{reviewRecords.length}</b></button>
        <button className={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}><History size={15}/> History &amp; Vendors</button>
      </nav>

      {message && <div className="real-audit-message" role="status"><span>{message}</span><button onClick={() => setMessage('')} aria-label="Dismiss message"><X size={15}/></button></div>}

      {tab === 'audit' && <>
        <section className="real-audit-drop-panel" id="dropzone">
          <div className="real-audit-section-heading"><div><div className="real-audit-eyebrow">STEP 1 · REAL FILES IN</div><h2>Drop your actual work files here.</h2><p>Choose several files at once, or paste the message you received. Files are read in your browser and are not uploaded to Lenvik servers.</p></div><div className="real-audit-filetypes"><span><FileText size={14}/> PDF</span><span><FileImage size={14}/> Photos</span><span><FileSpreadsheet size={14}/> Excel / CSV</span></div></div>
          <div
            className={dragOver ? 'real-audit-dropzone dragover' : 'real-audit-dropzone'}
            onDragOver={event => { event.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={handleDrop}
            onClick={() => inputRef.current?.click()}
            onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') inputRef.current?.click(); }}
            role="button"
            tabIndex={0}
            aria-label="Choose or drop multiple documents"
          >
            <div className="real-audit-upload-icon"><Upload size={24}/></div>
            <strong>Drop multiple PDFs, photos, spreadsheets, or text files</strong>
            <span>PDF · PNG · JPG · JPEG · WEBP · XLSX · XLS · CSV · TXT · EML · JSON · MD</span>
            <button className="real-audit-choose" type="button" onClick={event => { event.stopPropagation(); inputRef.current?.click(); }}>Choose files</button>
            <input ref={inputRef} type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.xls,.csv,.txt,.eml,.json,.md,image/png,image/jpeg,image/webp,application/pdf" onChange={handleFileInput} />
          </div>
          <div className="real-audit-sample-links"><span>Need a test file?</span><button onClick={() => sampleDownload('pdf')}>Download sample messy invoice PDF</button><span>/</span><button onClick={() => sampleDownload('csv')}>Download sample messy invoice CSV (includes PO and packing list)</button></div>
          <div className="real-audit-paste">
            <label htmlFor="paste-records">Or paste a supplier quote, WhatsApp message, email, or bank transfer note</label>
            <textarea id="paste-records" value={pasteText} onChange={event => setPasteText(event.target.value)} placeholder={'Supplier: Northstar Supply\nInvoice Number: INV-2048\nPO Number: PO-2048\nSubtotal: 1200.00\nTax: 40.00\nGrand Total: 1420.00'} rows={5}/>
            <div><button className="real-audit-primary" disabled={!pasteText.trim() || processing} onClick={() => void processPaste()}>Check pasted text <ArrowRight size={15}/></button><span>Paste first, then check. No account connection required.</span></div>
          </div>
          {processing && progress && <div className="real-audit-progress" role="status"><div className="real-audit-progress-copy"><span><Loader2 size={14} className="spin"/> {progress.message}</span><b>{progress.percent}%</b></div><div className="real-audit-progress-track"><span style={{ width: progress.percent + '%' }}/></div>{progress.file && <small>{progress.file}</small>}</div>}
          {fileErrors.length > 0 && <div className="real-audit-errors">{fileErrors.map(error => <p key={error}><AlertCircle size={14}/>{error}</p>)}</div>}
        </section>

        <section className="real-audit-results" id="document-inspector">
          <div className="real-audit-section-heading"><div><div className="real-audit-eyebrow">STEP 2 · EXTRACT AND VERIFY</div><h2>Side-by-side document inspector</h2><p>Click any record to view its source and correct the extracted values. Math checks refresh as you edit.</p></div>{activeBatch && <div className="real-audit-batch-chip">{activeBatch.documentCount} records in latest batch</div>}</div>
          {activeRecords.length === 0 ? <div className="real-audit-empty"><FileText size={25}/><strong>Your audit results will appear here.</strong><span>Upload a real file or paste a document above. You can begin with the sample file links.</span></div> : <>
            <div className="real-audit-batch-summary">
              <div><small>Checked</small><strong>{activeRecords.length}</strong></div>
              <div><small>Clean</small><strong className="real-audit-green">{approvedRecords.length}</strong></div>
              <div><small>Needs review</small><strong className="real-audit-red">{exceptionRecords.length}</strong></div>
              <div><small>Money disputed</small><strong>{totalDisputedLabel}</strong></div>
            </div>
            <div className="real-audit-record-strip">
              {activeRecords.map(item => <button key={item.id} className={selectedId === item.id ? 'active' : ''} onClick={() => setSelectedId(item.id)}>
                <span className={item.reasons.length === 0 && (item.status === 'approved' || item.status === 'approved_by_user') ? 'dot-good' : item.status === 'rejected' ? 'dot-rejected' : 'dot-review'} />
                <b>{documentLabel(item)}</b><small>{item.documentType} · {item.sourceFile}</small>
              </button>)}
            </div>
            {selected && <div className="real-audit-inspector">
              <div className="real-audit-original">
                <div className="real-audit-pane-heading"><div><small>ORIGINAL SOURCE</small><strong>{selected.sourceFile}</strong></div><span>{selected.sourceKind}</span></div>
                {selected.previewUrl && selected.sourceKind === 'Image' && <img className="real-audit-image-preview" src={selected.previewUrl} alt={'Original uploaded document ' + selected.sourceFile}/>}
                {selected.previewUrl && selected.sourceKind === 'PDF' && <iframe className="real-audit-pdf-preview" src={selected.previewUrl + '#toolbar=0'} title={'Original PDF ' + selected.sourceFile}/>}
                {selected.previewUrl && selected.sourceKind === 'Spreadsheet' && <div className="real-audit-source-hint"><FileSpreadsheet size={22}/><strong>Original spreadsheet loaded</strong><span>{selected.rawText.split('\n').slice(0, 12).join('\n')}</span></div>}
                {!selected.previewUrl && <div className="real-audit-source-text"><pre>{selected.rawText || 'No readable text was extracted from this source.'}</pre></div>}
                {selected.previewUrl && selected.sourceKind === 'Text' && <div className="real-audit-source-text"><pre>{selected.rawText}</pre></div>}
                <div className="real-audit-local-note"><ShieldCheck size={14}/> The source stays in this browser. The extracted text is saved in your local audit history.</div>
              </div>
              <div className="real-audit-fields">
                <div className="real-audit-pane-heading"><div><small>EXTRACTED AND EDITABLE</small><strong>Correct anything Lenvik misread</strong></div><span className={selected.reasons.length === 0 && (selected.status === 'approved' || selected.status === 'approved_by_user') ? 'status-good' : selected.status === 'rejected' ? 'status-rejected' : 'status-review'}>{selected.status.replace('_', ' ')}</span></div>
                <div className="real-audit-edit-grid">
                  <label>Document Type<select value={selected.documentType} onChange={event => updateSelected({ documentType: event.target.value as AuditDocument['documentType'] })}>{['Invoice','Purchase Order','Packing List','Consignment Note / BOL','Receipt','Unknown'].map(value => <option key={value}>{value}</option>)}</select></label>
                  <label>Document / Reference ID<input value={selected.documentId} onChange={event => updateSelected({ documentId: event.target.value })}/></label>
                  <label>Reference / PO Number<input value={selected.referenceId} onChange={event => updateSelected({ referenceId: event.target.value })}/></label>
                  <label>Date<input value={selected.date} onChange={event => updateSelected({ date: event.target.value })} placeholder="YYYY-MM-DD"/></label>
                  <label>Vendor / Customer<input value={selected.vendor} onChange={event => updateSelected({ vendor: event.target.value })}/></label>
                  <label>Tax / Registration ID<input value={selected.taxId} onChange={event => updateSelected({ taxId: event.target.value })}/></label>
                  <label>Currency<select value={selected.currency} onChange={event => updateSelected({ currency: event.target.value })}>{CURRENCY_CODES.map(value => <option key={value} value={value}>{value === 'UNK' ? 'Unknown' : value}</option>)}</select></label>
                  <label>Declared Weight (kg)<input type="number" step="0.01" value={selected.declaredWeight ?? ''} onChange={event => updateSelected({ declaredWeight: parseLooseNumber(event.target.value) })}/></label>
                  <label>Total Quantity<input type="number" step="0.01" value={selected.quantity ?? ''} onChange={event => updateSelected({ quantity: parseLooseNumber(event.target.value) })}/></label>
                  <label>Subtotal<input type="number" step="0.01" value={selected.subtotal ?? ''} onChange={event => updateSelected({ subtotal: parseLooseNumber(event.target.value) })}/></label>
                  <label>Tax / SST / GST<input type="number" step="0.01" value={selected.tax ?? ''} onChange={event => updateSelected({ tax: parseLooseNumber(event.target.value) })}/></label>
                  <label>Grand Total<input type="number" step="0.01" value={selected.grandTotal ?? ''} onChange={event => updateSelected({ grandTotal: parseLooseNumber(event.target.value) })}/></label>
                </div>
                <div className="real-audit-lines-heading"><strong>Line Items</strong><span>Amounts are audited against subtotal</span></div>
                <div className="real-audit-lines">
                  {selected.lineItems.map((item, index) => <div className="real-audit-line-edit" key={item.id}>
                    <label><small>Description</small><input value={item.description} onChange={event => updateLineItem(item.id, { description: event.target.value })}/></label>
                    <label><small>Qty</small><input type="number" step="0.01" value={item.quantity ?? ''} onChange={event => updateLineItem(item.id, { quantity: parseLooseNumber(event.target.value) })}/></label>
                    <label><small>Unit price</small><input type="number" step="0.01" value={item.unitPrice ?? ''} onChange={event => updateLineItem(item.id, { unitPrice: parseLooseNumber(event.target.value) })}/></label>
                    <label><small>Line amount</small><input type="number" step="0.01" value={item.amount} onChange={event => updateLineItem(item.id, { amount: parseLooseNumber(event.target.value) ?? 0 })}/></label>
                    <button className="real-audit-remove-line" title={'Remove line ' + (index + 1)} onClick={() => removeLineItem(item.id)}><X size={14}/></button>
                  </div>)}
                  <button className="real-audit-add-line" onClick={addLineItem}>+ Add a line item</button>
                </div>
                <div className="real-audit-math">
                  <div><span>Line items sum</span><strong>{money(lineItemAmount(selected.lineItems), selected.currency)}</strong></div>
                  <div><span>Subtotal + tax</span><strong>{selected.subtotal !== null && selected.tax !== null ? money(selected.subtotal + selected.tax, selected.currency) : 'Not enough data'}</strong></div>
                  <div><span>Grand total</span><strong>{money(selected.grandTotal, selected.currency)}</strong></div>
                </div>
                <div className="real-audit-findings">
                  <div className="real-audit-findings-head"><strong>{selected.reasons.length ? selected.reasons.length + ' finding(s) to review' : 'No deterministic mismatch detected'}</strong><span className={selected.reasons.length ? 'status-review' : 'status-good'}>{selected.reasons.length ? 'CHECK' : 'CLEAR'}</span></div>
                  {selected.reasons.length ? selected.reasons.map((reason, index) => <p key={index}><AlertCircle size={14}/>{reason}</p>) : <p><CheckCircle2 size={14}/> Required fields and available math checks passed. This is not an external supplier or bank verification.</p>}
                </div>
                <div className="real-audit-action-row">
                  {selected.status === 'review' && <><button className="real-audit-primary" onClick={() => void decideRecord(selected, 'approved_by_user')}>Approve after review</button><button className="real-audit-secondary" onClick={() => void decideRecord(selected, 'rejected')}>Reject</button></>}
                  {selected.reasons.length > 0 && <button className="real-audit-secondary" onClick={() => void copyDispute(selected)}><ClipboardCopy size={14}/> Copy Supplier Dispute</button>}
                </div>
              </div>
            </div>}
          </>}
        </section>

        <section className="real-audit-output" id="audit-output">
          <div className="real-audit-section-heading"><div><div className="real-audit-eyebrow">STEP 3 · REAL REPORT OUT</div><h2>Export a report your team can use.</h2><p>Exports use the records in the latest uploaded batch. Approved records and flagged exceptions are separated into their own sheets.</p></div></div>
          <div className="real-audit-export-actions"><button className="real-audit-primary" disabled={!activeBatch || !activeRecords.length} onClick={() => void downloadExcel()}><FileSpreadsheet size={16}/> Download Audited Excel (.xlsx)</button><button className="real-audit-secondary" disabled={!activeBatch} onClick={() => void downloadCsv()}><Download size={16}/> Download Clean CSV</button></div>
          {activeBatch && <div className="real-audit-export-note">{approvedRecords.length} approved records will appear in the clean import sheet. {exceptionRecords.length} exceptions will be listed separately. All findings remain in your local archive.</div>}
        </section>
      </>}

      {tab === 'review' && <section className="real-audit-archive-panel">
        <div className="real-audit-section-heading"><div><div className="real-audit-eyebrow">HUMAN DECISIONS</div><h2>Needs Review</h2><p>These records were paused by a deterministic rule. Review the original source, fix the extracted values, or record a human decision.</p></div><div className="real-audit-review-count">{reviewRecords.length} pending</div></div>
        {reviewRecords.length === 0 ? <div className="real-audit-empty"><CheckCircle2 size={25}/><strong>No records are waiting for review.</strong><span>New documents with missing fields, math differences, or duplicate references will appear here.</span></div> : reviewRecords.map(record => <article className="real-audit-review-card" key={record.id}>
          <div className="real-audit-review-main"><div className="real-audit-review-title"><strong>{documentLabel(record)}</strong><span>{record.documentType} · {record.sourceFile}</span></div><div className="real-audit-review-meta"><span>{record.vendor || 'Vendor not detected'}</span><b>{money(record.grandTotal, record.currency)}</b></div>{record.reasons.map((reason, index) => <p key={index}><AlertCircle size={13}/>{reason}</p>)}</div>
          <div className="real-audit-review-buttons"><button className="real-audit-secondary" onClick={() => openFix(record)}>Open &amp; Fix</button><button className="real-audit-primary" onClick={() => void decideRecord(record, 'approved_by_user')}>Approve</button><button className="real-audit-secondary" onClick={() => void decideRecord(record, 'rejected')}>Reject</button><button className="real-audit-icon-button" aria-label="Copy supplier dispute" onClick={() => void copyDispute(record)}><ClipboardCopy size={14}/></button></div>
        </article>)}
      </section>}

      {tab === 'history' && <section className="real-audit-archive-panel">
        <div className="real-audit-section-heading"><div><div className="real-audit-eyebrow">YOUR LOCAL RECORDS</div><h2>History &amp; Vendors</h2><p>Search the audits saved in this browser, reopen report downloads, and maintain a simple vendor trust list.</p></div><button className="real-audit-secondary" onClick={() => void reloadArchive()}><History size={14}/> Refresh archive</button></div>
        <div className="real-audit-search"><Search size={16}/><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search documents, batches, exports, and vendors..."/></div>
        <div className="real-audit-archive-columns">
          <section><div className="real-audit-subheading"><h3>Audit archive</h3><span>{filteredDocuments.length} records</span></div>
            {loadingArchive && <p className="real-audit-muted">Loading local records...</p>}
            {filteredDocuments.slice(0, 100).map(record => <button className="real-audit-history-row" key={record.id} onClick={() => openFix(record)}>
              <span className={record.reasons.length === 0 && (record.status === 'approved' || record.status === 'approved_by_user') ? 'dot-good' : record.status === 'rejected' ? 'dot-rejected' : 'dot-review'}/>
              <span><b>{documentLabel(record)}</b><small>{record.vendor || 'Vendor not detected'} · {record.sourceFile} · {formatDate(record.processedAt)}</small></span>
              <strong>{money(record.grandTotal, record.currency)}</strong>
            </button>)}
            {filteredDocuments.length > 100 && <p className="real-audit-muted">Showing the newest 100 matching records. Refine your search to find older documents.</p>}
            {!filteredDocuments.length && !loadingArchive && <p className="real-audit-muted">No matching audit records yet.</p>}
          </section>
          <section><div className="real-audit-subheading"><h3>Past audit batches</h3><span>{batches.length}</span></div>
            {filteredBatches.slice(0, 30).map(batch => <button className="real-audit-batch-row" key={batch.id} onClick={() => { setActiveBatchId(batch.id); setSelectedId(batch.recordIds[0] ?? ''); setTab('audit'); }}>
              <span><b>{batch.documentCount} documents · {batch.sourceFiles.length} files</b><small>{formatDate(batch.createdAt)}</small><small>{batch.flaggedCount} flagged · {batch.approvedCount} clean at audit</small></span><ArrowRight size={14}/>
            </button>)}
            {!batches.length && <p className="real-audit-muted">Batches appear after you check your first file.</p>}
          </section>
        </div>
        <section className="real-audit-saved-exports"><div className="real-audit-subheading"><h3>Saved Excel and CSV exports</h3><span>{exports.length}</span></div>
          {filteredExports.map(item => <div className="real-audit-export-row" key={item.id}><span><b>{item.fileName}</b><small>{item.format.toUpperCase()} · {formatDate(item.createdAt)}</small></span><button className="real-audit-secondary" onClick={() => openSavedExport(item)}><Download size={14}/> Download again</button></div>)}
          {!exports.length && <p className="real-audit-muted">Reports you generate will be retained in this browser's IndexedDB archive.</p>}
        </section>
        <section className="real-audit-vendors"><div className="real-audit-subheading"><h3>Vendors &amp; customers</h3><span>{archiveVendors.length}</span></div>
          {filteredArchiveVendors.map(vendor => <div className="real-audit-vendor-row" key={vendor.name}><span><b>{vendor.name}</b><small>{vendor.count} document(s) · {vendor.flaggedCount} flagged record(s)</small></span><span className={vendor.flagged ? 'vendor-flagged' : vendor.known ? 'vendor-trusted' : 'vendor-unreviewed'}>{vendor.flagged ? 'FLAGGED' : vendor.known ? 'TRUSTED' : 'UNREVIEWED'}</span><button className="real-audit-secondary" disabled={vendor.known && !vendor.flagged} onClick={() => void setVendorFlag(vendor.name, false)}>Mark Trusted</button><button className="real-audit-secondary" disabled={vendor.flagged} onClick={() => void setVendorFlag(vendor.name, true)}>Flag Vendor</button></div>)}
          {!archiveVendors.length && <p className="real-audit-muted">Vendor entries are created from actual uploaded records.</p>}
        </section>
      </section>}

      <footer className="real-audit-footer">
        <div><ShieldCheck size={15}/> Files are processed locally. Lenvik does not upload your documents.</div>
        <div>Stored in this browser only. This archive does not sync across devices.</div>
      </footer>

      <section className="real-audit-advanced">
        <button onClick={() => setAdvancedOpen(value => !value)} aria-expanded={advancedOpen}>Advanced Developer Tools <span>{advancedOpen ? 'Hide tools' : 'Show tools'}</span></button>
        {advancedOpen && <div className="real-audit-advanced-body"><p>Optional technical tools. Daily document checking does not require these panels.</p><AdvancedWorkspace/></div>}
      </section>
    </main>
  </div>;
}
