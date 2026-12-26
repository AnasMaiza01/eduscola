import { expect, test } from 'vitest';
import { formatFirstName, formatFullName, formatLastName, namePartsSwapped } from './person-name';

test('surname in capitals, first name capitalised (feedback #771)', () => {
  expect(formatLastName(' ben  hmida ')).toBe('BEN HMIDA');
  expect(formatFirstName('MOHAMED AZIZ')).toBe('Mohamed Aziz');
  expect(formatFirstName('jean-pierre')).toBe('Jean-Pierre');
  expect(formatFirstName('ÉLODIE')).toBe('Élodie');
});

test('the full name keeps its word order', () => {
  expect(formatFullName('ELYES GUETTAT', 'ELYES', 'GUETTAT')).toBe('Elyes GUETTAT');
  expect(formatFullName('zairi sajeh', 'sajeh', 'zairi')).toBe('ZAIRI Sajeh');
  expect(formatFullName('Walid Miledi', 'Walid', 'Miledi')).toBe('Walid MILEDI');
});

test('parts stored the wrong way round do not flip a surname already in capitals', () => {
  expect(namePartsSwapped('SMAALI Ahmed', 'SMAALI', 'Ahmed')).toBe(true);
  expect(formatFullName('SMAALI Ahmed', 'SMAALI', 'Ahmed')).toBe('SMAALI Ahmed');
  expect(namePartsSwapped('ELYES GUETTAT', 'ELYES', 'GUETTAT')).toBe(false);
});

test('without the two parts, only a surname already in capitals is trusted', () => {
  expect(formatFullName('sawsen  RAHMOUNI')).toBe('Sawsen RAHMOUNI');
  expect(formatFullName('JEBAL SALWA')).toBe('JEBAL SALWA');
  expect(formatFullName('Maroua Akrimi')).toBe('Maroua Akrimi');
  expect(formatFullName('Ali A.')).toBe('Ali A.');
});
