import { z } from 'zod';

/**
 * Student profile photos.
 *
 * The bytes live in `students__student.photo` (display size) and
 * `students__student.photo_thumb` (list size), as base64 `data:` URIs — the
 * same shape tenant branding and feedback screenshots already use. Two columns
 * rather than one because the surfaces divide cleanly: a roster or an
 * attendance sheet paints 30+ faces at once and must not pull 30 full-size
 * images to do it, while the profile page and the student card need exactly one
 * at a readable size.
 *
 * Why not object storage: MinIO is configured on the host but bound to
 * localhost and private (`getFileUrl` mints a 15-minute presigned URL that the
 * browser cannot reach), and the SPA authenticates with an `Authorization`
 * header, which an `<img src>` cannot send. A data URI is the only form that
 * both survives the auth model and drops straight into `<img>`; at these sizes
 * Postgres TOASTs the column out of line, so a `SELECT` that doesn't name it
 * pays nothing. `storage.ts` remains the right home for genuinely large
 * objects — a 300px avatar is not one.
 *
 * Why no server-side resize: this repo has no image library (no sharp, no
 * jimp, no canvas) and adding a native one for avatars is a poor trade. The
 * browser resizes with its own canvas before upload — the same technique
 * `ScreenshotAreaSelector` already uses — and the server enforces what actually
 * matters for safety: format, byte budget and pixel dimensions, all checked
 * here from the decoded bytes rather than trusted from the client.
 */

/** Formats a browser will reliably decode AND pdfkit can embed on the student card. */
export const STUDENT_PHOTO_MIMES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type StudentPhotoMime = (typeof STUDENT_PHOTO_MIMES)[number];

/**
 * Strict data-URI shape, deliberately tighter than the branding validator's
 * prefix-only test: this value is rendered as an `<img src>` on pages that
 * anonymous pre-enrolment can write to (see `POST /pre-enroll`), so the whole
 * string — not just its prefix — has to be a base64 image and nothing else.
 * GIF is excluded on purpose: an animated avatar in a roster is a distraction,
 * and pdfkit cannot embed one on the student card.
 */
export const STUDENT_PHOTO_DATA_URI = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

/**
 * String-length caps (base64 is ~4/3 of the raw bytes). The gateway's JSON body
 * limit is 5 MB and nginx allows 6 MB, so both fit with room to spare even when
 * a create request carries a photo alongside every other student field.
 */
export const MAX_STUDENT_PHOTO_DATA_URI = 700_000; // ~512 KB of image
export const MAX_STUDENT_PHOTO_THUMB_DATA_URI = 60_000; // ~44 KB of image

/** Target geometry. The client resizes to these; the server enforces the ceiling. */
export const STUDENT_PHOTO_SIZE = 320;
export const STUDENT_PHOTO_THUMB_SIZE = 96;
/** Rejected above this in either axis — a client that skipped the resize step. */
export const MAX_STUDENT_PHOTO_DIMENSION = 2048;
/** Rejected below this — too small to identify anyone, and usually a mis-pick. */
export const MIN_STUDENT_PHOTO_DIMENSION = 32;

const photoDataUri = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `the ${label} is too large`)
    .regex(STUDENT_PHOTO_DATA_URI, `the ${label} must be a JPEG, PNG or WebP image`);

/**
 * Upload payload. Both sizes are produced by the client from the one file the
 * user picked, so they arrive together and are written together — a row can
 * never hold a display photo without its thumbnail.
 */
export const SetStudentPhotoSchema = z.object({
  photo: photoDataUri(MAX_STUDENT_PHOTO_DATA_URI, 'photo'),
  thumbnail: photoDataUri(MAX_STUDENT_PHOTO_THUMB_DATA_URI, 'thumbnail'),
});
export type SetStudentPhotoDto = z.infer<typeof SetStudentPhotoSchema>;

export interface StudentPhotoResponse {
  studentId: string;
  /** Display size (~320px), or null when the student has no photo. */
  photo: string | null;
  /** List size (~96px), or null. */
  thumbnail: string | null;
}

/** One entry of the batch thumbnail read that list views use. */
export interface StudentPhotoThumb {
  studentId: string;
  thumbnail: string;
}

/**
 * How many ids one batch thumbnail request may name. A page of a roster or a
 * class's attendance sheet is well inside this; the cap exists so the endpoint
 * cannot be turned into "send me every photo in the tenant" in one call.
 */
export const MAX_STUDENT_PHOTO_BATCH = 200;

