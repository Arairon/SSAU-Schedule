import { Database } from "bun:sqlite";
import log from "./logger";
import z from "zod";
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
  }
}

export const state = db.state
