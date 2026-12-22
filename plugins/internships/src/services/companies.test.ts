import assert from 'node:assert/strict';
import { test } from 'vitest';
import type { PluginAi } from '@eduscola/contracts';
import { aiMatchCompany, closeCompanies, companyKey, keySimilarity, type KnownCompany } from './companies';

test('a company key ignores accents, case, punctuation and legal forms', () => {
  assert.equal(companyKey('  VERMEG S.A. '), 'vermeg');
  assert.equal(companyKey('Vermeg'), 'vermeg');
  assert.equal(companyKey('Société Générale'), 'societe generale', '« Société » can be the name itself');
  assert.ok(keySimilarity(companyKey('Sté Vermeg'), 'vermeg') >= 0.5, '« Sté Vermeg » is left to the AI');
  assert.equal(companyKey('Tunisie Télécom'), companyKey('TUNISIE TELECOM SA'));
  assert.equal(companyKey('Ernst & Young'), 'ernst and young');
  assert.equal(companyKey('SARL'), 'sarl', 'a name made only of a legal form keeps it');
  assert.equal(companyKey('  '), '');
  assert.notEqual(companyKey('Vermeg Tunisie'), companyKey('Vermeg'), 'a longer name is not the same key: the AI decides');
});

test('close spellings are candidates, unrelated names are not', () => {
  assert.ok(keySimilarity('vermeg tunisie', 'vermeg') >= 0.5, 'one name inside the other');
  assert.ok(keySimilarity('vermeeg', 'vermeg') >= 0.5, 'a typo');
  assert.ok(keySimilarity('sofrecom', 'vermeg') < 0.5);
  const known: KnownCompany[] = [
    { id: '1', name: 'Vermeg', city: 'Tunis', keys: ['vermeg'] },
    { id: '2', name: 'Sofrecom', city: null, keys: ['sofrecom'] },
    { id: '3', name: 'Telnet', city: null, keys: ['telnet', 'telnet holding'] },
  ];
  assert.deepEqual(closeCompanies('vermeg tunisie', known).map((c) => c.id), ['1']);
  assert.deepEqual(closeCompanies('telnet holding sfax', known).map((c) => c.id), ['3'], 'a recorded spelling counts');
  assert.deepEqual(closeCompanies('orange', known), []);
});

test('the AI may only answer with a candidate it was offered; anything else is "none"', async () => {
  const candidates: KnownCompany[] = [{ id: '7', name: 'Vermeg', city: 'Tunis', keys: ['vermeg'] }];
  let prompt = '';
  const answering = (companyId: unknown): PluginAi => ({
    complete: async () => { throw new Error('not used'); },
    extract: async (req) => { prompt = req.prompt; return { input: { companyId }, provider: 'test', model: 'test', usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 } }; },
  });
  assert.equal(await aiMatchCompany(answering('7'), { name: 'Vermeg Tunisie', city: null }, candidates, 'u1'), '7');
  assert.deepEqual(JSON.parse(prompt), { company: { name: 'Vermeg Tunisie', city: null }, directory: [{ id: '7', name: 'Vermeg', city: 'Tunis' }] }, 'names and cities only');
  assert.equal(await aiMatchCompany(answering('none'), { name: 'Vermeg Tunisie', city: null }, candidates, null), null);
  assert.equal(await aiMatchCompany(answering('8'), { name: 'Vermeg Tunisie', city: null }, candidates, null), null, 'an id that was not offered');
  const failing: PluginAi = { complete: async () => { throw new Error('x'); }, extract: async () => { throw new Error('AI is off'); } };
  assert.equal(await aiMatchCompany(failing, { name: 'Vermeg Tunisie', city: null }, candidates, null), null, 'a failure is "none", never an error');
  assert.equal(await aiMatchCompany(failing, { name: 'Orange', city: null }, [], null), null, 'no candidate, no call');
});
