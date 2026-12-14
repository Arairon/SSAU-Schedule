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
  getInstance: () => database
}
