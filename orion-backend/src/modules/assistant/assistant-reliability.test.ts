import { describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import {
  interpretMessage,
  parseAssistantIntent,
} from "./intent-parser.js";
import type { AssistantToolDefinition, LLMCompletion, LLMProvider } from "./llm-provider.js";
import { recurringTaskOccurrences } from "@/modules/tasks/recurring-tasks.service.js";
import { executeAssistantIntent } from "./assistant.service.js";
import type { Prisma } from "@prisma/client";

const requestTime = new Date("2026-10-18T12:00:00.000Z");
const baseContext = {
  providerTimestamp: requestTime,
  timezone: "Europe/Madrid",
};

function providerReturning(completion: LLMCompletion): { complete: Mock<LLMProvider["complete"]> } {
  return {
    complete: vi.fn(async (_params: Parameters<LLMProvider["complete"]>[0]) => completion),
  };
}

describe("Pepper reliability regressions", () => {
  it("uses the model for normal conversation and exposes tools without keyword routing", async () => {
    const provider = providerReturning({ type: "text", text: "¡Hola! Me alegra verte. ¿Qué tienes en mente?" });
    const result = await interpretMessage("hola pepper", provider, baseContext);

    expect(result).toEqual({ type: "text", text: "¡Hola! Me alegra verte. ¿Qué tienes en mente?" });
    expect(provider.complete).toHaveBeenCalledOnce();
    const request = provider.complete.mock.calls[0]![0];
    const tools = request.tools as AssistantToolDefinition[];
    expect(tools.map((tool) => tool.name)).toContain("create_task");
    expect(tools.map((tool) => tool.name)).toContain("list_habits");
    expect(tools.map((tool) => tool.name)).toContain("create_project");
    expect(tools.map((tool) => tool.name)).not.toContain("unknown");
    expect(request.system).toContain("asistente personal");
    expect(request.system).toContain("no respondas solo diciendo que lo harás");
  });

  it("gives Pepper personal context, pending operations and recent conversation on every turn", async () => {
    const provider = providerReturning({ type: "text", text: "Perfecto, lo tengo en cuenta." });
    await interpretMessage("¿Y si lo hacemos más tarde?", provider, {
      ...baseContext,
      conversationHistory: [{ role: "assistant", content: "¿A qué hora te viene bien?" }],
      personalContext: {
        user: { name: "Sergio", timezone: "Europe/Madrid" },
        now: { iso: requestTime.toISOString(), local: "14:00", timezone: "Europe/Madrid", weekday: "Sun" },
        habits: [], projects: [], openTasks: [], todayTasks: [], todayEvents: [], availability: [],
        preferences: [], overdueCount: 0, stats: { completedThisWeek: 0, habitsDoneThisWeek: 0 },
      },
      pendingOperation: {
        operation: { kind: "task", title: "Estudiar", timezone: "Europe/Madrid" },
        version: 1,
      },
    });

    const request = provider.complete.mock.calls[0]![0];
    expect(request.system).toContain("Sergio");
    expect(request.system).toContain('"title":"Estudiar"');
    expect(request.conversationHistory).toEqual([{ role: "assistant", content: "¿A qué hora te viene bien?" }]);
  });

  it("validates model-requested actions against the tool schema", async () => {
    const provider = providerReturning({
      type: "tool_call",
      name: "create_task",
      input: { title: "Estudiar inglés", dueAt: "2026-10-19T08:00:00.000Z" },
    });
    await expect(interpretMessage("Quiero estudiar inglés mañana por la mañana", provider, baseContext))
      .resolves.toEqual({
        type: "create_task",
        input: { title: "Estudiar inglés", dueAt: "2026-10-19T08:00:00.000Z" },
      });
    expect(provider.complete).toHaveBeenCalledOnce();
  });

  it("asks the model to handle unsupported requests conversationally rather than applying fixed parser rules", async () => {
    const provider = providerReturning({
      type: "text",
      text: "Aún no puedo crear eventos de calendario, pero puedo ayudarte a organizarlo como una tarea.",
    });
    const result = await interpretMessage("Programa un evento de calendario para mañana", provider, baseContext);

    expect(result.type).toBe("text");
    expect(provider.complete).toHaveBeenCalledOnce();
    expect(provider.complete.mock.calls[0]![0].tools.map((tool: AssistantToolDefinition) => tool.name)).toContain("create_task");
  });

  it("validates cancellation as an explicit tool call", async () => {
    const provider = providerReturning({ type: "tool_call", name: "cancel_pending_operation", input: {} });
    await expect(interpretMessage("Cancélalo", provider, {
      ...baseContext,
      pendingOperation: { operation: { kind: "task", title: "Estudiar" }, version: 1 },
    })).resolves.toEqual({ type: "cancel_pending_operation" });
  });

  it("materializes dates from the official start date and rejects nonexistent local DST times", () => {
    const dates = recurringTaskOccurrences({
      title: "Curso",
      startDate: "2026-10-20",
      recurrenceWeeks: 4,
      weekdays: ["MO", "TU", "WE", "TH"],
      startTime: "16:00",
      endTime: "21:00",
      timezone: "Europe/Madrid",
    }).occurrences;
    expect(dates).toHaveLength(16);
    expect(dates[0]?.dueAt.toISOString()).toBe("2026-10-20T14:00:00.000Z");
    expect(dates.at(-1)?.dueAt.toISOString()).toBe("2026-11-16T15:00:00.000Z");

    const unalignedStart = recurringTaskOccurrences({
      title: "Curso",
      startDate: "2026-10-21",
      recurrenceWeeks: 1,
      weekdays: ["MO", "TH"],
      startTime: "16:00",
      endTime: "21:00",
      timezone: "Europe/Madrid",
    });
    expect(unalignedStart.start.toISOString()).toBe("2026-10-20T22:00:00.000Z");
    expect(unalignedStart.occurrences[0]?.dueAt.toISOString()).toBe("2026-10-22T14:00:00.000Z");

    expect(() => recurringTaskOccurrences({
      title: "Curso",
      startDate: "2026-03-29",
      recurrenceWeeks: 1,
      weekdays: ["SU"],
      startTime: "02:30",
      endTime: "03:30",
      timezone: "Europe/Madrid",
    })).toThrow(/cambio horario/);
  });

  it("persists every recurring occurrence under one RecurringRule before reporting success", async () => {
    const recurringRuleCreate = vi.fn().mockResolvedValue({ id: "rule-1" });
    const taskCreate = vi.fn().mockImplementation(async ({ data }) => ({
      id: `task-${taskCreate.mock.calls.length}`,
      ...data,
    }));
    const tx = {
      user: { findUnique: vi.fn().mockResolvedValue({ timezone: "Europe/Madrid" }) },
      recurringRule: { create: recurringRuleCreate },
      task: { create: taskCreate },
    } as unknown as Prisma.TransactionClient;

    const result = await executeAssistantIntent(tx, "user-1", {
      type: "create_recurring_task",
      input: {
        title: "Curso LPIC-1",
        startDate: "2026-10-20",
        recurrenceWeeks: 4,
        weekdays: ["MO", "TU", "WE", "TH"],
        startTime: "16:00",
        endTime: "21:00",
        timezone: "Europe/Madrid",
      },
    });

    expect(recurringRuleCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        timezone: "Europe/Madrid",
        startDate: new Date("2026-10-19T22:00:00.000Z"),
        endDate: new Date("2026-11-16T23:00:00.000Z"),
        rrule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH;UNTIL=20261116",
      }),
    });
    expect(taskCreate).toHaveBeenCalledTimes(16);
    expect(taskCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        userId: "user-1",
        title: "Curso LPIC-1",
        recurringRuleId: "rule-1",
      }),
    }));
    expect(result.response).toContain("16 ocurrencias");
    expect(result.events).toHaveLength(16);
  });
});
