import type { StorageAdapter } from "grammy"
import type { Database } from "bun:sqlite"

export interface BunSQLiteAdapterOptions {
  tableName: string
}

export class BunSQLiteAdapter<T> implements StorageAdapter<T> {
  private readonly db: Database
  private readonly tableName: string

  constructor(db: Database, options: BunSQLiteAdapterOptions) {
    this.db = db
    this.tableName = this.quoteIdentifier(options.tableName)
  }

  read(key: string): T | undefined {
    const session = this.db
      .query(`SELECT "value" FROM ${this.tableName} WHERE "key" = ?`)
      .get(key) as { value?: unknown } | null

    if (typeof session?.value !== "string") {
      return undefined
    }

    return JSON.parse(session.value) as T
  }

  write(key: string, value: T): void {
    this.db
      .query(
        `INSERT INTO ${this.tableName} ("key", "value") VALUES (?, ?)
         ON CONFLICT ("key") DO UPDATE SET "value" = excluded."value"`,
      )
      .run(key, JSON.stringify(value))
  }

  delete(key: string): void {
    this.db
      .query(`DELETE FROM ${this.tableName} WHERE "key" = ?`)
      .run(key)
  }

  private quoteIdentifier(identifier: string): string {
    return `"${identifier.replaceAll('"', '""')}"`
  }
}
