import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { config } from "../config";
import { migrations } from "./migrations";

let instance: DatabaseSync | null = null;

/** Ouvre (une seule fois) la base SQLite et applique les migrations manquantes. */
export function db(): DatabaseSync {
  if (instance) return instance;
  const file = config.databasePath;
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const database = new DatabaseSync(file);
  database.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  migrate(database);
  instance = database;
  return database;
}

function migrate(database: DatabaseSync): void {
  database.exec("CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)");
  const row = database.prepare("SELECT version FROM schema_version").get() as { version: number } | undefined;
  let current = row?.version ?? 0;
  if (!row) database.prepare("INSERT INTO schema_version (version) VALUES (0)").run();
  for (const [index, sql] of migrations.entries()) {
    const version = index + 1;
    if (version <= current) continue;
    database.exec("BEGIN");
    try {
      database.exec(sql);
      database.prepare("UPDATE schema_version SET version = ?").run(version);
      database.exec("COMMIT");
      current = version;
    } catch (err) {
      database.exec("ROLLBACK");
      throw new Error(`Migration ${version} echouee : ${(err as Error).message}`);
    }
  }
}

/** Ferme la base (utile pour les tests et l'arret propre). */
export function closeDb(): void {
  instance?.close();
  instance = null;
}
