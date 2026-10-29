import { describe, expect, it, vi } from "vitest";
import { loadPendingAssistantOperation, persistPendingAssistantOperation } from "./pending-operation.js";
import type { AssistantIntent } from "./intent-parser.js";

const operation = {
  kind: "recurring_task" as const,
  title: undefined,
  startDate: "2026-10-19",
  recurrenceWeeks: 4,
  weekdays: ["MO" as const, "TU" as const, "WE" as const, "TH" as const],
  startTime: "16:00",
  endTime: "21:00",
  timezone: "Europe/Madrid",
};

describe("pending assistant operation persistence", () => {
  it("isolates drafts by user and conversation and expires stale records", async () => {
    const findUnique = vi.fn().mockResolvedValue({
      id: "draft-1",
      operation,
      version: 2,
      expiresAt: new Date("2026-10-19T12:00:00.000Z"),
    });
    const deleteMany = vi.fn().mockResolvedValue({ count: 1 });
    const database = { assistantPendingOperation: { findUnique, deleteMany } };

    const loaded = await loadPendingAssistantOperation(
      database as never,
      "user-1",
      "telegram:chat-1",
      new Date("2026-10-18T12:00:00.000Z"),
    );
    expect(loaded).toEqual({ operation, version: 2 });
    expect(findUnique).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId_conversationKey: { userId: "user-1", conversationKey: "telegram:chat-1" } },
    }));

    findUnique.mockResolvedValueOnce({
      id: "draft-1",
      operation,
      version: 2,
      expiresAt: new Date("2026-10-18T11:00:00.000Z"),
    });
    await expect(loadPendingAssistantOperation(
      database as never,
      "user-1",
      "telegram:chat-1",
      new Date("2026-10-18T12:00:00.000Z"),
    )).resolves.toBeUndefined();
    expect(deleteMany).toHaveBeenCalledWith({ where: { id: "draft-1", version: 2 } });
  });

  it("uses optimistic versions so concurrent turns cannot overwrite a newer draft", async () => {
    const create = vi.fn().mockResolvedValue({});
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const deleteMany = vi.fn().mockResolvedValue({ count: 0 });
    const tx = { assistantPendingOperation: { create, updateMany, deleteMany } };
    const clarification: AssistantIntent = {
      type: "ask_clarification",
      input: { question: "¿Qué nombre quieres dar a la tarea recurrente?", draft: operation },
    };

    await persistPendingAssistantOperation(tx as never, "user-1", "web:conversation-1", undefined, clarification);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        userId: "user-1",
        conversationKey: "web:conversation-1",
        operation,
      }),
    }));

    await persistPendingAssistantOperation(tx as never, "user-1", "web:conversation-1", 4, clarification);
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: "user-1", conversationKey: "web:conversation-1", version: 4 },
      data: expect.objectContaining({ version: { increment: 1 } }),
    }));

    updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(persistPendingAssistantOperation(tx as never, "user-1", "web:conversation-1", 4, clarification))
      .rejects.toThrow(/changed concurrently/);
  });

  it("clears a pending draft only at the version used to interpret the reply", async () => {
    const deleteMany = vi.fn().mockResolvedValue({ count: 1 });
    const tx = { assistantPendingOperation: { create: vi.fn(), updateMany: vi.fn(), deleteMany } };
    await persistPendingAssistantOperation(
      tx as never,
      "user-1",
      "web:conversation-1",
      7,
      { type: "create_task", input: { title: "Curso LPIC-1" } },
    );
    expect(deleteMany).toHaveBeenCalledWith({
      where: { userId: "user-1", conversationKey: "web:conversation-1", version: 7 },
    });

    deleteMany.mockResolvedValueOnce({ count: 0 });
    await expect(persistPendingAssistantOperation(
      tx as never,
      "user-1",
      "web:conversation-1",
      7,
      { type: "text", text: "Una consulta independiente" },
    )).rejects.toThrow(/changed concurrently/);
  });
});
