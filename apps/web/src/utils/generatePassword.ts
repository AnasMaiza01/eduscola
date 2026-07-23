/**
 * Cryptographically-strong password generator for the admin create/reset flows.
 *
 * Always satisfies the STRICT server policy (>= 16 chars, and at least one
 * upper-case, lower-case, digit and special character), so a generated password
 * never bounces on validation. Uses an ambiguity-free alphabet — no O/0, I/l/1 —
 * so a temporary password that gets read aloud or copied by hand isn't mistyped.
 */
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I, O
const LOWER = 'abcdefghijkmnopqrstuvwxyz'.replace('l', ''); // no l
const DIGIT = '23456789'; // no 0, 1
const SPECIAL = '!@#$%^&*-_=+?';
const ALL = UPPER + LOWER + DIGIT + SPECIAL;

/** Uniform-ish random integer in [0, max) from the Web Crypto RNG. */
function randInt(max: number): number {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0] % max;
}

/** Generate a strong random password of at least `length` (min 16) characters. */
export function generatePassword(length = 20): string {
  const pick = (set: string): string => set.charAt(randInt(set.length));
  // Guarantee one of each required class, then fill from the full alphabet.
  const chars: string[] = [pick(UPPER), pick(LOWER), pick(DIGIT), pick(SPECIAL)];
  const target = Math.max(length, 16);
  while (chars.length < target) chars.push(pick(ALL));
  // Fisher–Yates shuffle so the guaranteed characters aren't always up front.
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}
