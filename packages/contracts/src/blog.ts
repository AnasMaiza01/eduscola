import { z } from 'zod';
import { blankToUndefined } from './zod-optional-id';

/**
 * Blog / News contracts. Tenant-scoped articles for the public marketing site
 * (published posts are read without auth via the tenant's X-Tenant-Code) and an
 * Admin CMS (@Feature('blog')). A post is "published" when publishedAt is set and
 * in the past; otherwise it's a draft (hidden from the public listing).
 */

/** URL-safe slug from a title: lowercase, alphanumerics + single hyphens. */
export function slugify(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'post';
}

export const CreateBlogPostSchema = blankToUndefined(
  z.object({
  title: z.string().min(1),
  slug: z.string().min(1).optional(),
  content: z.string().min(1),
  excerpt: z.string().min(1).optional(),
  coverImage: z.string().min(1).optional(),
  publishedAt: z.string().min(1).optional(),
  author: z.string().min(1).optional(),
  tags: z.array(z.string().min(1)).optional(),
}),
);
export type CreateBlogPostDto = z.infer<typeof CreateBlogPostSchema>;

export const UpdateBlogPostSchema = z
  .object({
    title: z.string().min(1).optional(),
    slug: z.string().min(1).optional(),
    content: z.string().min(1).optional(),
    excerpt: z.string().min(1).nullable().optional(),
    coverImage: z.string().min(1).nullable().optional(),
    publishedAt: z.string().min(1).nullable().optional(),
    author: z.string().min(1).nullable().optional(),
    tags: z.array(z.string().min(1)).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'at least one field is required' });
export type UpdateBlogPostDto = z.infer<typeof UpdateBlogPostSchema>;

export interface BlogPostResponse {
  id: string;
  title: string;
  slug: string;
  content: string;
  excerpt: string | null;
  coverImage: string | null;
  publishedAt: string | null;
  author: string | null;
  tags: string[];
  views: number;
  createdAt: string;
  updatedAt: string;
}

export const GetBlogPostsSchema = z.object({
  search: z.string().optional(),
  tag: z.string().optional(),
  publishedOnly: z.boolean().optional(),
  limit: z.number().int().positive().optional(),
  offset: z.number().int().nonnegative().optional(),
});
export type GetBlogPostsDto = z.infer<typeof GetBlogPostsSchema>;
