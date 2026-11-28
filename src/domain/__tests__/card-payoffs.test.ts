import { cardPayoff, type CardRow } from '../card-payoffs';

const row = (r: Partial<CardRow> & Pick<CardRow, 'date' | 'amount'>): CardRow => ({
  kind: 'spending',
  envelopeId: null,
  transferId: null,
  startingBalance: false,
  ...r,
});

// Free to spend and Gifts live in checking 7878; Travel fund in savings.
const accountOf = (id: string) => ({ fts: 'chk7878', gifts: 'chk7878', travel: 'sav', misc: null })[id] ?? null;

describe('cardPayoff', () => {
  it('pays $10 of Free to spend from the account Free to spend lives in', () => {
    const rows = [row({ date: '2026-11-20', amount: -1000, envelopeId: 'fts' })];
    expect(cardPayoff('vx', -1000, rows, accountOf)).toEqual({
      owed: 1000,
      sources: [{ kind: 'account', accountId: 'chk7878', amount: 1000, envelopes: [{ envelopeId: 'fts', amount: 1000 }] }],
    });
  });

  it('adds $5 of Gifts from the same account: $15 in all', () => {
    const rows = [
      row({ date: '2026-11-20', amount: -1000, envelopeId: 'fts' }),
      row({ date: '2026-11-21', amount: -500, envelopeId: 'gifts' }),
    ];
    const { sources } = cardPayoff('vx', -1500, rows, accountOf);
    expect(sources).toEqual([
      {
        kind: 'account',
        accountId: 'chk7878',
        amount: 1500,
        envelopes: [
          { envelopeId: 'fts', amount: 1000 },
          { envelopeId: 'gifts', amount: 500 },
        ],
      },
    ]);
  });

  it('counts only purchases not yet paid off: payments clear the oldest first', () => {
    const rows = [
      row({ date: '2026-10-05', amount: -40000, envelopeId: 'travel' }), // paid off
      row({ date: '2026-10-20', amount: 40000, kind: 'transfer', transferId: 't1' }), // the payment
      row({ date: '2026-11-03', amount: -2500, envelopeId: 'fts' }),
    ];
    expect(cardPayoff('vx', -2500, rows, accountOf).sources).toEqual([
      expect.objectContaining({ kind: 'account', accountId: 'chk7878', amount: 2500 }),
    ]);
  });

  it('splits a partly paid purchase', () => {
    const rows = [
      row({ date: '2026-11-01', amount: -3000, envelopeId: 'travel' }),
      row({ date: '2026-11-10', amount: -1000, envelopeId: 'fts' }),
    ];
    // $25 owed: the $10 newest, then $15 of the $30.
    const amounts = cardPayoff('vx', -2500, rows, accountOf).sources.map(s => [s.kind === 'account' ? s.accountId : s.kind, s.amount]);
    expect(amounts).toEqual([
      ['sav', 1500],
      ['chk7878', 1000],
    ]);
  });

  it('keeps unfiled purchases, envelopes with no account, and older debt apart', () => {
    const rows = [
      row({ date: '2026-05-31', amount: -20000, kind: null, startingBalance: true }),
      row({ date: '2026-11-01', amount: -700, envelopeId: 'misc' }),
      row({ date: '2026-11-02', amount: -300, kind: null }),
    ];
    const { sources } = cardPayoff('vx', -30000, rows, accountOf);
    expect(sources.map(s => [s.kind, s.amount])).toEqual([
      ['untied', 700],
      ['unfiled', 300],
      ['before', 29000],
    ]);
  });

  it('follows a refund further back', () => {
    const rows = [
      row({ date: '2026-11-01', amount: -2000, envelopeId: 'travel' }),
      row({ date: '2026-11-05', amount: -1000, envelopeId: 'fts' }),
      row({ date: '2026-11-06', amount: 1000, envelopeId: 'fts' }), // returned
    ];
    expect(cardPayoff('vx', -2000, rows, accountOf).sources).toEqual([
      expect.objectContaining({ kind: 'account', accountId: 'sav', amount: 2000 }),
    ]);
  });

  it('owes nothing on a card that is paid off or in credit', () => {
    expect(cardPayoff('vx', 1200, [row({ date: '2026-11-01', amount: -500, envelopeId: 'fts' })], accountOf)).toEqual({
      owed: 0,
      sources: [],
    });
  });
});
