/**
 * Client-side preparation of a student photo.
 *
 * The server has no image library (see packages/contracts/src/student-photo.ts
 * for why one was not added), so the browser does the resizing with its own
 * canvas — the same technique the feedback widget already uses to shrink a
 * screenshot. The server does not TRUST any of this: it re-derives the format,
 * the byte budget and the real pixel dimensions from the bytes it receives.
 * What happens here is a courtesy to the user's bandwidth, not a security
 * control.
 *
 * Kept in step by hand with the contract's constants — `apps/web` deliberately
 * does not import `@eduscola/contracts` (same arrangement as
 * registration-options.ts and moduleLabels.ts).
 */

import { translate } from '../i18n/runtime';

/** Mirrors STUDENT_PHOTO_SIZE / STUDENT_PHOTO_THUMB_SIZE in the contract. */
export const STUDENT_PHOTO_SIZE = 320;
export const STUDENT_PHOTO_THUMB_SIZE = 96;
/** Mirrors MAX_STUDENT_PHOTO_DATA_URI / MAX_STUDENT_PHOTO_THUMB_DATA_URI. */
const MAX_PHOTO_DATA_URI = 700_000;
const MAX_THUMB_DATA_URI = 60_000;
/** What the file picker accepts, mirroring STUDENT_PHOTO_MIMES. */
export const STUDENT_PHOTO_ACCEPT = 'image/jpeg,image/png,image/webp';

export interface PreparedStudentPhoto {
  photo: string;
  thumbnail: string;
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(translate('That file could not be read as an image.')));
    };
    img.src = url;
  });
}

/**
 * Square crop, scaled to `size`.
 *
 * Cover rather than contain, and centred: a portrait photo letterboxed into a
 * square avatar wastes most of the circle on background, and the useful part of
 * an ID photo is always the middle. The legacy iTeam photos are 227×469, which
 * is exactly the case that makes this matter.
 */
function square(img: HTMLImageElement, size: number, quality: number): string {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error(translate('Your browser could not process that image.'));
  const side = Math.min(img.naturalWidth, img.naturalHeight);
  const sx = (img.naturalWidth - side) / 2;
  const sy = (img.naturalHeight - side) / 2;
  // A white bed, because JPEG has no alpha: a transparent PNG would otherwise
  // composite onto black and every logo-style upload would come out inverted.
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
  return canvas.toDataURL('image/jpeg', quality);
}

/**
 * Turn a picked file into the two data URIs the API stores.
 *
 * Re-encodes to JPEG whatever came in, which also strips EXIF — including the
 * GPS tags a phone camera writes. That is worth having on a photo of a student:
 * it would otherwise travel with the coordinates of wherever it was taken.
 */
/** Cover banner, 5:1. Mirrors the server's cover ceiling (MAX_COVER_DATA_URI). */
export const COVER_WIDTH = 1200;
export const COVER_HEIGHT = 240;
const MAX_COVER_DATA_URI = 700_000;

/**
 * Wide crop for the profile banner. Same JPEG re-encode as the avatar, so a
 * phone photo does not keep its location tags.
 */
export async function prepareCover(file: File): Promise<string> {
  const img = await loadImage(file);
  const canvas = document.createElement('canvas');
  canvas.width = COVER_WIDTH;
  canvas.height = COVER_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error(translate('Your browser could not process that image.'));
  const target = COVER_WIDTH / COVER_HEIGHT;
  const srcRatio = img.naturalWidth / Math.max(img.naturalHeight, 1);
  const sw = srcRatio > target ? img.naturalHeight * target : img.naturalWidth;
  const sh = srcRatio > target ? img.naturalHeight : img.naturalWidth / target;
  const sx = (img.naturalWidth - sw) / 2;
  const sy = (img.naturalHeight - sh) / 2;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, COVER_WIDTH, COVER_HEIGHT);
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, COVER_WIDTH, COVER_HEIGHT);
  for (const quality of [0.82, 0.7, 0.6]) {
    const cover = canvas.toDataURL('image/jpeg', quality);
    if (cover.length <= MAX_COVER_DATA_URI) return cover;
  }
  throw new Error(translate('That photo could not be compressed enough. Please pick another.'));
}

export async function prepareStudentPhoto(file: File): Promise<PreparedStudentPhoto> {
  const img = await loadImage(file);
  const thumbnail = square(img, STUDENT_PHOTO_THUMB_SIZE, 0.72);
  if (thumbnail.length > MAX_THUMB_DATA_URI) {
    throw new Error(translate('That photo could not be compressed enough. Please pick another.'));
  }
  // Step the quality down until the display size fits its budget, rather than
  // refusing a photo that is merely detailed. Three attempts is enough: a
  // 320×320 JPEG at q0.6 is ~15 KB against a 512 KB ceiling.
  for (const quality of [0.82, 0.7, 0.6]) {
    const photo = square(img, STUDENT_PHOTO_SIZE, quality);
    if (photo.length <= MAX_PHOTO_DATA_URI) return { photo, thumbnail };
  }
  throw new Error(translate('That photo could not be compressed enough. Please pick another.'));
}

/** Initials for the placeholder — at most two letters, from the visible name. */
export function initialsOf(name: string | null | undefined): string {
  const parts = String(name ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '';
  // First + last, so "Mohamed Ali Ben Salah" reads MB rather than MA.
  const letters = parts.length === 1 ? [parts[0][0]] : [parts[0][0], parts[parts.length - 1][0]];
  return letters.join('').toUpperCase();
}
