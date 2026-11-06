import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { authenticate } from "@/shared/middleware/authenticate.js";
import { ValidationError } from "@/shared/errors/app-error.js";
import { ok } from "@/shared/validation/response.js";
import {
  financeBudgetInputSchema,
  financeAggregatesQuerySchema,
  financeAggregatesEnvelopeSchema,
  financeCategoryInputSchema,
  financeTransactionParamsSchema,
  listTransactionsQuerySchema,
} from "./finance.schemas.js";
import * as financeService from "./finance.service.js";
import { FinanceWorkbookError, parseFinanceWorkbook } from "./finance.xlsx.js";

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const XLSX_MIME_TYPES = new Set([
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/octet-stream",
  "application/zip",
  "application/vnd.ms-excel",
]);
const XLS_MIME_TYPES = new Set([
  "application/vnd.ms-excel",
  "application/octet-stream",
  "application/x-ole-storage",
]);

function safeFileName(fileName: string) {
  return fileName.replace(/[\\/]/g, "_").replace(/[\u0000-\u001f]/g, "").slice(0, 255) || "extracto.xlsx";
}

export const financeRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("preHandler", authenticate);

  app.post("/import", { logLevel: "silent" }, async (request, reply) => {
    const file = await request.file();
    if (!file) throw new ValidationError("Adjunta un fichero .xls o .xlsx para importar.");
    const fileName = safeFileName(file.filename);
    const extension = fileName.toLowerCase().split(".").pop();
    const acceptedMimeTypes = extension === "xlsx"
      ? XLSX_MIME_TYPES
      : extension === "xls"
        ? XLS_MIME_TYPES
        : null;
    if (!acceptedMimeTypes || !acceptedMimeTypes.has(file.mimetype.toLowerCase())) {
      throw new ValidationError("El fichero debe ser un libro Excel .xls o .xlsx válido.");
    }

    let buffer: Buffer;
    try {
      buffer = await file.toBuffer();
    } catch (error) {
      if (typeof error === "object" && error !== null && "code" in error && error.code === "FST_REQ_FILE_TOO_LARGE") {
        throw new ValidationError("El fichero supera el límite máximo de 10 MB.");
      }
      throw error;
    }
    if (buffer.length > MAX_FILE_SIZE) {
      throw new ValidationError("El fichero supera el límite máximo de 10 MB.");
    }
    if (buffer.length < 4) {
      throw new ValidationError("El contenido no es un libro Excel .xls o .xlsx válido.");
    }

    let parsed;
    try {
      parsed = await parseFinanceWorkbook(buffer);
    } catch (error) {
      if (!(error instanceof FinanceWorkbookError)) throw error;
      await financeService.recordFailedImport(request.userId!, fileName, error.message);
      throw new ValidationError(error.message);
    }
    const result = await financeService.importTransactions(request.userId!, fileName, parsed);
    return reply.status(201).send(ok(result));
  });

  app.get("/transactions", { schema: { querystring: listTransactionsQuerySchema }, logLevel: "silent" }, async (request) => {
    return ok(await financeService.listTransactions(request.userId!, request.query));
  });

  app.get("/summary", { logLevel: "silent" }, async (request) => {
    return ok(await financeService.getFinanceSummary(request.userId!));
  });

  app.get("/aggregates", {
    schema: { querystring: financeAggregatesQuerySchema, response: { 200: financeAggregatesEnvelopeSchema } },
    logLevel: "silent",
  }, async (request) => {
    return ok(await financeService.getFinanceAggregates(request.userId!, request.query));
  });

  app.get("/insights", { logLevel: "silent" }, async (request) => {
    return ok(await financeService.getFinanceInsights(request.userId!));
  });

  app.get("/budgets", { logLevel: "silent" }, async (request) => {
    return ok(await financeService.getFinanceBudgets(request.userId!));
  });

  app.put("/budgets", { schema: { body: financeBudgetInputSchema } }, async (request) => {
    return ok(await financeService.setFinanceBudget(request.userId!, request.body));
  });

  app.patch(
    "/transactions/:id/category",
    { schema: { params: financeTransactionParamsSchema, body: financeCategoryInputSchema } },
    async (request) => ok(await financeService.correctTransactionCategory(
      request.userId!,
      request.params.id,
      request.body.category,
    )),
  );
};
