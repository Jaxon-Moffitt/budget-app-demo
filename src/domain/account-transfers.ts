/**
 * Which bank transfers make every on-budget account hold what its envelopes
 * say. An account should hold the balances of the envelopes tied to it (their
 * linked account). Ready to assign, and envelopes tied to no open budget
 * account, belong in the account paychecks land in. Each account's surplus
 * or shortfall is then paired up into transfers.
 *
 * The amounts add up to zero because Ready to assign plus every envelope
 * equals the cash in budget accounts, so `actual` should be the app's own
 * sum of transactions rather than the bank's balance (pending charges and
 * sync lag would otherwise show up as transfers to make).
 */
import type { PayoffSource } from './card-payoffs.ts';
import type { Cents } from './money.ts';

export type TransferAccount = { id: string; actual: Cents; isCard: boolean };

export type AccountPosition = {
  accountId: string;
  actual: Cents;
  target: Cents;
  /** Positive: holds more than its envelopes; negative: less. */
  difference: Cents;
  envelopes: { envelopeId: string; amount: Cents }[];
  /** Ready to assign and untied envelopes counted here, the paycheck account. */
  includesUnassigned: boolean;
};

export type AccountTransfer = {
  from: string;
  to: string;
  amount: Cents;
  /** For a card payment: the envelopes whose purchases it covers. */
  envelopes: { envelopeId: string; amount: Cents }[];
};

export type TransferPlan = {
  positions: AccountPosition[];
  transfers: AccountTransfer[];
  /** What no transfer explains (the totals don't add up): per account. */
  unmatched: { accountId: string; amount: Cents }[];
  /** Ready to assign plus untied envelopes when there's no paycheck account. */
  unplaced: Cents;
};

export type TransferInput = {
  accounts: TransferAccount[];
  envelopes: { id: string; balance: Cents; linkedAccountId: string | null }[];
  readyToAssign: Cents;
  /** Where paychecks land; null when it can't be told. */
  homeAccountId: string | null;
  /** cardPayoff() sources for each card, used to pay it from the right account first. */
  cardSources?: Map<string, PayoffSource[]>;
};

export function planTransfers({ accounts, envelopes, readyToAssign, homeAccountId, cardSources }: TransferInput): TransferPlan {
  const ids = new Set(accounts.map(a => a.id));
  const home = homeAccountId && ids.has(homeAccountId) ? homeAccountId : null;
  const positions = new Map<string, AccountPosition>(
    accounts.map(a => [
      a.id,
      { accountId: a.id, actual: a.actual, target: 0, difference: 0, envelopes: [], includesUnassigned: a.id === home },
    ]),
  );
  let unplaced = readyToAssign;
  for (const e of envelopes) {
    const at = e.linkedAccountId && ids.has(e.linkedAccountId) ? e.linkedAccountId : null;
    if (at) {
      const p = positions.get(at)!;
      p.target += e.balance;
      if (e.balance !== 0) p.envelopes.push({ envelopeId: e.id, amount: e.balance });
    } else {
      unplaced += e.balance;
    }
  }
  if (home) {
    positions.get(home)!.target += unplaced;
    unplaced = 0;
  }
  for (const p of positions.values()) {
    p.difference = p.actual - p.target;
    p.envelopes.sort((a, b) => b.amount - a.amount);
  }

  const left = new Map([...positions.values()].map(p => [p.accountId, p.difference]));
  const transfers: AccountTransfer[] = [];
  const move = (from: string, to: string, amount: Cents, envs: AccountTransfer['envelopes'] = []) => {
    if (amount <= 0) return;
    left.set(from, left.get(from)! - amount);
    left.set(to, left.get(to)! + amount);
    const same = transfers.find(t => t.from === from && t.to === to);
    if (same) {
      same.amount += amount;
      same.envelopes.push(...envs);
    } else transfers.push({ from, to, amount, envelopes: envs });
  };

  // Cards first, in full: each purchase is paid by the account its envelope
  // lives in, and purchases with no account behind them (unfiled, untied,
  // older debt) by the paycheck account, where that money is counted. An
  // account this leaves short is topped up below, so moving money from a
  // savings envelope reads as savings → checking, not savings → card.
  for (const a of accounts) {
    if (!a.isCard) continue;
    for (const s of cardSources?.get(a.id) ?? []) {
      const from = s.kind === 'account' ? s.accountId : home;
      if (!from || from === a.id || !left.has(from)) continue;
      const amount = Math.min(s.amount, Math.max(0, -left.get(a.id)!));
      move(from, a.id, amount, 'envelopes' in s && amount === s.amount ? s.envelopes : []);
    }
  }

  // Then the largest surplus pays the largest shortfall until one runs out.
  for (;;) {
    const entries = [...left.entries()];
    const surplus = entries.filter(([, v]) => v > 0).sort((x, y) => y[1] - x[1])[0];
    const short = entries.filter(([, v]) => v < 0).sort((x, y) => x[1] - y[1])[0];
    if (!surplus || !short) break;
    move(surplus[0], short[0], Math.min(surplus[1], -short[1]));
  }

  const order = accounts.map(a => a.id);
  const cardIds = new Set(accounts.filter(a => a.isCard).map(a => a.id));
  return {
    positions: order.map(id => positions.get(id)!),
    // Top-ups between bank accounts first, so the money is there to pay cards.
    transfers: transfers.sort((x, y) => Number(cardIds.has(x.to)) - Number(cardIds.has(y.to)) || y.amount - x.amount),
    unmatched: order.flatMap(id => (left.get(id) ? [{ accountId: id, amount: left.get(id)! }] : [])),
    unplaced,
  };
}

/**
 * The account paychecks land in: the one with the most income in the given
 * rows (Ready to assign income only), among the candidate accounts.
 */
export function paycheckAccount(income: { accountId: string; amount: Cents }[], candidates: Set<string>): string | null {
  const totals = new Map<string, Cents>();
  for (const r of income) if (candidates.has(r.accountId)) totals.set(r.accountId, (totals.get(r.accountId) ?? 0) + r.amount);
  let best: string | null = null;
  for (const [id, total] of totals) if (best === null || total > totals.get(best)!) best = id;
  return best;
}
