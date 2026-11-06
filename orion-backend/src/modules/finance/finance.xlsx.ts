import ExcelJS from "exceljs";
import * as XLSX from "@e965/xlsx";
import { financeTransactionRowSchema, type FinanceTransactionRow } from "./finance.schemas.js";

export class FinanceWorkbookError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FinanceWorkbookError";
  }
}

export interface FinanceRowError {
  row: number;
  reason: string;
}

export interface ParsedFinanceWorkbook {
  totalRows: number;
  transactions: FinanceTransactionRow[];
  errors: FinanceRowError[];
  dateRange: { from: string; to: string } | null;
}

type HeaderField = "operationDate" | "valueDate" | "concept" | "amount" | "balance" | "movementId" | "office";

const HEADER_ALIASES: Record<HeaderField, string[]> = {
  operationDate: ["fechadeoperacion", "fechaoperacion", "fechaoperativa", "fecha"],
  valueDate: ["fechavalor"],
  concept: ["concepto", "descripcion", "descripción"],
  amount: ["importe", "monto"],
  balance: ["saldo", "saldoactual"],
  movementId: ["nmov", "numeromovimiento", "movimiento", "idmovimiento"],
  office: ["oficina", "codigooficina"],
};

function normalize(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    if ("text" in value && typeof value.text === "string") return value.text.trim();
    if ("richText" in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => ("text" in part ? String(part.text) : "")).join("").trim();
    }
    if ("result" in value) return cellText(value.result);
    if ("hyperlink" in value && typeof value.hyperlink === "string") return value.hyperlink;
  }
  return String(value).trim();
}

function parseDate(value: unknown): Date | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
  }
  const text = cellText(value);
  const spanish = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(text);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  let year: number;
  let month: number;
  let day: number;
  if (spanish) {
    day = Number(spanish[1]);
    month = Number(spanish[2]);
    year = Number(spanish[3]);
  } else if (iso) {
    year = Number(iso[1]);
    month = Number(iso[2]);
    day = Number(iso[3]);
  } else if (typeof value === "number" && Number.isFinite(value)) {
    const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86_400_000);
    return Number.isNaN(date.getTime()) ? null : date;
  } else {
    return null;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? date
    : null;
}

function parseMoney(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value.toFixed(2);
  }
  let text = cellText(value).replace(/[\s€$£]/g, "");
  if (!text) return null;
  const negativeParens = /^\(.*\)$/.test(text);
  if (negativeParens) text = text.slice(1, -1);
  text = text.replace(/[^\d,.-]/g, "");
  if (text.includes(",")) {
    text = text.replace(/\./g, "").replace(",", ".");
  } else if (/^-?\d{1,3}(?:\.\d{3})+$/.test(text)) {
    text = text.replace(/\./g, "");
  }
  const number = Number(text);
  if (!Number.isFinite(number)) return null;
  const normalized = negativeParens ? `-${Math.abs(number).toFixed(2)}` : number.toFixed(2);
  const unsigned = normalized.replace(/^-/, "");
  const [whole, fraction] = unsigned.split(".");
  const canonical = `${normalized.startsWith("-") ? "-" : ""}${whole!.replace(/^0+(?=\d)/, "")}.${fraction}`;
  return /^-?\d{1,16}\.\d{2}$/.test(canonical) ? canonical : null;
}

function getHeaderMapping(values: unknown[]): Record<HeaderField, number> & { currency: number; balanceCurrency: number } | null {
  const cells = Array.from(values, (value, index) => ({ index, label: normalize(cellText(value)) }));
  const fieldIndexes = {} as Record<HeaderField, number>;
  for (const field of Object.keys(HEADER_ALIASES) as HeaderField[]) {
    const match = cells.find((cell) => HEADER_ALIASES[field].includes(cell.label));
    if (!match) return null;
    fieldIndexes[field] = match.index;
  }
  const currencies = cells.filter((cell) => cell.label === "divisa" || cell.label === "moneda");
  if (currencies.length < 2) return null;
  const takeClosest = (target: number, used: Set<number>) => {
    const candidate = currencies
      .filter((cell) => !used.has(cell.index))
      .sort((a, b) => Math.abs(a.index - target) - Math.abs(b.index - target) || b.index - a.index)[0];
    return candidate?.index;
  };
  const used = new Set<number>();
  const currency = takeClosest(fieldIndexes.amount, used);
  if (currency === undefined) return null;
  used.add(currency);
  const balanceCurrency = takeClosest(fieldIndexes.balance, used);
  if (balanceCurrency === undefined) return null;
  return { ...fieldIndexes, currency, balanceCurrency };
}

function rowValues(row: ExcelJS.Row): unknown[] {
  const values = row.values;
  return Array.isArray(values) ? values : [];
}

function isSummaryRow(values: unknown[]): boolean {
  const nonEmpty = values.map(cellText).filter(Boolean);
  if (nonEmpty.length === 0) return true;
  const concept = normalize(nonEmpty.join(" "));
  return /^(total|saldoanterior|saldoinicial|saldofinal|subtotal)/.test(concept);
}

type HeaderMapping = NonNullable<ReturnType<typeof getHeaderMapping>>;

interface FinanceParseState {
  totalRows: number;
  transactions: FinanceTransactionRow[];
  errors: FinanceRowError[];
}

