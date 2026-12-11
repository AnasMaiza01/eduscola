import { z } from 'zod';
import {
  MAX_STUDENT_PHOTO_DATA_URI,
  MAX_STUDENT_PHOTO_THUMB_DATA_URI,
  STUDENT_PHOTO_DATA_URI,
  validateStudentPhotoBytes,
} from './student-photo';

/**
 * An account's own photo and cover (feedback #737).
 *
 * Stored on `users` in the control plane, because an Admin has no student or
 * teacher row. The bytes are the same data URIs as a student photo: the browser
 * resizes, and this schema re-checks format, size and pixel dimensions.
 * `clearPhoto` / `clearCover` are booleans so a removal is not a null that a
 * field-by-field bus copy could drop.
 */
export const MAX_COVER_DATA_URI = 700_000;

const imageField = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `the ${label} is too large`)
    .regex(STUDENT_PHOTO_DATA_URI, `the ${label} must be a JPEG, PNG or WebP image`);

export const SetUserAppearanceSchema = z
  .object({
    photo: imageField(MAX_STUDENT_PHOTO_DATA_URI, 'photo').nullable().optional(),
    thumbnail: imageField(MAX_STUDENT_PHOTO_THUMB_DATA_URI, 'thumbnail').nullable().optional(),
    cover: imageField(MAX_COVER_DATA_URI, 'cover').nullable().optional(),
    clearPhoto: z.boolean().optional(),
    clearCover: z.boolean().optional(),
  })
  .superRefine((v, ctx) => {
    if (!v.clearPhoto && !v.clearCover && v.photo == null && v.cover == null) {
      ctx.addIssue({ code: 'custom', message: 'nothing to update' });
    }
    if (v.clearPhoto && (v.photo != null || v.thumbnail != null)) {
      ctx.addIssue({ code: 'custom', message: 'a photo and a removal cannot be sent together' });
    }
    if (v.clearCover && v.cover != null) {
      ctx.addIssue({ code: 'custom', message: 'a cover and a removal cannot be sent together' });
    }
    if (!v.clearPhoto && (v.photo == null) !== (v.thumbnail == null)) {
      ctx.addIssue({ code: 'custom', message: 'the photo and its thumbnail must be sent together' });
    }
    for (const [value, label] of [[v.photo, 'photo'], [v.thumbnail, 'thumbnail'], [v.cover, 'cover']] as const) {
      if (!value) continue;
      const err = validateStudentPhotoBytes(value, label);
      if (err) ctx.addIssue({ code: 'custom', message: err });
    }
  });

export type SetUserAppearanceDto = z.infer<typeof SetUserAppearanceSchema>;

export interface UserAppearance {
  avatar: string | null;
  avatarThumb: string | null;
  cover: string | null;
}
