import { paycheckAccount, planTransfers, type TransferInput } from '../account-transfers';

// Checking 7878 holds Rent and Free to spend; savings 3310 holds Down payment.
const base = (over: Partial<TransferInput> = {}): TransferInput => ({
  accounts: [
    { id: 'chk', actual: 150000, isCard: false },
    { id: 'dp', actual: 500000, isCard: false },
  ],
  envelopes: [
    { id: 'rent', balance: 120000, linkedAccountId: 'chk' },
    { id: 'fts', balance: 20000, linkedAccountId: 'chk' },
    { id: 'down', balance: 500000, linkedAccountId: 'dp' },
  ],
  readyToAssign: 10000,
  homeAccountId: 'chk',
  ...over,
});

describe('planTransfers', () => {
  it('needs nothing when every account holds what its envelopes say', () => {
    const plan = planTransfers(base());
    expect(plan.transfers).toEqual([]);
    expect(plan.positions.map(p => p.difference)).toEqual([0, 0]);
    expect(plan.unmatched).toEqual([]);
  });

  it('moves $100 from the down payment account after moving $100 from Down payment to Rent', () => {
    const plan = planTransfers(
      base({
        envelopes: [
          { id: 'rent', balance: 130000, linkedAccountId: 'chk' },
          { id: 'fts', balance: 20000, linkedAccountId: 'chk' },
          { id: 'down', balance: 490000, linkedAccountId: 'dp' },
        ],
      }),
    );
    expect(plan.transfers).toEqual([{ from: 'dp', to: 'chk', amount: 10000, envelopes: [] }]);
    expect(plan.positions.find(p => p.accountId === 'dp')).toMatchObject({ target: 490000, difference: 10000 });
  });

  it('counts Ready to assign and untied envelopes in the paycheck account', () => {
    const plan = planTransfers(
      base({
        envelopes: [
          { id: 'rent', balance: 120000, linkedAccountId: 'chk' },
          { id: 'fts', balance: 20000, linkedAccountId: null },
          { id: 'down', balance: 500000, linkedAccountId: 'dp' },
        ],
      }),
    );
    expect(plan.transfers).toEqual([]);
    expect(plan.positions[0]).toMatchObject({ target: 150000, includesUnassigned: true });
  });

  it('pays a card from the account whose envelopes its purchases came out of', () => {
    // $15 on the card: $10 Free to spend and $5 Gifts, both kept in checking.
    const plan = planTransfers({
      accounts: [
        { id: 'chk', actual: 150000, isCard: false },
        { id: 'sav', actual: 50000, isCard: false },
        { id: 'vx', actual: -1500, isCard: true },
      ],
      envelopes: [
        { id: 'fts', balance: 18500, linkedAccountId: 'chk' },
        { id: 'travel', balance: 50000, linkedAccountId: 'sav' },
      ],
      readyToAssign: 130000,
      homeAccountId: 'chk',
      cardSources: new Map([
        [
          'vx',
          [
            {
              kind: 'account',
              accountId: 'chk',
              amount: 1500,
              envelopes: [
                { envelopeId: 'fts', amount: 1000 },
                { envelopeId: 'gifts', amount: 500 },
              ],
            },
          ],
        ],
      ]),
    });
    expect(plan.transfers).toEqual([
      {
        from: 'chk',
        to: 'vx',
        amount: 1500,
        envelopes: [
          { envelopeId: 'fts', amount: 1000 },
          { envelopeId: 'gifts', amount: 500 },
        ],
      },
    ]);
  });

  it('pays card debt with no account behind it from wherever has extra', () => {
    const plan = planTransfers({
      accounts: [
        { id: 'chk', actual: 100000, isCard: false },
        { id: 'vx', actual: -2000, isCard: true },
      ],
      envelopes: [],
      readyToAssign: 98000,
      homeAccountId: 'chk',
      cardSources: new Map([['vx', [{ kind: 'unfiled', amount: 2000 }]]]),
    });
    expect(plan.transfers).toEqual([{ from: 'chk', to: 'vx', amount: 2000, envelopes: [] }]);
  });

  it('pays the card from checking and tops checking up from savings after an envelope move', () => {
    // $15 of Free to spend on the card, then $100 moved from Emergency fund (savings) to Free to spend.
    const plan = planTransfers({
      accounts: [
        { id: 'chk', actual: 100000, isCard: false },
        { id: 'sav', actual: 50000, isCard: false },
        { id: 'vx', actual: -1500, isCard: true },
      ],
      envelopes: [
        { id: 'fts', balance: 108500, linkedAccountId: 'chk' },
        { id: 'emergency', balance: 40000, linkedAccountId: 'sav' },
      ],
      readyToAssign: 0,
      homeAccountId: 'chk',
      cardSources: new Map([
        ['vx', [{ kind: 'account', accountId: 'chk', amount: 1500, envelopes: [{ envelopeId: 'fts', amount: 1500 }] }]],
      ]),
    });
    expect(plan.transfers).toEqual([
      { from: 'sav', to: 'chk', amount: 10000, envelopes: [] },
      { from: 'chk', to: 'vx', amount: 1500, envelopes: [{ envelopeId: 'fts', amount: 1500 }] },
    ]);
  });

  it('pairs several surpluses and shortfalls', () => {
    const plan = planTransfers({
      accounts: [
        { id: 'a', actual: 30000, isCard: false },
        { id: 'b', actual: 0, isCard: false },
        { id: 'c', actual: 10000, isCard: false },
      ],
      envelopes: [
        { id: 'ea', balance: 5000, linkedAccountId: 'a' },
        { id: 'eb', balance: 25000, linkedAccountId: 'b' },
        { id: 'ec', balance: 10000, linkedAccountId: 'c' },
      ],
      readyToAssign: 0,
      homeAccountId: null,
    });
    expect(plan.transfers).toEqual([{ from: 'a', to: 'b', amount: 25000, envelopes: [] }]);
    expect(plan.unplaced).toBe(0);
  });

  it('reports what no transfer explains, and Ready to assign with no paycheck account', () => {
    const plan = planTransfers(base({ homeAccountId: null }));
    expect(plan.unplaced).toBe(10000);
    expect(plan.unmatched).toEqual([{ accountId: 'chk', amount: 10000 }]);
  });
});

describe('paycheckAccount', () => {
  it('picks the account with the most income', () => {
    const income = [
      { accountId: 'chk', amount: 200000 },
      { accountId: 'chk', amount: 200000 },
      { accountId: 'sav', amount: 300 },
    ];
    expect(paycheckAccount(income, new Set(['chk', 'sav']))).toBe('chk');
    expect(paycheckAccount(income, new Set(['sav']))).toBe('sav');
    expect(paycheckAccount([], new Set(['chk']))).toBeNull();
  });
});
