import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";

function initDb() {
  mkdirSync("data", { recursive: true })
  const db = new Database("data/data.sqlite", { safeIntegers: true, create: true });

  db.run(`
  CREATE TABLE IF NOT EXISTS key_value_store (
    "key" VARCHAR(255) PRIMARY KEY,
    "value" TEXT NOT NULL
  );
  `);

  return db
}

const database = initDb()

function getStateToggleValue(key: string) {
  const row = database
    .query('SELECT "value" FROM key_value_store WHERE "key" = ?')
    .get(key) as { value: string } | null

  return row?.value === "true"
}

function setStateToggleValue(key: string, value: boolean) {
  database
    .query(
      `INSERT INTO key_value_store ("key", "value") VALUES (?, ?)
             ON CONFLICT ("key") DO UPDATE SET "value" = excluded."value"`,
    )
    .run(key, String(value))
}

export const db = {
  getInstance: () => database,
  state: {
    admin: {
      get forwardDms(): boolean {
        return getStateToggleValue("state-admin-forwardDms")
      },
      set forwardDms(value: boolean) {
        setStateToggleValue("state-admin-forwardDms", value)
      },
      get forwardRepliesToDms(): boolean {
        return getStateToggleValue("state-admin-forwardRepliesToDms")
      },
      set forwardRepliesToDms(value: boolean) {
        setStateToggleValue("state-admin-forwardRepliesToDms", value)
      },
    },
    flags: {
      get webappEnabled(): boolean {
        return getStateToggleValue("state-flags-webappEnabled")
      },
      set webappEnabled(value: boolean) {
        setStateToggleValue("state-flags-webappEnabled", value)
      },
      // Allows the '/app idontcare' preview bypass only; has no effect on
      // the '/start [code]' webapp login flow.
      get webappPreviewEnabled(): boolean {
        return getStateToggleValue("state-flags-webappPreviewEnabled")
      },
      set webappPreviewEnabled(value: boolean) {
        setStateToggleValue("state-flags-webappPreviewEnabled", value)
      },
    },
  }
}

export const state = db.state
