import { BadRequestException } from '@nestjs/common';
import {
  SetStudentPhotoSchema,
  SetStudentPhotoDto,
  validateStudentPhotoBytes,
} from '@eduscola/contracts';

/**
 * The one place an inbound student photo is checked.
 *
 * Shared by the three doors a photo can arrive through — `POST
 * /students/:id/photo`, `POST /students` (create with a photo) and the PUBLIC
 * `POST /pre-enroll` — because they must agree. The public one is why the
 * checking is not merely cosmetic: before this existed it forwarded
 * `body.photo` to the database with no type, format or size validation at all,
 * on an unauthenticated route, into a column the app now renders as an
 * `<img src>`.
 *
 * Two layers, and both matter. The zod schema bounds the STRING (a strict
 * base64 image data URI, length-capped) so nothing enormous or unparseable
 * reaches the decoder; `validateStudentPhotoBytes` then decodes and reads the
 * real file header, which is what stops a caller declaring `image/png` over
 * arbitrary bytes or skipping the client-side resize.
 */
export function parseStudentPhotoPayload(body: unknown): SetStudentPhotoDto {
  const parsed = SetStudentPhotoSchema.safeParse(body);
  if (!parsed.success) {
    throw new BadRequestException(parsed.error.issues[0]?.message ?? 'invalid photo payload');
  }
  for (const [value, label] of [
    [parsed.data.photo, 'photo'],
    [parsed.data.thumbnail, 'thumbnail'],
  ] as const) {
    const problem = validateStudentPhotoBytes(value, label);
    if (problem) throw new BadRequestException(problem);
  }
  return parsed.data;
}

/**
 * Same check for a photo riding along inside a bigger payload (a create or a
 * pre-enrolment), where it is optional.
 *
 * Returns the columns to forward, or `{}` when no photo was supplied. A photo
 * WITHOUT its thumbnail is rejected rather than stored: a row with only the
 * display size would show a face on the profile page and a blank placeholder
 * in every list, which reads as a bug in the list.
 */
export function optionalStudentPhotoFields(
  body: Record<string, unknown>,
): { photo?: string; photoThumbnail?: string } {
  const photo = body.photo ?? body.photoUrl;
  const thumbnail = body.photoThumbnail ?? body.photo_thumb;
  if (photo == null || photo === '') return {};
  if (thumbnail == null || thumbnail === '') {
    throw new BadRequestException('photoThumbnail is required when a photo is supplied');
  }
  const parsed = parseStudentPhotoPayload({ photo, thumbnail });
  return { photo: parsed.photo, photoThumbnail: parsed.thumbnail };
}
