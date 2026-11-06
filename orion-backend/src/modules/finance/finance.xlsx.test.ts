import ExcelJS from "exceljs";
import * as XLSX from "@e965/xlsx";
import { describe, expect, it } from "vitest";
import { parseFinanceWorkbook, removeInFileDuplicates } from "./finance.xlsx.js";

async function workbookBuffer(rows: unknown[][]) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Extracto");
  for (const row of rows) sheet.addRow(row);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

const header = [
  "Fecha de operación",
  "Fecha valor",
  "Concepto",
  "Importe",
  "Divisa",
  "Saldo",
  "Divisa",
  "Nº mov",
  "Oficina",
];

describe("finance spreadsheet parser", () => {
  it("detects a header after metadata and parses Spanish dates and decimal commas", async () => {
    const buffer = await workbookBuffer([
      ["Extracto bancario · generado el 01/06/2026"],
      [],
      header,
      ["24/05/2026", "25/05/2026", "RAUL VIVAS", "-13,00", "EUR", "1.250,40", "EUR", "M-101", "0042"],
    ]);

    const result = await parseFinanceWorkbook(buffer);
    expect(result.totalRows).toBe(1);
    expect(result.errors).toEqual([]);
    expect(result.transactions[0]).toMatchObject({
      operationDate: new Date("2026-05-24T00:00:00.000Z"),
      valueDate: new Date("2026-05-25T00:00:00.000Z"),
      amount: "-13.00",
      currency: "EUR",
      balanceAfter: "1250.40",
      balanceCurrency: "EUR",
      bankMovementId: "M-101",
      officeCode: "0042",
    });
    expect(result.dateRange).toEqual({ from: "2026-05-24", to: "2026-05-24" });
  });

  it("parses legacy .xls workbooks", async () => {
    const workbook = XLSX.utils.book_new();
    const worksheet = XLSX.utils.aoa_to_sheet([
      ["Extracto bancario"],
      [],
      header,
      [
        (Date.parse("2026-05-24T00:00:00.000Z") - Date.UTC(1899, 11, 30)) / 86_400_000,
        (Date.parse("2026-05-25T00:00:00.000Z") - Date.UTC(1899, 11, 30)) / 86_400_000,
        "COMPRA",
        -13,
        "EUR",
        1250.4,
        "EUR",
        "M-101",
        "0042",
      ],
    ]);
    XLSX.utils.book_append_sheet(workbook, worksheet, "Extracto");
    const buffer = XLSX.write(workbook, { type: "buffer", bookType: "biff8" });

    const result = await parseFinanceWorkbook(buffer);
    expect(result.totalRows).toBe(1);
    expect(result.errors).toEqual([]);
    expect(result.transactions[0]).toMatchObject({
      operationDate: new Date("2026-05-24T00:00:00.000Z"),
      valueDate: new Date("2026-05-25T00:00:00.000Z"),
      amount: "-13.00",
      currency: "EUR",
      balanceAfter: "1250.40",
      bankMovementId: "M-101",
    });
  });

  it("assigns repeated Divisa columns by their proximity to amount and balance", async () => {
    const buffer = await workbookBuffer([
      ["Cuenta", "Divisa", ...header.slice(0, 4), "Banco", "Divisa", ...header.slice(5)],
      ["CTA", "EUR", ...["01/02/2026", "01/02/2026", "Ingreso", "50,00"], "Z", "EUR", "900,00", "EUR", "X-1", "01"],
    ]);
    const result = await parseFinanceWorkbook(buffer);
    expect(result.transactions[0]).toMatchObject({ currency: "EUR", balanceCurrency: "EUR" });
    expect(result.errors).toEqual([]);
  });

  it("skips summary lines, reports malformed data rows, and continues", async () => {
    const buffer = await workbookBuffer([
      header,
      ["01/02/2026", "01/02/2026", "Compra", "-2,20", "EUR", "10,00", "EUR", "X-1", "01"],
      ["fecha errónea", "01/02/2026", "Compra", "bad", "EUR", "10,00", "EUR", "X-2", "01"],
      ["TOTAL"],
      [],
      ["03/02/2026", "03/02/2026", "Abono", "5,00", "EUR", "15,00", "EUR", "X-3", "01"],
    ]);
    const result = await parseFinanceWorkbook(buffer);
    expect(result.totalRows).toBe(3);
    expect(result.transactions).toHaveLength(2);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.row).toBe(3);
  });

  it("rejects workbooks without the expected header", async () => {
    const buffer = await workbookBuffer([["Nombre", "Importe"], ["Compra", "-1,00"]]);
    await expect(parseFinanceWorkbook(buffer)).rejects.toThrow("No se reconoce la cabecera");
  });

  it("identifies duplicate movements by bank id, date, and amount", async () => {
    const buffer = await workbookBuffer([
      header,
      ["01/02/2026", "01/02/2026", "Compra", "-2,20", "EUR", "10,00", "EUR", "X-1", "01"],
      ["01/02/2026", "01/02/2026", "Compra", "-2,20", "EUR", "10,00", "EUR", "X-1", "01"],
      ["01/02/2026", "01/02/2026", "Compra", "-2,20", "EUR", "10,00", "EUR", "X-2", "01"],
    ]);
    const parsed = await parseFinanceWorkbook(buffer);
    const result = removeInFileDuplicates(parsed.transactions);
    expect(result.transactions).toHaveLength(2);
    expect(result.duplicates).toBe(1);
  });
});
