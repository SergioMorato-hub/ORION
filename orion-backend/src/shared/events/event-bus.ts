import { EventEmitter } from "node:events";
import { logger } from "@/shared/logging/logger.js";

/**
 * Event bus interno in-process (ARCHITECTURE.md §3).
 * Fase 2: implementación mínima sobre EventEmitter, suficiente para
 * desacoplar módulos (analytics, notificaciones futuras) de quien
 * dispara el evento. Si la escala lo exige más adelante, se puede
 * sustituir por un backend distribuido sin cambiar los `emit`/`on`
 * de los módulos de dominio.
 */
export type DomainEventName =
  | "user.registered"
  | "user.login"
  | "task.created"
  | "task.completed"
  | "task.updated"
  | "task.deleted"
  | "habit.completed"
  | "goal.updated"
  | "message.received"
  | "plan.created";

export interface DomainEvent<T = unknown> {
  name: DomainEventName;
  userId: string;
  payload: T;
  occurredAt: Date;
}

class EventBus {
  private emitter = new EventEmitter();

  emit<T>(name: DomainEventName, userId: string, payload: T): void {
    const event: DomainEvent<T> = { name, userId, payload, occurredAt: new Date() };
    logger.debug({ event: name, userId }, "domain event emitted");
    this.emitter.emit(name, event);
  }

  on<T>(name: DomainEventName, handler: (event: DomainEvent<T>) => void | Promise<void>): void {
    this.emitter.on(name, handler);
  }
}

export const eventBus = new EventBus();