/**
 * `true` when the value is a photo this app stored, rather than one of the
 * legacy `/uploads/photos/...` filesystem paths inherited from the iTeam
 * import. Those paths point at a directory this application has never served,
 * so rendering one yields a broken image; every read path treats a
 * non-conforming value as "no photo". `scripts/import-legacy-student-photos.mjs`
 * converts the real files behind them into stored photos.
 */
export function isStoredStudentPhoto(value: unknown): value is string {
  return typeof value === 'string' && STUDENT_PHOTO_DATA_URI.test(value.trim());
}

/** Decode a `data:image/...;base64,` URI to its raw bytes. */
export function decodeStudentPhoto(dataUri: string): Buffer {
  return Buffer.from(dataUri.slice(dataUri.indexOf(',') + 1), 'base64');
}

/**
 * Pixel dimensions read straight from the file header — JPEG SOF, PNG IHDR or
 * WebP VP8/VP8L/VP8X — returning null for anything unparseable.
 *
 * Hand-rolled rather than pulled from a package because it is the only image
 * introspection this codebase needs and `image-size` would be a dependency
 * added for ~50 lines. A null result is treated as "unknown", not as a
 * rejection: the byte cap and the MIME check have already bounded the payload,
 * and refusing a valid photo because a header variant is unfamiliar is the
 * worse failure.
 */
export function imageDimensions(buf: Buffer): { width: number; height: number } | null {
  // PNG: 8-byte signature, then an IHDR chunk whose width/height are big-endian.
  if (buf.length >= 24 && buf.readUInt32BE(0) === 0x89504e47 && buf.readUInt32BE(12) === 0x49484452) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }

  // WebP: 'RIFF' .... 'WEBP' then a VP8 / VP8L / VP8X chunk, all little-endian.
  if (buf.length >= 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    const chunk = buf.toString('ascii', 12, 16);
    if (chunk === 'VP8X') {
      // 24-bit widths, stored minus one.
      return { width: (buf.readUIntLE(24, 3) & 0xffffff) + 1, height: (buf.readUIntLE(27, 3) & 0xffffff) + 1 };
    }
    if (chunk === 'VP8 ') {
      // Lossy: a 3-byte start code at 23, then 14-bit width/height.
      return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    }
    if (chunk === 'VP8L') {
      // Lossless: 14-bit width/height packed across 4 bytes after the 0x2f signature.
      const bits = buf.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    return null;
  }

  // JPEG: walk the marker segments to the first Start-Of-Frame, which carries
  // the real dimensions (the thumbnail in an EXIF APP1 segment does not).
  if (buf.length >= 4 && buf.readUInt16BE(0) === 0xffd8) {
    let offset = 2;
    while (offset + 9 < buf.length) {
      if (buf[offset] !== 0xff) {
        offset++; // resync past fill bytes rather than giving up
        continue;
      }
      const marker = buf[offset + 1];
      // Standalone markers (no length field): padding, RSTn, SOI/EOI, TEM.
      if (marker === 0xff || (marker >= 0xd0 && marker <= 0xd9) || marker === 0x01) {
        offset += 2;
        continue;
      }
      const length = buf.readUInt16BE(offset + 2);
      // SOF0..SOF15, excluding the DHT/JPG/DAC markers interleaved in that range.
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: buf.readUInt16BE(offset + 5), width: buf.readUInt16BE(offset + 7) };
      }
      if (length < 2) return null; // malformed: a segment cannot be shorter than its own length field
      offset += 2 + length;
    }
  }

  return null;
}

/**
 * Full server-side check of an uploaded photo: decodes the bytes the client
 * sent and confirms they really are an image of a sane size. Returns an error
 * message, or null when the photo is acceptable.
 */
export function validateStudentPhotoBytes(dataUri: string, label = 'photo'): string | null {
  const buf = decodeStudentPhoto(dataUri);
  if (buf.length === 0) return `the ${label} contains no image data`;
  const size = imageDimensions(buf);
  if (!size) return null; // unrecognised header — bounded by the byte cap already
  if (size.width > MAX_STUDENT_PHOTO_DIMENSION || size.height > MAX_STUDENT_PHOTO_DIMENSION) {
    return `the ${label} must be at most ${MAX_STUDENT_PHOTO_DIMENSION}×${MAX_STUDENT_PHOTO_DIMENSION} pixels`;
  }
  if (size.width < MIN_STUDENT_PHOTO_DIMENSION || size.height < MIN_STUDENT_PHOTO_DIMENSION) {
    return `the ${label} must be at least ${MIN_STUDENT_PHOTO_DIMENSION}×${MIN_STUDENT_PHOTO_DIMENSION} pixels`;
  }
  return null;
}
