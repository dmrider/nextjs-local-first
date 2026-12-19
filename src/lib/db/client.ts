import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { config } from "@/lib/config";

// Stashed on globalThis so Next.js dev-server hot reloads reuse the same
// handle instead of opening a new one on every module re-evaluation.
const globalForDb = globalThis as unknown as { __localFirstDb?: DatabaseSync };

function toPlainRow<T>(row: T): T {
  // node:sqlite returns rows as null-prototype objects
  // (`Object.create(null)`). React 19 refuses to serialize those across
  // a Server -> Client Component prop boundary ("Only plain objects...
  // null prototypes are not supported"), which is a silent trap the
  // first time any query result gets passed to a client component. Spread
  // strips the null prototype (rows are flat, so a shallow copy is
  // enough) -- fixed once here instead of at every call site.
  return row && typeof row === "object" ? ({ ...row } as T) : row;
}

/** Wraps `db.prepare` so every `.all()`/`.get()` result is a plain object -- see toPlainRow. */
function withPlainResults(db: DatabaseSync): DatabaseSync {
  const originalPrepare = db.prepare.bind(db);
  db.prepare = ((sql: string) => {
    const statement = originalPrepare(sql);
    const originalAll = statement.all.bind(statement);
    const originalGet = statement.get.bind(statement);
    statement.all = ((...args: unknown[]) =>
      (originalAll(...(args as never[])) as unknown[]).map(toPlainRow)) as typeof statement.all;
    statement.get = ((...args: unknown[]) => toPlainRow(originalGet(...(args as never[])))) as typeof statement.get;
    return statement;
  }) as typeof db.prepare;
  return db;
}

// Transaction bookkeeping lives on globalThis next to the handle, for the same
// reason: Next.js can evaluate this module more than once, and a nested
// withTransaction() must see the depth set by its caller.
interface TxState {
  depth: number;
  savepoints: number;
  afterCommit: (() => void)[];
}
const globalForTx = globalThis as unknown as { __localFirstTx?: TxState };
function txState(): TxState {
  return (globalForTx.__localFirstTx ??= { depth: 0, savepoints: 0, afterCommit: [] });
}

/**
 * Runs `fn` in one write transaction: everything it does commits together or
 * not at all. Calls nest (an inner call becomes a SAVEPOINT), so a function
 * that needs atomicity on its own can still be composed into a larger
 * transaction -- which is how a change and its audit entry share one.
 *
 * `fn` must be synchronous. The app has one connection, so a transaction held
 * open across an `await` would sweep in other requests' writes; hash the
 * password, read the upload and so on *before* calling this.
 */
export function withTransaction<T>(fn: () => T): T {
  const db = getDb();
  const tx = txState();

  if (tx.depth > 0) {
    const name = `sp_${++tx.savepoints}`;
    const queued = tx.afterCommit.length;
    db.exec(`SAVEPOINT ${name}`);
    tx.depth++;
    try {
      const result = fn();
      assertSynchronous(result);
      db.exec(`RELEASE ${name}`);
      return result;
    } catch (error) {
      tx.afterCommit.length = queued; // work done inside the savepoint never happened
      db.exec(`ROLLBACK TO ${name}`);
      db.exec(`RELEASE ${name}`);
      throw error;
    } finally {
      tx.depth--;
    }
  }

  // IMMEDIATE takes the write lock up front, so a read-then-write sequence
  // inside cannot fail halfway with SQLITE_BUSY while upgrading the lock.
  db.exec("BEGIN IMMEDIATE");
  tx.depth = 1;
  tx.afterCommit = [];
  let result: T;
  try {
    result = fn();
    assertSynchronous(result);
    db.exec("COMMIT");
  } catch (error) {
    tx.depth = 0;
    tx.afterCommit = [];
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
  tx.depth = 0;
  const callbacks = tx.afterCommit;
  tx.afterCommit = [];
  for (const callback of callbacks) {
    try {
      callback();
    } catch (error) {
      // The data is already committed; a failed side effect must not look like a failed change.
      console.error("afterCommit callback failed:", error);
    }
  }
  return result;
}

function assertSynchronous(result: unknown): void {
  if (result && typeof (result as { then?: unknown }).then === "function") {
    throw new Error("withTransaction callback must be synchronous (do not await inside it).");
  }
}

/**
 * Runs `fn` once the outermost transaction commits, and never if it rolls
 * back. Outside a transaction it runs immediately. For side effects that
 * cannot be undone, such as deleting a file: the row is gone and the audit
 * entry is written before the file is touched.
 */
export function afterCommit(fn: () => void): void {
  const tx = txState();
  if (tx.depth === 0) fn();
  else tx.afterCommit.push(fn);
}

export function getDb(): DatabaseSync {
  if (globalForDb.__localFirstDb) return globalForDb.__localFirstDb;

  mkdirSync(path.dirname(config.databasePath), { recursive: true });
  const db = new DatabaseSync(config.databasePath);
  // Set first: switching a new file to WAL also takes a lock, and several
  // processes opening a fresh database at once (the migration test, `next build`
  // workers) would otherwise fail here with "database is locked" at once.
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  // WAL allows concurrent readers alongside one writer, but doesn't by
  // itself help two writers that land in the same instant -- node:sqlite's
  // busy_timeout defaults to 0 (fail immediately on SQLITE_BUSY instead of
  // retrying). Hit this for real: 5 separate `tsx` processes each opening
  // their own connection and inserting within the same millisecond threw
  // "database is locked". This makes a writer retry for up to 5s instead
  // of failing instantly -- cheap insurance, since normal single-process
  // UI usage never waits anywhere near that long anyway. (Set above, before
  // the WAL switch.)
  withPlainResults(db);

  globalForDb.__localFirstDb = db;
  return db;
}
