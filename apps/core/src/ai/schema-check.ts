/**
 * Checks a structured answer against the tool's JSON Schema, whatever provider
 * produced it. Providers promise the shape (`strict`), but the promise differs
 * per vendor and per model, so the platform verifies instead of trusting: a
 * caller of `extract` never receives an object that breaks its own schema.
 *
 * Covers the strict-tool subset the contract allows — type (incl. a list of
 * types), properties, required, additionalProperties: false, items, enum, anyOf.
 * Returns the path of the first violation, or null when the value conforms. The
 * path names schema keys only, never a value, so it is safe to log.
 */
type Schema = Record<string, unknown>;

function typeOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  return typeof value;
}

function typeMatches(value: unknown, type: string): boolean {
  const actual = typeOf(value);
  return actual === type || (type === 'number' && actual === 'integer');
}

export function schemaViolation(value: unknown, schema: Schema, path = '$'): string | null {
  if (Array.isArray(schema.anyOf)) {
    const options = schema.anyOf as Schema[];
    return options.some((o) => schemaViolation(value, o, path) === null) ? null : `${path}: matches none of the allowed shapes`;
  }
  if (Array.isArray(schema.enum) && !schema.enum.some((e) => e === value)) return `${path}: not one of the allowed values`;
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? (schema.type as string[]) : [String(schema.type)];
    if (!types.some((t) => typeMatches(value, t))) return `${path}: expected ${types.join(' or ')}, got ${typeOf(value)}`;
  }
  if (typeOf(value) === 'object') {
    const obj = value as Record<string, unknown>;
    const props = (schema.properties ?? {}) as Record<string, Schema>;
    for (const key of Array.isArray(schema.required) ? (schema.required as string[]) : []) {
      if (!(key in obj)) return `${path}.${key}: missing`;
    }
    for (const key of Object.keys(obj)) {
      const sub = props[key];
      if (!sub) {
        // The key itself came from the model, so it is not echoed.
        if (schema.additionalProperties === false) return `${path}: unexpected property`;
        continue;
      }
      const v = schemaViolation(obj[key], sub, `${path}.${key}`);
      if (v) return v;
    }
  }
  if (Array.isArray(value) && schema.items && typeof schema.items === 'object') {
    for (let i = 0; i < value.length; i++) {
      const v = schemaViolation(value[i], schema.items as Schema, `${path}[${i}]`);
      if (v) return v;
    }
  }
  return null;
}
