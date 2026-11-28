/**
 * Which accounts should pay each credit card, and how much. A card's debt
 * is made of its most recent purchases (payments clear the oldest first),
 * so working back from the newest charge until they add up to what's owed
 * finds the unpaid ones. Each was filed to an envelope, each envelope's
 * money sits in an account (its linked account), and that account owes the
 * card for it.
 */
import type { Cents } from './money.ts';

export type CardRow = {
  date: string;
  /** Negative for a purchase, positive for a refund or credit. */
  amount: Cents;
  kind: string | null;
  envelopeId: string | null;
  transferId: string | null;
  /** The row the bank first reported the card's balance on. */
  startingBalance: boolean;
};

/** Where part of a card's debt should be paid from. */
export type PayoffSource =
  | { kind: 'account'; accountId: string; amount: Cents; envelopes: { envelopeId: string; amount: Cents }[] }
  | { kind: 'unfiled'; amount: Cents }
  | { kind: 'untied'; amount: Cents; envelopes: { envelopeId: string; amount: Cents }[] }
  | { kind: 'before'; amount: Cents };

export type CardPayoff = { owed: Cents; sources: PayoffSource[] };

/**
 * `balance` is the card's balance (negative when money is owed); `rows` are
 * its transactions (split parts, not split parents) in any order;
 * `accountOf` gives an envelope's linked account, if any.
 */
export function cardPayoff(
  cardId: string,
  balance: Cents,
  rows: CardRow[],
  accountOf: (envelopeId: string) => string | null,
): CardPayoff {
  const owed = Math.max(0, -balance);
  const sources = new Map<string, PayoffSource>();
  const add = (key: string, make: () => PayoffSource, amount: Cents, envelopeId?: string) => {
    const s = sources.get(key) ?? make();
    s.amount += amount;
    if (envelopeId && 'envelopes' in s) {
      const e = s.envelopes.find(x => x.envelopeId === envelopeId);
      if (e) e.amount += amount;
      else s.envelopes.push({ envelopeId, amount });
    }
    sources.set(key, s);
  };
  const credit = (row: CardRow, amount: Cents) => {
    if (row.startingBalance) return add('before', () => ({ kind: 'before', amount: 0 }), amount);
    if (row.kind === null || !row.envelopeId) return add('unfiled', () => ({ kind: 'unfiled', amount: 0 }), amount);
    const from = accountOf(row.envelopeId);
    if (!from || from === cardId) {
      return add('untied', () => ({ kind: 'untied', amount: 0, envelopes: [] }), amount, row.envelopeId);
    }
    add(`account:${from}`, () => ({ kind: 'account', accountId: from, amount: 0, envelopes: [] }), amount, row.envelopeId);
  };

  // Payments and transfers clear debt rather than make it.
  const purchases = rows
    .filter(r => r.amount !== 0 && r.transferId === null && r.kind !== 'transfer')
    .sort((a, b) => b.date.localeCompare(a.date));
  let remaining = owed;
  for (const row of purchases) {
    if (remaining <= 0) break;
    if (row.amount > 0) {
      // A refund lowered the balance, so the debt reaches further back.
      credit(row, -row.amount);
      remaining += row.amount;
      continue;
    }
    const take = Math.min(-row.amount, remaining);
    credit(row, take);
    remaining -= take;
  }
  // Debt older than any history the app has.
  if (remaining > 0) add('before', () => ({ kind: 'before', amount: 0 }), remaining);

  const list = [...sources.values()].filter(s => s.amount !== 0);
  for (const s of list) if ('envelopes' in s) s.envelopes = s.envelopes.filter(e => e.amount !== 0).sort((a, b) => b.amount - a.amount);
  const rank = { account: 0, untied: 1, unfiled: 2, before: 3 };
  return { owed, sources: list.sort((a, b) => rank[a.kind] - rank[b.kind] || b.amount - a.amount) };
}
