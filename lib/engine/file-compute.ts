export type FileProgress = { fileName: string; phase: "reading" | "pdf" | "ocr" | "workbook"; progress: number; detail: string };
export type LocalFileResult = { fileName: string; text: string; sheetNames?: string[]; rowCount?: number };
type WorkbookWorkerResult = { id: string; ok: boolean; sheetNames?: string[]; rows?: Record<string, unknown>[]; error?: string };
type ProgressListener = (progress: FileProgress) => void;
function report(listener: ProgressListener | undefined, fileName: string, phase: FileProgress["phase"], progress: number, detail: string) {
  listener?.({ fileName, phase, progress: Math.max(0, Math.min(100, progress)), detail });
}
async function workbookRows(file: File, onProgress?: ProgressListener): Promise<{ sheetNames: string[]; rows: Record<string, unknown>[] }> {
  report(onProgress, file.name, "workbook", 10, "Reading workbook bytes in this browser.");
  const buffer = await file.arrayBuffer();
  if (typeof Worker !== "undefined") {
    const id = crypto.randomUUID();
    const worker = new Worker(new URL("./file-compute.worker.ts", import.meta.url), { type: "module" });
    try {
      const result = await new Promise<WorkbookWorkerResult>((resolve, reject) => {
        const timer = window.setTimeout(() => reject(new Error("Workbook worker timed out.")), 20000);
        worker.onmessage = (event: MessageEvent<WorkbookWorkerResult>) => {
          if (event.data.id !== id) return;
          window.clearTimeout(timer);
          resolve(event.data);
        };
        worker.onerror = event => {
          window.clearTimeout(timer);
          reject(new Error(event.message || "Workbook worker failed."));
        };
        worker.postMessage({ id, fileName: file.name, buffer }, [buffer]);
      });
      if (!result.ok) throw new Error(result.error || "Workbook parsing failed.");
      report(onProgress, file.name, "workbook", 100, "Parsed " + (result.rows?.length || 0) + " rows across " + (result.sheetNames?.length || 0) + " sheets.");
      return { sheetNames: result.sheetNames || [], rows: result.rows || [] };
    } finally {
      worker.terminate();
    }
  }
  const XLSX = await import("xlsx");
  const workbook = XLSX.read(buffer, { type: "array", cellDates: true, raw: false });
  const rows = workbook.SheetNames.flatMap(sheetName => workbook.Sheets[sheetName] ? XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[sheetName], { defval: "" }).map(row => ({ ...row, _sheet: sheetName })) : []);
  report(onProgress, file.name, "workbook", 100, "Parsed " + rows.length + " rows.");
  return { sheetNames: workbook.SheetNames, rows };
}
async function ocrImage(file: Blob, fileName: string, onProgress?: ProgressListener): Promise<string> {
  report(onProgress, fileName, "ocr", 1, "Loading OCR engine on demand.");
  const tesseract = await import("tesseract.js");
  const worker = await tesseract.createWorker("eng", 1, {
    logger: (event: { status?: string; progress?: number }) => {
      const detail = event.status || "Recognizing text";
      report(onProgress, fileName, "ocr", Math.round((event.progress || 0) * 100), detail);
    }
  });
  try {
    const result = await worker.recognize(file);
    report(onProgress, fileName, "ocr", 100, "OCR finished. Review extracted text before relying on it.");
    return String(result.data?.text || "");
  } finally {
    await worker.terminate();
  }
}
async function pdfText(file: File, onProgress?: ProgressListener): Promise<string> {
  report(onProgress, file.name, "pdf", 5, "Opening PDF locally.");
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const chunks: string[] = [];
  let ocrWorker: Awaited<ReturnType<(typeof import("tesseract.js"))["createWorker"]>> | null = null;
  try {
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      const pageText = content.items.filter(item => "str" in item).map(item => "str" in item ? item.str : "").join(" ");
      if (pageText.trim().length > 15) {
        chunks.push(pageText);
      } else {
        const tesseract = await import("tesseract.js");
        if (!ocrWorker) ocrWorker = await tesseract.createWorker("eng", 1, {
          logger: (event: { status?: string; progress?: number }) => report(onProgress, file.name, "ocr", Math.round((event.progress || 0) * 100), "Page " + pageNumber + ": " + (event.status || "Recognizing text"))
        });
        const viewport = page.getViewport({ scale: 1.5 });
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const context = canvas.getContext("2d");
        if (!context) throw new Error("This browser could not render a scanned PDF page.");
        await page.render({ canvasContext: context, viewport }).promise;
        const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error("Could not render PDF page.")), "image/png"));
        const recognized = await ocrWorker.recognize(blob);
        chunks.push(String(recognized.data?.text || ""));
        canvas.width = 0;
        canvas.height = 0;
      }
      report(onProgress, file.name, "pdf", Math.round(pageNumber / pdf.numPages * 100), "Processed PDF page " + pageNumber + " of " + pdf.numPages + ".");
    }
  } finally {
    if (ocrWorker) await ocrWorker.terminate();
    await pdf.destroy();
  }
  return chunks.join("\n\n");
}
export async function extractLocalFile(file: File, onProgress?: ProgressListener): Promise<LocalFileResult> {
  if (file.size > 30 * 1024 * 1024) throw new Error("Files are limited to 30 MB each.");
  const extension = file.name.toLowerCase().split(".").pop() || "";
  if (["xlsx", "xls", "csv"].includes(extension)) {
    const result = await workbookRows(file, onProgress);
    return { fileName: file.name, text: JSON.stringify({ sheets: result.sheetNames, rows: result.rows }, null, 2), sheetNames: result.sheetNames, rowCount: result.rows.length };
  }
  if (extension === "pdf") return { fileName: file.name, text: await pdfText(file, onProgress) };
  if (file.type.startsWith("image/") || ["png", "jpg", "jpeg", "webp", "tif", "tiff"].includes(extension)) {
    return { fileName: file.name, text: await ocrImage(file, file.name, onProgress) };
  }
  report(onProgress, file.name, "reading", 25, "Reading file text in this browser.");
  const text = await file.text();
  report(onProgress, file.name, "reading", 100, "File text is ready.");
  return { fileName: file.name, text };
}
