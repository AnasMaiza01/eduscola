const TENANT_CODE = /^[a-z][a-z0-9_]{0,40}$/;
const TENANT_SCHEMA = /^t_[a-z][a-z0-9_]{0,40}$/;
const VARIABLE_NAME = /^[a-z][a-z0-9_]*$/;

export function tenantSchemaFor(tenantId) {
  const tenantCode = String(tenantId).replace(/-/g, '_');
  if (!TENANT_CODE.test(tenantCode)) {
    throw new Error('Invalid tenant ID.');
  }
  return `t_${tenantCode}`;
}

export function assertTenantSchema(schema) {
  if (!TENANT_SCHEMA.test(schema)) {
    throw new Error('Invalid tenant schema.');
  }
  return schema;
}

export function quoteIdentifier(identifier) {
  if (typeof identifier !== 'string' || identifier.length === 0 || identifier.includes('\0')) {
    throw new Error('Invalid SQL identifier.');
  }
  return `"${identifier.replaceAll('"', '""')}"`;
}

export function psqlVariableArgs(variables) {
  return Object.entries(variables).flatMap(([name, value]) => {
    if (!VARIABLE_NAME.test(name) || value === null || value === undefined) {
      throw new Error('Invalid psql variable.');
    }
    return ['-v', `${name}=${String(value)}`];
  });
}
