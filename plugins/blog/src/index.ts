import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  BlogPostResponse,
  CreateBlogPostSchema,
  UpdateBlogPostSchema,
  GetBlogPostsSchema,
  slugify,
} from '@eduscola/contracts';

/**
 * Blog / News — tenant-scoped articles. Powers the public marketing site (only
 * PUBLISHED posts, read without auth) and an Admin CMS. A post is published when
 * published_at is set and in the past. slug is unique per tenant. Imports no
 * other plugin; isolation is by SCHEMA (t_<tenant>.blog__post).
 */

interface PostRow {
  id: string;
  title: string;
  slug: string;
  content: string;
  excerpt: string | null;
  cover_image: string | null;
  published_at: string | null;
  author: string | null;
  tags: string[] | null;
  views: number;
  created_at: string;
  updated_at: string;
}
const COLUMNS = `id, title, slug, content, excerpt, cover_image,
  published_at::text AS published_at, author, tags, views, created_at, updated_at`;
const toPost = (r: PostRow): BlogPostResponse => ({
  id: r.id,
  title: r.title,
  slug: r.slug,
  content: r.content,
  excerpt: r.excerpt,
  coverImage: r.cover_image,
  publishedAt: r.published_at,
  author: r.author,
  tags: r.tags ?? [],
  views: r.views,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const blog: PluginModule = {
  manifest: {
    id: 'blog',
    name: 'Blog',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'blog' },
    publishes: [
      { type: 'blog.post.created', version: 1 },
      { type: 'blog.post.updated', version: 1 },
      { type: 'blog.post.deleted', version: 1 },
    ],
    subscribes: ['blog.post.created.v1'],
    rpc: [
      { operation: 'create', version: 1 },
      { operation: 'list', version: 1 },
      { operation: 'getById', version: 1 },
      { operation: 'getBySlug', version: 1 },
      { operation: 'update', version: 1 },
      { operation: 'delete', version: 1 },
      { operation: 'incrementView', version: 1 },
    ],
    entitlement: 'blog',
    migrations: [
      {
        id: '0001_blog_post',
        up: `CREATE TABLE IF NOT EXISTS blog__post (
               id           BIGSERIAL PRIMARY KEY,
               title        TEXT NOT NULL,
               slug         TEXT NOT NULL,
               content      TEXT NOT NULL,
               excerpt      TEXT,
               cover_image  TEXT,
               published_at TIMESTAMPTZ,
               author       TEXT,
               tags         JSONB NOT NULL DEFAULT '[]'::jsonb,
               views        INTEGER NOT NULL DEFAULT 0,
               created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
               updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
               UNIQUE (slug)
             );`,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    const fetchById = (ctx: PluginExecutionContext, id: string) =>
      ctx.db.query<PostRow>(`SELECT ${COLUMNS} FROM blog__post WHERE id = $1`, [id]).then((r) => r[0] ?? null);

    reg.onRequest('create', 1, async (payload, ctx) => {
      const parsed = CreateBlogPostSchema.safeParse(payload);
      if (!parsed.success) throw new Error('title and content are required');
      const p = parsed.data;
      const slug = (p.slug?.trim() ? slugify(p.slug) : slugify(p.title));
      const id = await ctx.tx(async (t) => {
        const dup = await t.query('SELECT 1 FROM blog__post WHERE slug = $1', [slug]);
        if (dup.length) throw new Error(`a post with slug "${slug}" already exists`);
        const rows = await t.query<{ id: string }>(
          `INSERT INTO blog__post (title, slug, content, excerpt, cover_image, published_at, author, tags)
           VALUES ($1,$2,$3,$4,$5,$6::timestamptz,$7,$8::jsonb) RETURNING id`,
          [p.title.trim(), slug, p.content, p.excerpt?.trim() ?? null, p.coverImage?.trim() ?? null, p.publishedAt ?? null, p.author?.trim() ?? null, JSON.stringify(p.tags ?? [])],
        );
        t.emit('blog.post.created', 1, { id: rows[0].id, slug });
        return rows[0].id;
      });
      ctx.logger.info('blog post created', { id, slug });
      return { post: toPost((await fetchById(ctx, id))!) };
    });

    reg.onRequest('list', 1, async (payload, ctx) => {
      const parsed = GetBlogPostsSchema.safeParse(payload ?? {});
      const f = parsed.success ? parsed.data : {};
      const where: string[] = [];
      const params: unknown[] = [];
      if (f.publishedOnly) where.push(`published_at IS NOT NULL AND published_at <= now()`);
      if (f.search) { params.push(`%${f.search}%`); where.push(`(title ILIKE $${params.length} OR excerpt ILIKE $${params.length})`); }
      if (f.tag) { params.push(f.tag); where.push(`tags ? $${params.length}`); }
      const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
      let tail = ' ORDER BY COALESCE(published_at, created_at) DESC, id DESC';
      if (f.limit) { params.push(f.limit); tail += ` LIMIT $${params.length}`; }
      if (f.offset) { params.push(f.offset); tail += ` OFFSET $${params.length}`; }
      const rows = await ctx.db.query<PostRow>(`SELECT ${COLUMNS} FROM blog__post ${whereSql}${tail}`, params);
      return { posts: rows.map(toPost) };
    });

    reg.onRequest('getById', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = await fetchById(ctx, id);
      return { post: row ? toPost(row) : null };
    });

    reg.onRequest('getBySlug', 1, async (payload, ctx) => {
      const slug = String((payload as { slug?: unknown }).slug ?? '').trim();
      if (!slug) throw new Error('slug is required');
      const publishedOnly = (payload as { publishedOnly?: unknown }).publishedOnly === true;
      const rows = await ctx.db.query<PostRow>(
        `SELECT ${COLUMNS} FROM blog__post WHERE slug = $1 ${publishedOnly ? 'AND published_at IS NOT NULL AND published_at <= now()' : ''}`,
        [slug],
      );
      return { post: rows[0] ? toPost(rows[0]) : null };
    });

    reg.onRequest('incrementView', 1, async (payload, ctx) => {
      const slug = String((payload as { slug?: unknown }).slug ?? '').trim();
      if (!slug) throw new Error('slug is required');
      const rows = await ctx.db.query<PostRow>(`UPDATE blog__post SET views = views + 1 WHERE slug = $1 RETURNING ${COLUMNS}`, [slug]);
      return { post: rows[0] ? toPost(rows[0]) : null };
    });

    reg.onRequest('update', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdateBlogPostSchema.safeParse(payload);
      if (!parsed.success) throw new Error('at least one field is required');
      const p = parsed.data;
      const slug = p.slug !== undefined ? slugify(p.slug) : undefined;
      await ctx.tx(async (t) => {
        if (slug !== undefined) {
          const clash = await t.query('SELECT 1 FROM blog__post WHERE slug = $1 AND id <> $2', [slug, id]);
          if (clash.length) throw new Error(`a post with slug "${slug}" already exists`);
        }
        const rows = await t.query<{ id: string }>(
          `UPDATE blog__post
              SET title = COALESCE($2, title),
                  slug = COALESCE($3, slug),
                  content = COALESCE($4, content),
                  excerpt = CASE WHEN $5::boolean THEN $6 ELSE excerpt END,
                  cover_image = CASE WHEN $7::boolean THEN $8 ELSE cover_image END,
                  published_at = CASE WHEN $9::boolean THEN $10::timestamptz ELSE published_at END,
                  author = CASE WHEN $11::boolean THEN $12 ELSE author END,
                  tags = COALESCE($13::jsonb, tags),
                  updated_at = now()
            WHERE id = $1 RETURNING id`,
          [id, p.title ?? null, slug ?? null, p.content ?? null, p.excerpt !== undefined, p.excerpt ?? null, p.coverImage !== undefined, p.coverImage ?? null, p.publishedAt !== undefined, p.publishedAt ?? null, p.author !== undefined, p.author ?? null, p.tags !== undefined ? JSON.stringify(p.tags) : null],
        );
        if (!rows[0]) throw new Error('post not found');
        t.emit('blog.post.updated', 1, { id });
      });
      return { post: toPost((await fetchById(ctx, id))!) };
    });

    reg.onRequest('delete', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const deletedId = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>('DELETE FROM blog__post WHERE id = $1 RETURNING id', [id]);
        if (!rows[0]) throw new Error('post not found');
        t.emit('blog.post.deleted', 1, { id: rows[0].id });
        return rows[0].id;
      });
      return { id: deletedId, deleted: true };
    });

    reg.onEvent('blog.post.created', 1, async (payload, ctx) => {
      ctx.logger.info('event received: blog.post.created', { id: (payload as { id?: unknown }).id });
    });
  },
};

export default blog;
