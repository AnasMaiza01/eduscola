/**
 * Password strength policy. Enforced IN ADDITION to the zod min-length floor on
 * the register/change/reset DTOs, so it is purely additive: with PASSWORD_POLICY
 * unset the platform uses the DEFAULT policy (8 characters minimum, at least one
 * letter and one digit — nothing more), and an operator opts into the paranoid
 * policy with PASSWORD_POLICY=strict.
 *
 * Kept dependency-free on purpose (no zxcvbn / HaveIBeenPwned network call in the
 * request path). A compact denylist of the most-abused passwords covers the
 * "common password" requirement offline; wire an external breach check at the
 * edge if you want more.
 */

export interface PasswordPolicy {
  minLength: number;
  requireLetter: boolean;
  requireUpper: boolean;
  requireLower: boolean;
  requireNumber: boolean;
  requireSpecial: boolean;
  blockCommon: boolean;
}

/** The default behaviour: 8+ characters, at least one letter and one digit. */
function legacyPolicy(): PasswordPolicy {
  const min = Number(process.env.PASSWORD_MIN_LENGTH ?? 8);
  return {
    minLength: Number.isFinite(min) && min > 0 ? min : 8,
    requireLetter: true,
    requireUpper: false,
    requireLower: false,
    requireNumber: true,
    requireSpecial: false,
    blockCommon: false,
  };
}

/** The paranoid policy: 16 chars, all character classes, no common passwords. */
function strictPolicy(): PasswordPolicy {
  const min = Number(process.env.PASSWORD_MIN_LENGTH ?? 16);
  return {
    minLength: Number.isFinite(min) && min >= 16 ? min : 16,
    requireLetter: true,
    requireUpper: true,
    requireLower: true,
    requireNumber: true,
    requireSpecial: true,
    blockCommon: true,
  };
}

/** The policy in force for this process, chosen by PASSWORD_POLICY. */
export function activePasswordPolicy(): PasswordPolicy {
  return process.env.PASSWORD_POLICY === 'strict' ? strictPolicy() : legacyPolicy();
}

// A small, high-signal denylist (not exhaustive — the top offenders and obvious
// app-specific guesses). Compared case-insensitively.
const COMMON_PASSWORDS = new Set(
  [
    'password', 'password1', 'password123', '123456', '12345678', '123456789', '1234567890',
    'qwerty', 'qwertyuiop', 'azerty', 'letmein', 'welcome', 'admin', 'admin123', 'root',
    'iloveyou', 'monkey', 'dragon', 'football', 'baseball', 'abc123', '000000', '111111',
    'changeme', 'passw0rd', 'p@ssw0rd', 'secret', 'sunshine', 'princess', 'eduscola',
  ].map((p) => p.toLowerCase()),
);

const SPECIAL_RE = /[^A-Za-z0-9]/;

/**
 * Validate a password against the active policy. Returns the full list of
 * violations (empty = OK) so the UI can show everything that's wrong at once.
 */
export function validatePassword(password: string, policy: PasswordPolicy = activePasswordPolicy()): {
  ok: boolean;
  errors: string[];
} {
  const errors: string[] = [];
  const pw = password ?? '';
  if (pw.length < policy.minLength) errors.push(`Password must be at least ${policy.minLength} characters.`);
  if (policy.requireLetter && !/[A-Za-z]/.test(pw)) errors.push('Password must include a letter.');
  if (policy.requireUpper && !/[A-Z]/.test(pw)) errors.push('Password must include an uppercase letter.');
  if (policy.requireLower && !/[a-z]/.test(pw)) errors.push('Password must include a lowercase letter.');
  if (policy.requireNumber && !/[0-9]/.test(pw)) errors.push('Password must include a number.');
  if (policy.requireSpecial && !SPECIAL_RE.test(pw)) errors.push('Password must include a special character.');
  if (policy.blockCommon && COMMON_PASSWORDS.has(pw.toLowerCase())) errors.push('That password is too common — choose another.');
  return { ok: errors.length === 0, errors };
}
