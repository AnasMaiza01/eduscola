import { createPublicKey, verify, type KeyObject } from 'crypto';

/**
 * Version 1 plugin package. A package is a signed description of a plugin that
 * is already built into this backend. It is not code: there is no entry point,
 * assembly, or SQL. The desktop and the gateway both check the signature
 * before a tenant install or activation is offered.
 *
 * The signed payload is this exact UTF-8 text (no JSON key order):
 *
 *   eduscola-plugin-package/v1
 *   id=<id>
 *   version=<version>
 *   offlineCompatible=true|false
 *   dependencies=<ids sorted, comma-separated>
 *   minPlatformVersion=<version>
 *
 * `signature` is RSA-SHA256 (PKCS#1 v1.5), base64, verified with the registry
 * public key in PEM (SPKI).
 */
export const PLUGIN_PACKAGE_CONTRACT_VERSION = 1;

const ID = /^[a-z][a-z0-9-]*$/;
const SEMVER = /^\d+\.\d+\.\d+$/;
const FORBIDDEN = new Set(['entry', 'assembly', 'main', 'script', 'code', 'sql', 'migrations', 'require', 'import', 'dll']);

export interface PluginPackageBody {
  contractVersion: number;
  id: string;
  version: string;
  offlineCompatible: boolean;
  dependencies: string[];
  minPlatformVersion: string;
  signature: string;
}

export function pluginPackagePayload(body: Omit<PluginPackageBody, 'signature'>): string {
  const dependencies = [...body.dependencies].sort().join(',');
  return [
    'eduscola-plugin-package/v1',
    `id=${body.id}`,
    `version=${body.version}`,
    `offlineCompatible=${body.offlineCompatible ? 'true' : 'false'}`,
    `dependencies=${dependencies}`,
    `minPlatformVersion=${body.minPlatformVersion}`,
  ].join('\n');
}

export interface VerifiedPluginPackage {
  ok: true;
  package: PluginPackageBody;
}

export interface RejectedPluginPackage {
  ok: false;
  error: string;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function readPackage(value: unknown): PluginPackageBody | string {
  const raw = asRecord(value);
  if (!raw) return 'package must be an object';
  for (const key of Object.keys(raw)) {
    if (FORBIDDEN.has(key)) return `package must not contain ${key}`;
  }
  const allowed = new Set(['contractVersion', 'id', 'version', 'offlineCompatible', 'dependencies', 'minPlatformVersion', 'signature']);
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) return `package field ${key} is not part of contract v1`;
  }
  if (raw.contractVersion !== PLUGIN_PACKAGE_CONTRACT_VERSION) return 'unsupported plugin package contract';
  if (typeof raw.id !== 'string' || !ID.test(raw.id)) return 'invalid plugin id';
  if (typeof raw.version !== 'string' || !SEMVER.test(raw.version)) return 'invalid plugin version';
  if (typeof raw.minPlatformVersion !== 'string' || !SEMVER.test(raw.minPlatformVersion)) return 'invalid platform version';
  if (typeof raw.offlineCompatible !== 'boolean') return 'offlineCompatible must be a boolean';
  if (!Array.isArray(raw.dependencies) || raw.dependencies.some((item) => typeof item !== 'string' || !ID.test(item))) {
    return 'dependencies must be plugin ids';
  }
  if (typeof raw.signature !== 'string' || !raw.signature.trim()) return 'missing signature';
  return {
    contractVersion: PLUGIN_PACKAGE_CONTRACT_VERSION,
    id: raw.id,
    version: raw.version,
    offlineCompatible: raw.offlineCompatible,
    dependencies: raw.dependencies,
    minPlatformVersion: raw.minPlatformVersion,
    signature: raw.signature.trim(),
  };
}

function loadPublicKey(pem: string): KeyObject | string {
  const text = pem.trim();
  if (!text.includes('BEGIN PUBLIC KEY')) return 'public key must be an SPKI PEM';
  try {
    return createPublicKey(text);
  } catch {
    return 'public key is not a valid PEM';
  }
}

/**
 * Verify a registry package. `pinnedPublicKeyPem`, when set, is the only key
 * this process accepts (PLUGIN_REGISTRY_PUBLIC_KEY). A missing pin still
 * requires a valid signature for the key the caller presents.
 */
export function verifyPluginPackage(
  input: unknown,
  pinnedPublicKeyPem?: string,
): VerifiedPluginPackage | RejectedPluginPackage {
  const body = asRecord(input);
  if (!body) return { ok: false, error: 'body must be an object' };
  const pem = typeof body.publicKeyPem === 'string' ? body.publicKeyPem : '';
  const parsed = readPackage(body.package);
  if (typeof parsed === 'string') return { ok: false, error: parsed };
  const pin = pinnedPublicKeyPem?.trim();
  if (pin && pem.trim() !== pin) return { ok: false, error: 'public key does not match the pinned registry key' };
  const key = loadPublicKey(pem);
  if (typeof key === 'string') return { ok: false, error: key };
  let signature: Buffer;
  try {
    signature = Buffer.from(parsed.signature, 'base64');
  } catch {
    return { ok: false, error: 'signature is not base64' };
  }
  const payload = Buffer.from(pluginPackagePayload(parsed), 'utf8');
  const valid = verify('sha256', payload, key, signature);
  if (!valid) return { ok: false, error: 'signature is invalid' };
  return { ok: true, package: parsed };
}
