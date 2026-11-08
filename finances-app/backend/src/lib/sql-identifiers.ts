const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function quoteSqlIdentifier(identifier: string): string {
  if (!IDENTIFIER.test(identifier)) throw new Error('Invalid SQL identifier.');
  return `"${identifier}"`;
}

export function quoteSqlPath(path: string): string {
  return path.split('.').map(quoteSqlIdentifier).join('.');
}

export function quoteSqlOrder(order: string): string {
  return order.split(',').map((part) => {
    const match = /^([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)(?:\s+(ASC|DESC))?$/i.exec(part.trim());
    if (!match) throw new Error('Invalid SQL order clause.');
    return `${quoteSqlPath(match[1])}${match[2] ? ` ${match[2].toUpperCase()}` : ''}`;
  }).join(', ');
}
