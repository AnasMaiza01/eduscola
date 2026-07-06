import { z } from 'zod';

/**
 * Tenant branding contracts — the per-organization white-label assets an Admin
 * can upload: a logo (shown in the dashboard sidebar in place of the default
 * eduscola wordmark) and a favicon (the browser tab icon).
 *
 * Both assets are carried as `data:` URIs — the image bytes are base64-inlined
 * into a string and stored on the control-plane tenant row. That keeps the
 * gateway database-free (it just relays the string over the bus) and avoids
 * standing up a blob store / static-file volume for what are tiny files. Sizes
 * are bounded here so a client can't push a huge payload through the door.
 */

/** Max data-URI string lengths (base64 is ~1.33× the raw bytes). */
export const MAX_LOGO_DATA_URI = 1_500_000; // ~1.1 MB image
export const MAX_FAVICON_DATA_URI = 512_000; // ~375 KB icon

/** The shape returned by GET /branding and echoed by PUT /branding. */
export interface BrandingResponse {
  tenantId: string;
  /** The organization's display name (used as the sidebar wordmark fallback). */
  name: string;
  /** Logo image as a data: URI, or null when none has been uploaded. */
  logoUrl: string | null;
  /** Favicon image as a data: URI, or null when none has been uploaded. */
  faviconUrl: string | null;
}

/** A base64 image data: URI, length-bounded. `null` clears the asset. */
const imageDataUri = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label} is too large`)
    .refine((s) => /^data:image\/[a-z0-9.+-]+;base64,/i.test(s), `${label} must be an image data URI`);

/**
 * Partial update — supply either/both. `null` clears that asset back to the
 * default; omitting a field leaves it unchanged. At least one field is required.
 */
export const UpdateBrandingSchema = z
  .object({
    logoUrl: imageDataUri(MAX_LOGO_DATA_URI, 'logo').nullable().optional(),
    faviconUrl: imageDataUri(MAX_FAVICON_DATA_URI, 'favicon').nullable().optional(),
  })
  .refine((v) => v.logoUrl !== undefined || v.faviconUrl !== undefined, {
    message: 'at least one of logoUrl or faviconUrl is required',
  });
export type UpdateBrandingDto = z.infer<typeof UpdateBrandingSchema>;
