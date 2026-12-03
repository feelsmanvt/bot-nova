/**
 * Migrations SQL, appliquees dans l'ordre. Ne jamais modifier une migration deja publiee :
 * ajouter une nouvelle entree a la fin du tableau.
 */
export const migrations: string[] = [
  // 1 : socle (configuration par serveur, sanctions, taches planifiees)
  `
  CREATE TABLE guild_config (
    guild_id TEXT PRIMARY KEY,
    data TEXT NOT NULL DEFAULT '{}',
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE mod_cases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    case_number INTEGER NOT NULL,
    type TEXT NOT NULL,
    user_id TEXT NOT NULL,
    moderator_id TEXT NOT NULL,
    reason TEXT,
    points INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER,
    expires_at INTEGER,
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    UNIQUE (guild_id, case_number)
  );
  CREATE INDEX idx_mod_cases_user ON mod_cases (guild_id, user_id);

  CREATE TABLE scheduled_tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL,
    guild_id TEXT NOT NULL,
    payload TEXT NOT NULL DEFAULT '{}',
    run_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_scheduled_tasks_run_at ON scheduled_tasks (run_at);
  `,
  // 2 : securite (verrouillage anti-raid, sauvegardes du serveur)
  `
  CREATE TABLE lockdown_state (
    guild_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    previous TEXT NOT NULL,
    PRIMARY KEY (guild_id, channel_id)
  );
  CREATE TABLE raid_state (
    guild_id TEXT PRIMARY KEY,
    active INTEGER NOT NULL DEFAULT 0,
    previous_verification_level INTEGER,
    started_at INTEGER,
    reason TEXT
  );
  CREATE TABLE backups (
    code TEXT PRIMARY KEY,
    guild_id TEXT NOT NULL,
    guild_name TEXT NOT NULL,
    created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    data TEXT NOT NULL
  );
  CREATE INDEX idx_backups_guild ON backups (guild_id, created_at);
  `,
];
