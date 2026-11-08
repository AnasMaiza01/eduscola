export function quoteSqlIdentifier(identifier: string): string {
  if (!identifier || identifier.includes('\0')) {
    throw new Error('Invalid SQL identifier');
  }
  return `"${identifier.replace(/"/g, '""')}"`;
}
