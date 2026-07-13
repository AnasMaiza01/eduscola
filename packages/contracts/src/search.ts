import { z } from 'zod';

/**
 * Global search contracts. One query fans out across the platform's entities
 * (over the bus, tenant-scoped) and returns a flat, typed result list with a
 * navigation URL per hit. Enterprise-gated (@Feature('ai')).
 */

export const SEARCH_RESULT_TYPES = ['student', 'teacher', 'course', 'class', 'grade', 'attendance', 'payment'] as const;
export type SearchResultType = (typeof SEARCH_RESULT_TYPES)[number];

export const SearchSchema = z.object({
  query: z.string().min(2),
  limit: z.number().int().positive().max(50).optional(),
  types: z.array(z.enum(SEARCH_RESULT_TYPES)).optional(),
});
export type SearchDto = z.infer<typeof SearchSchema>;

export interface SearchResultItem {
  type: SearchResultType;
  id: string;
  name: string;
  description?: string;
  url: string;
}

export interface SearchResponse {
  results: SearchResultItem[];
  total: number;
}
