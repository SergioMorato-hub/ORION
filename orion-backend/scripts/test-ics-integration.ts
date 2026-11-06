import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { PrismaClient } from "@prisma/client";

const databaseName = "orion_ics_test";
const databaseUser = "orion_ics_test";
const databasePort = "55432";
const backendRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

config({ path: resolve(backendRoot, ".env.test") });

function getTestDatabaseUrl(): string {
  const value = process.env.ICS_TEST_DATABASE_URL;
  if (!value) {
    throw new Error(
      "Set ICS_TEST_DATABASE_URL to the dedicated local PostgreSQL integration-test database.",
    );
  }
  const url = new URL(value);
  if (
    url.hostname !== "127.0.0.1"
    || url.port !== databasePort
    || url.pathname !== `/${databaseName}`
    || decodeURIComponent(url.username) !== databaseUser
  ) {
    throw new Error(
      `Refusing database access: only ${databaseUser}@127.0.0.1:${databasePort}/${databaseName} is permitted.`,
    );
  }
  return value;
}

async function assertDatabaseIdentity(url: string): Promise<void> {
  const database = new PrismaClient({ datasources: { db: { url } } });
  try {
    const identity = await database.$queryRaw<Array<{ databaseName: string; databaseUser: string }>>`
      SELECT current_database() AS "databaseName", current_user AS "databaseUser"
    `;
    if (
      identity[0]?.databaseName !== databaseName
      || identity[0]?.databaseUser !== databaseUser
    ) {
      throw new Error(
        "Refusing to run migrations or tests because PostgreSQL did not confirm the dedicated ICS test database identity.",
      );
    }
  } finally {
    await database.$disconnect();
  }
}

function runNodeScript(scriptPath: string, args: string[]) {
  execFileSync(process.execPath, [scriptPath, ...args], {
    cwd: backendRoot,
    env: process.env,
    stdio: "inherit",
  });
}

async function main() {
  const url = getTestDatabaseUrl();
  process.env.NODE_ENV = "test";
  process.env.DATABASE_URL = url;
  await assertDatabaseIdentity(url);

  runNodeScript(resolve(backendRoot, "node_modules", "prisma", "build", "index.js"), [
    "migrate",
    "deploy",
  ]);
  runNodeScript(resolve(backendRoot, "node_modules", "vitest", "vitest.mjs"), [
    "run",
    "src/modules/calendar/ics-import.postgres.integration.test.ts",
  ]);
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "ICS integration test runner failed.");
  process.exitCode = 1;
});
