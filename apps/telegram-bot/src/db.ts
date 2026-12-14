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

export const db = {
  getInstance: () => database,
  state: {
    admin: {
      get forwardDms(): boolean {
        const row = database
          .query('SELECT "value" FROM key_value_store WHERE "key" = ?')
          .get("state-admin-forwardDms") as { value: string } | null

        return row?.value === "true"
      },
      set forwardDms(value: boolean) {
        database
          .query(
            `INSERT INTO key_value_store ("key", "value") VALUES (?, ?)
             ON CONFLICT ("key") DO UPDATE SET "value" = excluded."value"`,
          )
          .run("state-admin-forwardDms", String(value))
      },
    },
  }
}

export const state = db.state
