import { Database } from "bun:sqlite"
import { mkdirSync } from "node:fs"

function initDb() {
  mkdirSync("data", { recursive: true })
  const db = new Database("data/data.sqlite", {
    safeIntegers: true,
    create: true,
  })

  db.run(`
  CREATE TABLE IF NOT EXISTS key_value_store (
    "key" VARCHAR(255) PRIMARY KEY,
    "value" TEXT NOT NULL
  );
  `)

  return db
}

const database = initDb()

type StateLeaf = { default: unknown }
type StateNode = { [key: string]: StateLeaf | StateNode }

type InferLeaf<L extends StateLeaf> = L extends { default: infer T } ? T : never
export type InferState<N extends StateNode> = {
  [K in keyof N & string]: N[K] extends StateLeaf
  ? InferLeaf<N[K]>
  : InferState<N[K] & StateNode>
}

export type StateKind = "boolean" | "number" | "string" | "array" | "json"

export type StateEntry = {
  path: string // dotted path state.admin.forwardDms
  key: string // Underlying key_value_store key, e.g. "state-admin-forwardDms" 
  kind: StateKind
  get: () => unknown
  set: (value: unknown) => void
}

function isLeaf(node: StateLeaf | StateNode): node is StateLeaf {
  return typeof node === "object" && node !== null && "default" in node
}

function kindOf(value: unknown): StateKind {
  if (typeof value === "boolean") return "boolean"
  if (typeof value === "number") return "number"
  if (typeof value === "string") return "string"
  if (Array.isArray(value)) return "array"
  return "json"
}

function readLeaf<T>(key: string, fallback: T): T {
  const row = database
    .query('SELECT "value" FROM key_value_store WHERE "key" = ?')
    .get(key) as { value: string } | null

  if (!row) return fallback
  try {
    return JSON.parse(row.value) as T
  } catch {
    return fallback
  }
}

function writeLeaf(key: string, value: unknown) {
  database
    .query(
      `INSERT INTO key_value_store ("key", "value") VALUES (?, ?)
             ON CONFLICT ("key") DO UPDATE SET "value" = excluded."value"`,
    )
    .run(key, JSON.stringify(value))
}

const leaves = new Map<string, StateEntry>()

export function buildState<N extends StateNode>(
  schema: N,
  path = "",
  registry: Map<string, StateEntry> = leaves,
): InferState<N> {
  const out: Record<string, unknown> = {}
  for (const [name, node] of Object.entries(schema)) {
    const nodePath = path ? `${path}.${name}` : name
    if (isLeaf(node)) {
      const key = `state-${nodePath.replace(/\./g, "-")}`
      const kind = kindOf(node.default)
      const entry: StateEntry = {
        path: nodePath,
        key,
        kind,
        get: () => readLeaf(key, node.default),
        set: (value: unknown) => writeLeaf(key, value),
      }
      registry.set(nodePath, entry)
      Object.defineProperty(out, name, {
        enumerable: true,
        ...({ get: entry.get, set: entry.set } as PropertyDescriptor),
      })
    } else {
      out[name] = buildState(node, nodePath, registry)
    }
  }
  return out as InferState<N>
}

export const stateSchema = {
  admin: {
    forwardDms: { default: false },
    forwardRepliesToDms: { default: false },
  },
  flags: {
    webappEnabled: { default: false },
    webappPreviewEnabled: { default: false }, // allows /app idontcare
  },
} satisfies StateNode

export type State = InferState<typeof stateSchema>

export const state = buildState(stateSchema)

export const db = {
  getInstance: () => database,
  state,
}

export function resolveStateEntry(path: string): StateEntry | undefined {
  let node: StateLeaf | StateNode = stateSchema
  for (const segment of path.split(".")) {
    if (isLeaf(node)) return undefined
    const next: StateLeaf | StateNode | undefined = node[segment]
    if (next === undefined) return undefined
    node = next
  }
  return isLeaf(node) ? leaves.get(path) : undefined
}

export function listStatePaths(): string[] {
  return [...leaves.keys()].sort()
}
