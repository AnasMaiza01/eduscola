import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertTenantSchema,
  psqlVariableArgs,
  quoteIdentifier,
  tenantSchemaFor,
} from './lib/sql-safety.mjs';

test('tenant schema helper accepts normalized tenant IDs and rejects SQL-shaped input', () => {
  assert.equal(tenantSchemaFor('iteam-university'), 't_iteam_university');
  assert.equal(assertTenantSchema('t_acme_2'), 't_acme_2');
  assert.throws(() => tenantSchemaFor("acme'; DROP SCHEMA public;--"), /Invalid tenant ID/);
  assert.throws(() => assertTenantSchema('t_acme; DROP SCHEMA public'), /Invalid tenant schema/);
});

test('SQL identifiers are escaped and psql values remain separate arguments', () => {
  assert.equal(quoteIdentifier('table"name'), '"table""name"');
  assert.deepEqual(psqlVariableArgs({ tenant_schema: 't_acme', tenant_id: "x'; SELECT 1;--" }), [
    '-v', 'tenant_schema=t_acme', '-v', "tenant_id=x'; SELECT 1;--",
  ]);
  assert.throws(() => quoteIdentifier(''), /Invalid SQL identifier/);
  assert.throws(() => psqlVariableArgs({ 'bad-name': 'value' }), /Invalid psql variable/);
});
