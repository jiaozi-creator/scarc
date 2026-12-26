import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { getScarcDir } from './config.js';
import type {
  ConflictRecord,
  ConflictStatus,
  EvalRunReport,
  ExperienceIR,
  ScarEpisode,
  SkillStatus,
} from './types.js';

export class ScarcStore {
  private db: DatabaseSync;
  public readonly dbPath: string;

  constructor(projectRoot: string) {
    const dir = getScarcDir(projectRoot);
    fs.mkdirSync(dir, { recursive: true });
    this.dbPath = path.join(dir, 'scarc.db');
    this.db = new DatabaseSync(this.dbPath);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS episodes (
        id TEXT PRIMARY KEY,
        source TEXT NOT NULL,
        session_id TEXT NOT NULL,
        signal_type TEXT NOT NULL,
        signal_score REAL NOT NULL,
        created_at TEXT NOT NULL,
        payload TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS skills (
        id TEXT PRIMARY KEY,
        slug TEXT UNIQUE NOT NULL,
        status TEXT NOT NULL,
        confidence REAL NOT NULL,
        updated_at TEXT NOT NULL,
        payload TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS conflicts (
        id TEXT PRIMARY KEY,
        old_skill_id TEXT NOT NULL,
        new_skill_id TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        payload TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS eval_runs (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        payload TEXT NOT NULL
      );
    `);
  }

  upsertEpisode(ep: ScarEpisode): void {
    const stmt = this.db.prepare(`
      INSERT INTO episodes (id, source, session_id, signal_type, signal_score, created_at, payload)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        signal_score = excluded.signal_score,
        payload = excluded.payload
    `);
    stmt.run(
      ep.id,
      ep.source,
      ep.sessionId,
      ep.signalType,
      ep.signalScore,
      ep.createdAt,
      JSON.stringify(ep),
    );
  }

  listEpisodes(limit = 100): ScarEpisode[] {
    const rows = this.db
      .prepare('SELECT payload FROM episodes ORDER BY signal_score DESC, created_at DESC LIMIT ?')
      .all(limit) as Array<{ payload: string }>;
    return rows.map((r) => JSON.parse(r.payload) as ScarEpisode);
  }

  upsertSkill(skill: ExperienceIR): void {
    const stmt = this.db.prepare(`
      INSERT INTO skills (id, slug, status, confidence, updated_at, payload)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        slug = excluded.slug,
        status = excluded.status,
        confidence = excluded.confidence,
        updated_at = excluded.updated_at,
        payload = excluded.payload
    `);
    stmt.run(
      skill.id,
      skill.slug,
      skill.status,
      skill.confidence,
      skill.updatedAt,
      JSON.stringify(skill),
    );
  }

  getSkillById(id: string): ExperienceIR | null {
    const row = this.db.prepare('SELECT payload FROM skills WHERE id = ?').get(id) as
      | { payload: string }
      | undefined;
    return row ? (JSON.parse(row.payload) as ExperienceIR) : null;
  }

  getSkillBySlug(slug: string): ExperienceIR | null {
    const row = this.db.prepare('SELECT payload FROM skills WHERE slug = ?').get(slug) as
      | { payload: string }
      | undefined;
    return row ? (JSON.parse(row.payload) as ExperienceIR) : null;
  }

  listSkills(statuses?: SkillStatus[]): ExperienceIR[] {
    if (statuses && statuses.length > 0) {
      const placeholders = statuses.map(() => '?').join(', ');
      const rows = this.db
        .prepare(`SELECT payload FROM skills WHERE status IN (${placeholders}) ORDER BY updated_at DESC`)
        .all(...statuses) as Array<{ payload: string }>;
      return rows.map((r) => JSON.parse(r.payload) as ExperienceIR);
    }
    const rows = this.db
      .prepare('SELECT payload FROM skills ORDER BY updated_at DESC')
      .all() as Array<{ payload: string }>;
    return rows.map((r) => JSON.parse(r.payload) as ExperienceIR);
  }

  upsertConflict(conflict: ConflictRecord): void {
    const stmt = this.db.prepare(`
      INSERT INTO conflicts (id, old_skill_id, new_skill_id, status, created_at, payload)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        status = excluded.status,
        payload = excluded.payload
    `);
    stmt.run(
      conflict.id,
      conflict.oldSkillId,
      conflict.newSkillId,
      conflict.status,
      conflict.createdAt,
      JSON.stringify(conflict),
    );
  }

  getConflictById(id: string): ConflictRecord | null {
    const row = this.db.prepare('SELECT payload FROM conflicts WHERE id = ?').get(id) as
      | { payload: string }
      | undefined;
    return row ? (JSON.parse(row.payload) as ConflictRecord) : null;
  }

  listConflicts(status?: ConflictStatus): ConflictRecord[] {
    const rows = status
      ? (this.db
          .prepare('SELECT payload FROM conflicts WHERE status = ? ORDER BY created_at DESC')
          .all(status) as Array<{ payload: string }>)
      : (this.db
          .prepare('SELECT payload FROM conflicts ORDER BY created_at DESC')
          .all() as Array<{ payload: string }>);
    return rows.map((r) => JSON.parse(r.payload) as ConflictRecord);
  }

  saveEvalRun(report: EvalRunReport): void {
    const stmt = this.db.prepare(`
      INSERT INTO eval_runs (id, created_at, payload)
      VALUES (?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET payload = excluded.payload
    `);
    stmt.run(report.id, report.createdAt, JSON.stringify(report));
  }

  listEvalRuns(limit = 20): EvalRunReport[] {
    const rows = this.db
      .prepare(`SELECT payload FROM eval_runs WHERE json_extract(payload, '$.schema') = 2 ORDER BY created_at DESC LIMIT ?`)
      .all(limit) as Array<{ payload: string }>;
    return rows.map((r) => JSON.parse(r.payload) as EvalRunReport);
  }

  close(): void {
    this.db.close();
  }
}