function parseDataRow(rowNumber: number, values: unknown[], mapping: HeaderMapping, state: FinanceParseState) {
  if (isSummaryRow(values)) return;
  const get = (index: number) => values[index];
  const operationDate = parseDate(get(mapping.operationDate));
  const valueDate = parseDate(get(mapping.valueDate));
  const amount = parseMoney(get(mapping.amount));
  const concept = cellText(get(mapping.concept));
  const movementId = cellText(get(mapping.movementId));
  const currency = cellText(get(mapping.currency)).toUpperCase();
  const balanceCurrencyValue = cellText(get(mapping.balanceCurrency));
  const balanceRaw = cellText(get(mapping.balance));
  const hasTransactionData = [operationDate, valueDate, amount, concept, movementId, currency, balanceRaw]
    .some((item) => item !== null && item !== "");
  if (!hasTransactionData) return;
  state.totalRows += 1;
  const balanceAfter = balanceRaw ? parseMoney(get(mapping.balance)) : null;
  if (balanceRaw && balanceAfter === null) {
    state.errors.push({ row: rowNumber, reason: "Saldo: importe no válido." });
    return;
  }
  const candidate = {
    operationDate: operationDate ?? new Date(Number.NaN),
    valueDate: valueDate ?? new Date(Number.NaN),
    concept,
    amount: amount ?? "",
    currency,
    balanceAfter,
    balanceCurrency: balanceCurrencyValue ? balanceCurrencyValue.toUpperCase() : null,
    bankMovementId: movementId,
    officeCode: cellText(get(mapping.office)) || null,
  };
  const result = financeTransactionRowSchema.safeParse(candidate);
  if (!result.success) {
    const issue = result.error.issues[0];
    state.errors.push({
      row: rowNumber,
      reason: issue ? `${issue.path.join(".")}: ${issue.message}` : "Fila inválida.",
    });
    return;
  }
  state.transactions.push(result.data);
}

function finishParsing(state: FinanceParseState): ParsedFinanceWorkbook {
  const dates = state.transactions.map(({ operationDate }) => operationDate.toISOString().slice(0, 10)).sort();
  return {
    totalRows: state.totalRows,
    transactions: state.transactions,
    errors: state.errors,
    dateRange: dates.length > 0 ? { from: dates[0]!, to: dates[dates.length - 1]! } : null,
  };
}

function parseRows(rows: Array<{ number: number; values: unknown[] }>): ParsedFinanceWorkbook {
  let headerRow = -1;
  let mapping: HeaderMapping | null = null;
  for (const row of rows.slice(0, 100)) {
    const candidate = getHeaderMapping(row.values);
    if (candidate) {
      headerRow = row.number;
      mapping = candidate;
      break;
    }
  }
  if (!mapping) throw new FinanceWorkbookError("No se reconoce la cabecera del extracto bancario.");
  const state: FinanceParseState = { totalRows: 0, transactions: [], errors: [] };
  for (const row of rows) {
    if (row.number > headerRow) parseDataRow(row.number, row.values, mapping, state);
  }
  return finishParsing(state);
}

export async function parseFinanceWorkbook(buffer: Uint8Array): Promise<ParsedFinanceWorkbook> {
  const isXlsx = buffer[0] === 0x50 && buffer[1] === 0x4b;
  const isXls = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]
    .every((byte, index) => buffer[index] === byte);

  if (isXls) {
    let workbook: XLSX.WorkBook;
    try {
      workbook = XLSX.read(buffer, { type: "buffer", cellDates: false });
    } catch {
      throw new FinanceWorkbookError("El fichero no contiene un libro Excel .xls válido.");
    }
    const sheetName = workbook.SheetNames.find((name) => workbook.Sheets[name]?.["!ref"]);
    const worksheet = sheetName ? workbook.Sheets[sheetName] : undefined;
    if (!worksheet) throw new FinanceWorkbookError("El fichero no contiene una hoja con movimientos.");
    const sheetRows = XLSX.utils.sheet_to_json<unknown[]>(worksheet, {
      header: 1,
      raw: true,
      defval: undefined,
      blankrows: true,
      range: 0,
    });
    return parseRows(sheetRows.map((values, index) => ({
      number: index + 1,
      values: [undefined, ...values],
    })));
  }

  if (!isXlsx) throw new FinanceWorkbookError("El fichero no contiene un libro Excel .xls o .xlsx válido.");
  const workbook = new ExcelJS.Workbook();
  try {
    const workbookBuffer = new ArrayBuffer(buffer.byteLength);
    new Uint8Array(workbookBuffer).set(buffer);
    await workbook.xlsx.load(workbookBuffer);
  } catch {
    throw new FinanceWorkbookError("El fichero no contiene un libro Excel .xlsx válido.");
  }
  const worksheet = workbook.worksheets.find((sheet) => sheet.rowCount > 0);
  if (!worksheet) throw new FinanceWorkbookError("El fichero no contiene una hoja con movimientos.");
  const rows = Array.from({ length: worksheet.rowCount }, (_, index) => {
    const row = worksheet.getRow(index + 1);
    return { number: row.number, values: rowValues(row) };
  });
  return parseRows(rows);
}

export function financeDeduplicationKey(transaction: FinanceTransactionRow): string {
  return [
    transaction.bankMovementId.trim(),
    transaction.operationDate.toISOString().slice(0, 10),
    transaction.amount,
  ].join("|");
}

export function removeInFileDuplicates(transactions: FinanceTransactionRow[]) {
  const seen = new Set<string>();
  const unique: FinanceTransactionRow[] = [];
  let duplicates = 0;
  for (const transaction of transactions) {
    const key = financeDeduplicationKey(transaction);
    if (seen.has(key)) {
      duplicates += 1;
      continue;
    }
    seen.add(key);
    unique.push(transaction);
  }
  return { transactions: unique, duplicates };
}
