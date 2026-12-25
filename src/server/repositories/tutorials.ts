import { BaseRepository } from "./base";
import { query, queryOne } from "@/server/db";
import { NotFoundError } from "@/server/errors";
import type { PoolClient } from "pg";

/**
 * The platform home agency provides default training guides to every agency.
 * Resolved from the same app.system_settings row the rest of the app uses.
 */
const PLATFORM_AGENCY_SQL = `(SELECT NULLIF(value #>> '{}', '')::uuid FROM app.system_settings WHERE key = 'platform_agency_id')`;

export interface TutorialRow {
  id: string;
  agency_id: string;
  title: string;
  content: string;
  category: string;
  video_url: string | null;
  duration_seconds: number | null;
  tags: string[];
  thumbnail_url: string | null;
  order_index: number;
  published: boolean;
  required: boolean;
  created_at: string;
  updated_at: string;
}

export interface TutorialProgressRow {
  tutorial_id: string;
  user_id: string;
  watched_seconds: number;
  watched_percent: number;
  completed: boolean;
  updated_at: string;
}

export type TutorialWithProgress = TutorialRow & {
  watched_percent: number | null;
  completed: boolean | null;
};

export class TutorialRepository extends BaseRepository<TutorialRow> {
  protected schema = "app";
  protected table = "tutorials";
  protected skipDeleted = true;

  async findByAgency(agencyId: string): Promise<TutorialRow[]> {
    return query<TutorialRow>(
      `SELECT * FROM app.tutorials
        WHERE (agency_id = $1 OR agency_id = ${PLATFORM_AGENCY_SQL})
          AND deleted_at IS NULL
        ORDER BY created_at DESC`,
      [agencyId],
    );
  }

  /** One tutorial visible to an agent: own agency or platform-global. */
  override async findById(
    id: string,
    agencyId?: string,
    client?: PoolClient,
  ): Promise<TutorialRow> {
    const row = await queryOne<TutorialRow>(
      `SELECT * FROM app.tutorials
        WHERE id = $1
          AND deleted_at IS NULL
          AND (agency_id = $2 OR agency_id = ${PLATFORM_AGENCY_SQL})`,
      [id, agencyId ?? null],
      client,
    );
    if (!row) throw new NotFoundError("tutorial not found");
    return row;
  }

  /** Agent-visible: published only, manual order first (P2.2).
   *  Includes platform-global training guides for every agency. */
  async findPublished(agencyId: string, client?: PoolClient): Promise<TutorialRow[]> {
    return query<TutorialRow>(
      `SELECT * FROM app.tutorials
        WHERE (agency_id = $1 OR agency_id = ${PLATFORM_AGENCY_SQL})
          AND published = true AND deleted_at IS NULL
        ORDER BY order_index ASC, created_at DESC`,
      [agencyId],
      client,
    );
  }

  /** Published list with the viewer's progress joined (one query, no N+1).
   *  `agencyId` may be null (e.g. a publisher portal user with no agency):
   *  the SQL then matches only platform-global guides (agency_id = the
   *  platform agency), because `t.agency_id = NULL` is never true. */
  async findPublishedWithProgress(
    agencyId: string | null,
    userId: string,
    client?: PoolClient,
  ): Promise<TutorialWithProgress[]> {
    return query<TutorialWithProgress>(
      `SELECT t.*,
              tp.watched_percent AS watched_percent,
              tp.completed AS completed
         FROM app.tutorials t
         LEFT JOIN app.tutorial_progress tp
           ON tp.tutorial_id = t.id AND tp.user_id = $2
        WHERE (t.agency_id = $1 OR t.agency_id = ${PLATFORM_AGENCY_SQL})
          AND t.published = true AND t.deleted_at IS NULL
        ORDER BY t.order_index ASC, t.created_at DESC`,
      [agencyId, userId],
      client,
    );
  }

  async create(data: {
    agency_id: string;
    title: string;
    content: string;
    category?: string;
    video_url?: string;
    duration_seconds?: number;
    tags?: string[];
    thumbnail_url?: string | null;
    order_index?: number;
    published?: boolean;
    required?: boolean;
  }): Promise<TutorialRow> {
    return super.create(data);
  }

  async update(
    id: string,
    data: {
      title?: string;
      content?: string;
      category?: string;
      video_url?: string | null;
      duration_seconds?: number | null;
      tags?: string[];
      thumbnail_url?: string | null;
      order_index?: number;
      published?: boolean;
      required?: boolean;
    },
    agencyId: string,
  ): Promise<TutorialRow> {
    return super.update(id, { ...data, updated_at: new Date().toISOString() }, agencyId);
  }

  /**
   * Record watch progress (90%+ flips completed). Monotonic-ish: seconds and
   * percent only move forward unless explicitly reset with a lower value via
   * the `reset` flag (admin rewatch campaigns). Completed, once true, stays
   * true unless reset.
   */
  async recordProgress(
    tutorialId: string,
    userId: string,
    data: { watched_seconds: number; watched_percent: number; reset?: boolean },
    client?: PoolClient,
  ): Promise<TutorialProgressRow> {
    const percent = Math.max(0, Math.min(100, Math.round(data.watched_percent)));
    const completed = percent >= 90;
    const rows = await query<TutorialProgressRow>(
      `INSERT INTO app.tutorial_progress (tutorial_id, user_id, watched_seconds, watched_percent, completed, updated_at)
       VALUES ($1, $2, $3, $4, $5, now())
       ON CONFLICT (tutorial_id, user_id) DO UPDATE SET
         watched_seconds = CASE WHEN $6 THEN EXCLUDED.watched_seconds ELSE GREATEST(app.tutorial_progress.watched_seconds, EXCLUDED.watched_seconds) END,
         watched_percent = CASE WHEN $6 THEN EXCLUDED.watched_percent ELSE GREATEST(app.tutorial_progress.watched_percent, EXCLUDED.watched_percent) END,
         completed = CASE WHEN $6 THEN EXCLUDED.completed ELSE (app.tutorial_progress.completed OR EXCLUDED.completed) END,
         updated_at = now()
       RETURNING *`,
      [tutorialId, userId, Math.max(0, Math.round(data.watched_seconds)), percent, completed, Boolean(data.reset)],
      client,
    );
    return rows[0]!;
  }

  async progressFor(
    tutorialId: string,
    userId: string,
    client?: PoolClient,
  ): Promise<TutorialProgressRow | null> {
    return queryOne<TutorialProgressRow>(
      `SELECT * FROM app.tutorial_progress WHERE tutorial_id = $1 AND user_id = $2`,
      [tutorialId, userId],
      client,
    );
  }
}

export const tutorials = new TutorialRepository();
