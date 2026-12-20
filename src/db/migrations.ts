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
  // 3 : phases 3 a 6 (onboarding, tickets, engagement, economie, formulaires, white-label)
  `
  CREATE TABLE reaction_roles (
    guild_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    emoji TEXT NOT NULL,
    role_id TEXT NOT NULL,
    PRIMARY KEY (message_id, emoji)
  );
  CREATE TABLE persistent_roles (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    roles TEXT NOT NULL,
    saved_at INTEGER NOT NULL,
    PRIMARY KEY (guild_id, user_id)
  );
  CREATE TABLE suggestions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    message_id TEXT,
    author_id TEXT NOT NULL,
    content TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    staff_note TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE suggestion_votes (
    suggestion_id INTEGER NOT NULL,
    user_id TEXT NOT NULL,
    vote INTEGER NOT NULL,
    PRIMARY KEY (suggestion_id, user_id)
  );
  CREATE TABLE invite_joins (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    inviter_id TEXT,
    code TEXT,
    joined_at INTEGER NOT NULL,
    left_at INTEGER,
    fake INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX idx_invite_joins ON invite_joins (guild_id, inviter_id);
  CREATE TABLE tickets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    number INTEGER NOT NULL,
    channel_id TEXT,
    owner_id TEXT NOT NULL,
    category TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    claimed_by TEXT,
    priority TEXT NOT NULL DEFAULT 'medium',
    answers TEXT NOT NULL DEFAULT '[]',
    rating INTEGER,
    transcript_id TEXT,
    created_at INTEGER NOT NULL,
    closed_at INTEGER,
    closed_by TEXT
  );
  CREATE INDEX idx_tickets_channel ON tickets (channel_id);
  CREATE TABLE transcripts (
    id TEXT PRIMARY KEY,
    guild_id TEXT NOT NULL,
    ticket_id INTEGER NOT NULL,
    html TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE bumps (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    last_at INTEGER NOT NULL,
    PRIMARY KEY (guild_id, user_id)
  );
  CREATE TABLE levels (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    xp INTEGER NOT NULL DEFAULT 0,
    level INTEGER NOT NULL DEFAULT 0,
    prestige INTEGER NOT NULL DEFAULT 0,
    messages INTEGER NOT NULL DEFAULT 0,
    voice_minutes INTEGER NOT NULL DEFAULT 0,
    last_xp_at INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (guild_id, user_id)
  );
  CREATE INDEX idx_levels_rank ON levels (guild_id, prestige DESC, xp DESC);
  CREATE TABLE giveaways (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    message_id TEXT,
    prize TEXT NOT NULL,
    winners INTEGER NOT NULL,
    host_id TEXT NOT NULL,
    requirements TEXT NOT NULL DEFAULT '{}',
    ends_at INTEGER NOT NULL,
    ended INTEGER NOT NULL DEFAULT 0,
    winner_ids TEXT NOT NULL DEFAULT '[]'
  );
  CREATE TABLE giveaway_entries (
    giveaway_id INTEGER NOT NULL,
    user_id TEXT NOT NULL,
    PRIMARY KEY (giveaway_id, user_id)
  );
  CREATE TABLE quest_progress (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    quest_id TEXT NOT NULL,
    period TEXT NOT NULL,
    progress INTEGER NOT NULL DEFAULT 0,
    completed INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (guild_id, user_id, quest_id, period)
  );
  CREATE TABLE activity (
    guild_id TEXT NOT NULL,
    day TEXT NOT NULL,
    hour INTEGER NOT NULL,
    channel_id TEXT NOT NULL,
    messages INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (guild_id, day, hour, channel_id)
  );
  CREATE TABLE daily_members (
    guild_id TEXT NOT NULL,
    day TEXT NOT NULL,
    joins INTEGER NOT NULL DEFAULT 0,
    leaves INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (guild_id, day)
  );
  CREATE TABLE polls (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    message_id TEXT,
    author_id TEXT NOT NULL,
    question TEXT NOT NULL,
    options TEXT NOT NULL,
    anonymous INTEGER NOT NULL DEFAULT 0,
    multiple INTEGER NOT NULL DEFAULT 0,
    ends_at INTEGER,
    ended INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE poll_votes (
    poll_id INTEGER NOT NULL,
    user_id TEXT NOT NULL,
    option INTEGER NOT NULL,
    PRIMARY KEY (poll_id, user_id, option)
  );
  CREATE TABLE economy (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    balance INTEGER NOT NULL DEFAULT 0,
    last_daily INTEGER NOT NULL DEFAULT 0,
    daily_streak INTEGER NOT NULL DEFAULT 0,
    last_work INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (guild_id, user_id)
  );
  CREATE TABLE inventory (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    item_id TEXT NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (guild_id, user_id, item_id)
  );
  CREATE TABLE appeals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    username TEXT NOT NULL,
    sanction TEXT NOT NULL,
    message TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    response TEXT,
    handled_by TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE applications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    form_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    answers TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    channel_id TEXT,
    message_id TEXT,
    handled_by TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE whitelabel (
    guild_id TEXT PRIMARY KEY,
    token TEXT NOT NULL,
    status_text TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL
  );
  `,
  // Reglages globaux du bot (statut...), cle -> JSON
  `
  CREATE TABLE bot_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
  `,
  // Anti double compte : empreintes d'IP (HMAC) vues a la verification web
  `
  CREATE TABLE verify_ips (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    ip_hash TEXT NOT NULL,
    seen_at INTEGER NOT NULL,
    PRIMARY KEY (guild_id, user_id, ip_hash)
  );
  CREATE INDEX verify_ips_hash ON verify_ips (guild_id, ip_hash);
  `,
  // +afk : membres absents (raison, depuis quand, pseudo d'avant)
  `
  CREATE TABLE afk (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    reason TEXT,
    since INTEGER NOT NULL,
    old_nick TEXT,
    nick_changed INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (guild_id, user_id)
  );
  `,
  // Grades du staff : periodes d'essai apres un +rankup
  `
  CREATE TABLE rank_trials (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    from_role TEXT,
    to_role TEXT NOT NULL,
    moderator_id TEXT NOT NULL,
    ends_at INTEGER NOT NULL,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX rank_trials_user ON rank_trials (guild_id, user_id, status);
  `,
  // Historique des journaux, consultable dans le panel par le staff.
  `
  CREATE TABLE web_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    category TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX web_logs_guild_date ON web_logs (guild_id, created_at DESC, id DESC);
  `,
  // Economie avancee : banque, metiers, cooldowns, animaux et entreprises.
  `
  ALTER TABLE economy ADD COLUMN bank_balance INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE economy ADD COLUMN last_weekly INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE economy ADD COLUMN work_count INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE economy ADD COLUMN work_earned INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE economy ADD COLUMN job_id INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE economy ADD COLUMN prison_until INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE economy ADD COLUMN shield_until INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE economy ADD COLUMN buff_type TEXT;
  ALTER TABLE economy ADD COLUMN buff_percent INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE economy ADD COLUMN buff_until INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE economy ADD COLUMN buff_uses INTEGER NOT NULL DEFAULT 0;

  CREATE TABLE economy_cooldowns (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    action TEXT NOT NULL,
    subject_id TEXT NOT NULL DEFAULT '',
    expires_at INTEGER NOT NULL,
    PRIMARY KEY (guild_id, user_id, action, subject_id)
  );
  CREATE INDEX economy_cooldowns_expiry ON economy_cooldowns (expires_at);

  CREATE TABLE pets (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    rank INTEGER NOT NULL,
    name TEXT NOT NULL,
    level INTEGER NOT NULL DEFAULT 1,
    xp INTEGER NOT NULL DEFAULT 0,
    hunger INTEGER NOT NULL DEFAULT 100,
    mood INTEGER NOT NULL DEFAULT 100,
    updated_at INTEGER NOT NULL,
    last_fed_at INTEGER NOT NULL DEFAULT 0,
    last_played_at INTEGER NOT NULL DEFAULT 0,
    last_collected_at INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (guild_id, user_id)
  );

  CREATE TABLE companies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL,
    ceo_id TEXT NOT NULL,
    balance INTEGER NOT NULL DEFAULT 0,
    level INTEGER NOT NULL DEFAULT 1,
    xp INTEGER NOT NULL DEFAULT 0,
    last_work_at INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    UNIQUE (guild_id, name_key)
  );
  CREATE TABLE company_members (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('ceo', 'employee')),
    joined_at INTEGER NOT NULL,
    PRIMARY KEY (guild_id, user_id)
  );
  CREATE INDEX company_members_company ON company_members (company_id);
  CREATE TABLE company_invites (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    guild_id TEXT NOT NULL,
    target_user_id TEXT NOT NULL,
    created_by TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
  );
  CREATE INDEX company_invites_pending ON company_invites (guild_id, target_user_id, status);
  `,
  // +last ping : derniers messages qui ont mentionne un membre
  `
  CREATE TABLE pings (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    author_id TEXT NOT NULL,
    content TEXT NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (guild_id, user_id, message_id)
  );
  CREATE INDEX pings_user ON pings (guild_id, user_id, at);
  `,
  `
  CREATE TABLE channel_locks (
    guild_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    lock_token TEXT NOT NULL,
    previous TEXT NOT NULL,
    PRIMARY KEY (guild_id, channel_id)
  );
  `,
  `
  ALTER TABLE web_logs ADD COLUMN channel_id TEXT;
  ALTER TABLE web_logs ADD COLUMN actor_id TEXT;
  ALTER TABLE appeals ADD COLUMN handled_at INTEGER;
  ALTER TABLE applications ADD COLUMN handled_at INTEGER;
  CREATE INDEX web_logs_guild_actor ON web_logs (guild_id, actor_id, created_at DESC);
  CREATE INDEX web_logs_guild_channel ON web_logs (guild_id, channel_id, created_at DESC);

  CREATE TABLE staff_actions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    action TEXT NOT NULL,
    target TEXT NOT NULL DEFAULT '',
    details TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );
  CREATE INDEX staff_actions_guild_date ON staff_actions (guild_id, created_at DESC);

  CREATE TABLE config_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    name TEXT NOT NULL,
    data TEXT NOT NULL,
    created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX config_templates_guild ON config_templates (guild_id, created_at DESC);

  CREATE TABLE shop_purchases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    item_id TEXT NOT NULL,
    item_name TEXT NOT NULL,
    price INTEGER NOT NULL,
    currency TEXT NOT NULL,
    role_id TEXT,
    status TEXT NOT NULL DEFAULT 'completed',
    refunded_by TEXT,
    created_at INTEGER NOT NULL,
    refunded_at INTEGER
  );
  CREATE INDEX shop_purchases_user ON shop_purchases (guild_id, user_id, created_at DESC);

  CREATE TABLE community_goals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    target INTEGER NOT NULL,
    progress INTEGER NOT NULL DEFAULT 0,
    channel_id TEXT,
    excluded_channels TEXT NOT NULL DEFAULT '[]',
    reward_coins INTEGER NOT NULL DEFAULT 0,
    reward_xp INTEGER NOT NULL DEFAULT 0,
    starts_at INTEGER NOT NULL,
    ends_at INTEGER NOT NULL,
    last_notice INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active'
  );
  CREATE INDEX community_goals_active ON community_goals (guild_id, status, starts_at, ends_at);
  CREATE TABLE community_goal_members (
    goal_id INTEGER NOT NULL,
    user_id TEXT NOT NULL,
    progress INTEGER NOT NULL DEFAULT 0,
    last_at INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (goal_id, user_id)
  );

  CREATE TABLE seasonal_scores (
    guild_id TEXT NOT NULL,
    season_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    xp INTEGER NOT NULL DEFAULT 0,
    coins INTEGER NOT NULL DEFAULT 0,
    work INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (guild_id, season_id, user_id)
  );
  CREATE INDEX seasonal_scores_rank ON seasonal_scores (guild_id, season_id, xp DESC, coins DESC);
  CREATE TABLE community_seasons (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    name TEXT NOT NULL,
    starts_at INTEGER NOT NULL,
    ends_at INTEGER NOT NULL,
    reward_coins INTEGER NOT NULL DEFAULT 0,
    reward_second INTEGER NOT NULL DEFAULT 0,
    reward_third INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active'
  );
  CREATE INDEX community_seasons_active ON community_seasons (guild_id, status, ends_at);

  CREATE TABLE security_alert_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    actor_id TEXT,
    details TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );
  CREATE INDEX security_alert_events_window ON security_alert_events (guild_id, kind, created_at DESC);
  CREATE TABLE security_alert_state (
    guild_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    last_alert_at INTEGER NOT NULL,
    PRIMARY KEY (guild_id, kind)
  );
  `,
];
