import * as XLSX from "xlsx";
type WorkerInput = { id: string; fileName: string; buffer: ArrayBuffer };
type WorkerOutput = { id: string; ok: true; sheetNames: string[]; rows: Record<string, unknown>[] } | { id: string; ok: false; error: string };
type WorkerScope = {
  addEventListener(type: "message", listener: (event: MessageEvent<WorkerInput>) => void): void;
  postMessage(message: WorkerOutput): void;
};
const scope = self as unknown as WorkerScope;
scope.addEventListener("message", (event: MessageEvent<WorkerInput>) => {
  const { id, fileName, buffer } = event.data;
  try {
    const workbook = XLSX.read(buffer, { type: "array", cellDates: true, raw: false });
    const rows: Record<string, unknown>[] = [];
    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName];
      if (!sheet) continue;
      const sheetRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "", raw: false });
      rows.push(...sheetRows.map(row => ({ ...row, _sheet: sheetName })));
    }
    const result: WorkerOutput = { id, ok: true, sheetNames: workbook.SheetNames, rows };
    scope.postMessage(result);
  } catch (error) {
    const result: WorkerOutput = { id, ok: false, error: error instanceof Error ? error.message : String(error) };
    scope.postMessage(result);
  }
});
export {};
