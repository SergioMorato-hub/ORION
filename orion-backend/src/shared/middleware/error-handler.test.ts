import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import { errorHandler } from "./error-handler.js";
import { logger } from "@/shared/logging/logger.js";

describe("errorHandler", () => {
  it("returns a client error for malformed JSON without exposing parser internals", async () => {
    const app = Fastify();
    app.setErrorHandler(errorHandler);
    app.post("/test", async () => ({ success: true }));

    const response = await app.inject({
      method: "POST",
      url: "/test",
      headers: { "content-type": "application/json" },
      payload: "{",
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      success: false,
      error: { code: "FST_ERR_CTP_INVALID_JSON_BODY", message: "Malformed request" },
    });
    expect(response.body).not.toContain("Unexpected end");
    await app.close();
  });

  it("returns a clear message when the request limit is exceeded", async () => {
    const app = Fastify();
    app.setErrorHandler(errorHandler);
    app.get("/test", async () => {
      throw Object.assign(new Error("rate limit"), {
        statusCode: 429,
        code: "FST_ERR_RATE_LIMIT",
      });
    });

    const response = await app.inject({ method: "GET", url: "/test" });

    expect(response.statusCode).toBe(429);
    expect(response.json()).toMatchObject({
      success: false,
      error: {
        code: "FST_ERR_RATE_LIMIT",
        message: "Too many requests. Please wait a moment and try again.",
      },
    });
    await app.close();
  });

  it("does not log private finance query values", async () => {
    const log = vi.spyOn(logger, "error").mockImplementation(() => {});
    const app = Fastify();
    app.setErrorHandler(errorHandler);
    app.get("/api/finance/transactions", async () => {
      throw new Error("database unavailable");
    });

    const response = await app.inject({
      method: "GET",
      url: "/api/finance/transactions?q=private-merchant",
    });

    expect(response.statusCode).toBe(500);
    expect(JSON.stringify(log.mock.calls)).not.toContain("private-merchant");
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ route: "/api/finance/transactions" }),
      "Unexpected error",
    );
    log.mockRestore();
    await app.close();
  });
});
