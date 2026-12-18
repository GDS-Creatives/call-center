import { query, queryOne } from "@/server/db";
import type { PoolClient } from "pg";

export interface CmsSectionRow {
  id: string;
  slug: string;
  title: string;
  content: Record<string, unknown>;
  active: boolean;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export class CmsSectionRepository {
  async findActive(): Promise<CmsSectionRow[]> {
    return query<CmsSectionRow>(
      "SELECT * FROM app.cms_sections WHERE active = true ORDER BY slug ASC",
    );
  }

  async findAll(): Promise<CmsSectionRow[]> {
    return query<CmsSectionRow>("SELECT * FROM app.cms_sections ORDER BY slug ASC");
  }

  async findBySlug(slug: string, client?: PoolClient): Promise<CmsSectionRow | null> {
    return queryOne<CmsSectionRow>(
      "SELECT * FROM app.cms_sections WHERE slug = $1",
      [slug],
      client,
    );
  }

  async create(data: { slug: string; title: string; content?: Record<string, unknown>; updated_by?: string | null }): Promise<CmsSectionRow> {
    const row = await queryOne<CmsSectionRow>(
      `INSERT INTO app.cms_sections (slug, title, content, updated_by)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [data.slug, data.title, JSON.stringify(data.content ?? {}), data.updated_by ?? null],
    );
    return row!;
  }

  /**
   * Publish the privacy policy body and version in one UPDATE.
   *
   * The version is legal evidence, so the two fields never travel through
   * separate writes. The caller must supply the currently published version
   * when it is only changing the body.
   */
  async updatePrivacyPolicy(
    slug: string,
    data: {
      body: string;
      policyVersion: string;
      title?: string;
      active?: boolean;
      updated_by?: string | null;
    },
  ): Promise<CmsSectionRow | null> {
    const sets: string[] = [];
    const params: unknown[] = [slug];
    if (data.title !== undefined) {
      params.push(data.title);
      sets.push(`title = $${params.length}`);
    }
    params.push(data.body);
    const bodyParam = params.length;
    params.push(data.policyVersion);
    const versionParam = params.length;
    sets.push(
      `content = jsonb_build_object('body', $${bodyParam}::text, 'policy_version', $${versionParam}::text)`,
    );
    if (data.active !== undefined) {
      params.push(data.active);
      sets.push(`active = $${params.length}`);
    }
    if (data.updated_by !== undefined) {
      params.push(data.updated_by);
      sets.push(`updated_by = $${params.length}`);
    }
    sets.push("updated_at = now()");
    return queryOne<CmsSectionRow>(
      `UPDATE app.cms_sections SET ${sets.join(", ")} WHERE slug = $1 RETURNING *`,
      params,
    );
  }

  async update(
    slug: string,
    data: { title?: string; content?: Record<string, unknown>; active?: boolean; updated_by?: string | null },
  ): Promise<CmsSectionRow | null> {
    const sets: string[] = [];
    const params: unknown[] = [slug];
    if (data.title !== undefined) { params.push(data.title); sets.push(`title = $${params.length}`); }
    if (data.content !== undefined) {
      params.push(JSON.stringify(data.content));
      const contentParam = `$${params.length}::jsonb`;
      // The privacy policy's version is legal evidence. A body-only save
      // must never erase it: the version is preserved atomically unless the
      // caller explicitly publishes a new one.
      sets.push(
        `content = CASE
           WHEN $1 = 'privacy' AND NOT (${contentParam} ? 'policy_version')
             THEN COALESCE(content, '{}'::jsonb)
                  || jsonb_build_object('policy_version', content->>'policy_version')
           ELSE ${contentParam}
         END`,
      );
    }
    if (data.active !== undefined) { params.push(data.active); sets.push(`active = $${params.length}`); }
    if (data.updated_by !== undefined) { params.push(data.updated_by); sets.push(`updated_by = $${params.length}`); }
    sets.push("updated_at = now()");
    return queryOne<CmsSectionRow>(
      `UPDATE app.cms_sections SET ${sets.join(", ")} WHERE slug = $1 RETURNING *`,
      params,
    );
  }
}

export const cmsSections = new CmsSectionRepository();
