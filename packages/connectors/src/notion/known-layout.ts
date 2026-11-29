/** The property layout the Notion connector expects/creates, per CLAUDE.md "External
 * identifiers" (Rostom's "💷 Expenses" database schema, FR-014). */
export const KNOWN_LAYOUT: Record<string, unknown> = {
  Expense: { title: {} },
  Amount: { number: { format: 'number' } },
  Currency: { select: {} },
  Date: { date: {} },
  Category: { select: {} },
  'Paid with': {
    select: {
      options: [{ name: 'Card' }, { name: 'Cash' }, { name: 'Bank transfer' }, { name: 'Other' }],
    },
  },
  Kind: { select: { options: [{ name: 'Fixed' }, { name: 'Variable' }, { name: 'One-off' }] } },
  Notes: { rich_text: {} },
  'Added via': {
    select: { options: [{ name: 'Dashboard' }, { name: 'Notion' }, { name: 'Phone' }] },
  },
  'Expense ID': { rich_text: {} },
};

export const KNOWN_LAYOUT_PROPERTY_NAMES = Object.keys(KNOWN_LAYOUT);

/** Thrown when a table can't be turned into the known layout (match 'none'). */
export class NotionLayoutError extends Error {
  constructor(message = 'This table does not match the expected layout') {
    super(message);
    this.name = 'NotionLayoutError';
  }
}

export const expectedType = (name: string): string =>
  Object.keys(KNOWN_LAYOUT[name] as object)[0] as string;

/** Compares a data source's property map (name -> { type }) with KNOWN_LAYOUT. ready: every
 * column present; fixable: Expense/Amount/Date right, others absent (additive fix); none: a
 * known name has the wrong type, or the core three are wrong or absent. Names are case-sensitive. */
export function classifyLayout(properties: Record<string, unknown>): {
  match: 'ready' | 'fixable' | 'none';
  missing: string[];
} {
  const typeAt = (name: string): string | undefined =>
    (properties[name] as { type?: string } | undefined)?.type;
  const none = { match: 'none' as const, missing: [] };
  const missing: string[] = [];
  for (const name of KNOWN_LAYOUT_PROPERTY_NAMES) {
    if (!(name in properties)) missing.push(name);
    else if (typeAt(name) !== expectedType(name)) return none;
  }
  if (['Expense', 'Amount', 'Date'].some((n) => missing.includes(n))) return none;
  return missing.length === 0 ? { match: 'ready', missing } : { match: 'fixable', missing };
}
