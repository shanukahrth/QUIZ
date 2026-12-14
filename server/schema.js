'use strict';
// Portable DDL: runs unchanged on SQLite and PostgreSQL. All timestamps are BIGINT epoch milliseconds.
module.exports = [
`CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
`CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, name TEXT NOT NULL, role TEXT NOT NULL,
  pass_hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at BIGINT NOT NULL, last_login BIGINT)`,
`CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at BIGINT NOT NULL, expires_at BIGINT NOT NULL, ip TEXT)`,
`CREATE TABLE IF NOT EXISTS exams (
  id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL, description TEXT, instructions TEXT,
  id_prefix TEXT NOT NULL DEFAULT 'QZ', status TEXT NOT NULL DEFAULT 'published',
  registration_active INTEGER NOT NULL DEFAULT 0, reg_open_at BIGINT, reg_close_at BIGINT,
  exam_state TEXT NOT NULL DEFAULT 'scheduled', exam_open_at BIGINT, exam_close_at BIGINT,
  duration_sec INTEGER NOT NULL DEFAULT 1200, max_participants INTEGER, num_questions INTEGER NOT NULL DEFAULT 40,
  shuffle_questions INTEGER NOT NULL DEFAULT 1, shuffle_options INTEGER NOT NULL DEFAULT 1,
  marks_per_question DOUBLE PRECISION NOT NULL DEFAULT 1, finalists_count INTEGER NOT NULL DEFAULT 10,
  public_results INTEGER NOT NULL DEFAULT 0, created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL)`,
`CREATE TABLE IF NOT EXISTS questions (
  id TEXT PRIMARY KEY, round TEXT NOT NULL, qnum INTEGER NOT NULL, text TEXT NOT NULL,
  opt_a TEXT NOT NULL, opt_b TEXT NOT NULL, opt_c TEXT NOT NULL, opt_d TEXT NOT NULL,
  correct TEXT NOT NULL, qtype TEXT NOT NULL DEFAULT 'single', batch TEXT, created_at BIGINT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0)`,
`CREATE TABLE IF NOT EXISTS exam_questions (
  exam_id TEXT NOT NULL, question_id TEXT NOT NULL, position INTEGER NOT NULL, PRIMARY KEY (exam_id, question_id))`,
`CREATE TABLE IF NOT EXISTS participants (
  id TEXT PRIMARY KEY, exam_id TEXT NOT NULL, code TEXT NOT NULL UNIQUE, full_name TEXT NOT NULL, nic TEXT NOT NULL, nic_norm TEXT NOT NULL,
  mobile TEXT NOT NULL, email TEXT NOT NULL, organisation TEXT NOT NULL, pin_hash TEXT NOT NULL, registered_at BIGINT NOT NULL, ip TEXT,
  failed_logins INTEGER NOT NULL DEFAULT 0, locked_until BIGINT NOT NULL DEFAULT 0)`,
`CREATE UNIQUE INDEX IF NOT EXISTS ux_participant_nic ON participants (exam_id, nic_norm)`,
`CREATE TABLE IF NOT EXISTS participant_sessions (
  token_hash TEXT PRIMARY KEY, participant_id TEXT NOT NULL, created_at BIGINT NOT NULL, expires_at BIGINT NOT NULL,
  ip TEXT, ua TEXT, active INTEGER NOT NULL DEFAULT 1)`,
`CREATE INDEX IF NOT EXISTS ix_psess_part ON participant_sessions (participant_id)`,
`CREATE TABLE IF NOT EXISTS attempts (
  id TEXT PRIMARY KEY, exam_id TEXT NOT NULL, participant_id TEXT NOT NULL, status TEXT NOT NULL,
  started_at BIGINT NOT NULL, deadline_at BIGINT NOT NULL, submitted_at BIGINT, finalized_at BIGINT, submit_reason TEXT,
  question_order TEXT NOT NULL, option_perm TEXT NOT NULL,
  total_q INTEGER NOT NULL DEFAULT 0, correct INTEGER, incorrect INTEGER, unanswered INTEGER,
  score DOUBLE PRECISION, percentage DOUBLE PRECISION, time_taken_ms BIGINT, last_seen_at BIGINT, start_ip TEXT, start_ua TEXT)`,
`CREATE UNIQUE INDEX IF NOT EXISTS ux_attempt_one ON attempts (participant_id) WHERE status <> 'voided'`,
`CREATE INDEX IF NOT EXISTS ix_attempt_exam ON attempts (exam_id, status)`,
`CREATE TABLE IF NOT EXISTS answers (
  attempt_id TEXT NOT NULL, question_id TEXT NOT NULL, chosen_pos INTEGER, chosen_orig TEXT, seq BIGINT NOT NULL, saved_at BIGINT NOT NULL,
  PRIMARY KEY (attempt_id, question_id))`,
`CREATE TABLE IF NOT EXISTS finalists (
  exam_id TEXT NOT NULL, participant_id TEXT NOT NULL, status TEXT NOT NULL, team TEXT, rank_snapshot INTEGER,
  score_snapshot DOUBLE PRECISION, time_snapshot BIGINT, approved_by TEXT, approved_at BIGINT, transferred_at BIGINT,
  PRIMARY KEY (exam_id, participant_id))`,
`CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY, at BIGINT NOT NULL, actor_type TEXT NOT NULL, actor_id TEXT, exam_id TEXT, participant_id TEXT,
  event TEXT NOT NULL, detail TEXT, ip TEXT)`,
`CREATE INDEX IF NOT EXISTS ix_audit_at ON audit_log (at)`,
`CREATE INDEX IF NOT EXISTS ix_audit_exam ON audit_log (exam_id, at)`
];
