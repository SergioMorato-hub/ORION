import { PrismaClient } from "@prisma/client";
import { isProduction } from "@/config/env.js";

/**
 * Singleton de PrismaClient. En desarrollo se cuelga de `globalThis`
 * para sobrevivir al hot-reload de tsx watch sin agotar el pool de conexiones.
 */
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: isProduction ? ["error", "warn"] : ["warn", "error"],
  });

if (!isProduction) {
  globalForPrisma.prisma = prisma;
}

export async function disconnectPrisma() {
  await prisma.$disconnect();
}
