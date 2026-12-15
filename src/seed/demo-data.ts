/**
 * Fictional demo data. Nothing here refers to real people or accounts.
 *
 * The seed replays these steps through the real WalletService with fixed idempotency keys, so
 * running it again finds every key already used and changes nothing. Dates are fixed to show the
 * monthly statistics, including two deposits on either side of a month boundary.
 */

export interface DemoUser {
  name: string;
  accounts: Array<{ label: string; currency: string }>;
}

export const DEMO_USERS: DemoUser[] = [
  {
    name: 'Marta Lindgren',
    accounts: [
      { label: 'Main', currency: 'USD' },
      { label: 'Savings', currency: 'USD' },
      { label: 'Euro trip', currency: 'EUR' },
      { label: 'London', currency: 'GBP' },
    ],
  },
  {
    name: 'Tomas Okafor',
    accounts: [
      { label: 'Everyday', currency: 'USD' },
      { label: 'Euro', currency: 'EUR' },
    ],
  },
  { name: 'Priya Raman', accounts: [{ label: 'Daily', currency: 'USD' }] },
  {
    name: 'Lucas Ferreira',
    accounts: [
      { label: 'Main', currency: 'EUR' },
      { label: 'Pounds', currency: 'GBP' },
    ],
  },
];

export type Account = readonly [user: string, label: string];

export type DemoStep =
  | {
      kind: 'deposit' | 'withdraw' | 'hold' | 'declined';
      at: string;
      account: Account;
      amount: string;
      note: string;
    }
  | { kind: 'transfer'; at: string; from: Account; to: Account; amount: string; note: string }
  | { kind: 'refund'; at: string; payment: string; note: string };

const MARTA_MAIN: Account = ['Marta Lindgren', 'Main'];
const MARTA_SAVINGS: Account = ['Marta Lindgren', 'Savings'];
const MARTA_EURO: Account = ['Marta Lindgren', 'Euro trip'];
const MARTA_LONDON: Account = ['Marta Lindgren', 'London'];
const TOMAS_USD: Account = ['Tomas Okafor', 'Everyday'];
const TOMAS_EUR: Account = ['Tomas Okafor', 'Euro'];
const PRIYA: Account = ['Priya Raman', 'Daily'];
const LUCAS_EUR: Account = ['Lucas Ferreira', 'Main'];
const LUCAS_GBP: Account = ['Lucas Ferreira', 'Pounds'];

/** In date order, so running balances are sensible at every step. `payment` in a refund names the withdrawal it reverses. */
export const DEMO_STEPS: Array<DemoStep & { key: string }> = [
  {
    key: 'demo-001',
    kind: 'deposit',
    at: '2026-09-15T08:00:00.000Z',
    account: MARTA_MAIN,
    amount: '1200.00',
    note: 'opening funds',
  },
  {
    key: 'demo-002',
    kind: 'deposit',
    at: '2026-09-20T10:00:00.000Z',
    account: TOMAS_USD,
    amount: '900.00',
    note: 'opening funds',
  },
  {
    key: 'demo-003',
    kind: 'deposit',
    at: '2026-10-01T09:00:00.000Z',
    account: MARTA_MAIN,
    amount: '2500.10',
    note: 'salary',
  },
  {
    key: 'demo-004',
    kind: 'transfer',
    at: '2026-10-02T12:00:00.000Z',
    from: MARTA_MAIN,
    to: MARTA_SAVINGS,
    amount: '500.00',
    note: 'own transfer: not income or expense',
  },
  {
    key: 'demo-005',
    kind: 'deposit',
    at: '2026-10-03T09:30:00.000Z',
    account: PRIYA,
    amount: '3000.00',
    note: 'salary',
  },
  {
    key: 'demo-006',
    kind: 'withdraw',
    at: '2026-10-05T18:00:00.000Z',
    account: MARTA_MAIN,
    amount: '45.67',
    note: 'card payment',
  },
  {
    key: 'demo-007',
    kind: 'withdraw',
    at: '2026-10-15T13:00:00.000Z',
    account: TOMAS_USD,
    amount: '120.00',
    note: 'rent share',
  },
  {
    key: 'demo-008',
    kind: 'withdraw',
    at: '2026-10-20T19:15:00.000Z',
    account: MARTA_MAIN,
    amount: '18.40',
    note: 'card payment (refunded below)',
  },
  {
    key: 'demo-009',
    kind: 'refund',
    at: '2026-10-22T11:00:00.000Z',
    payment: 'demo-008',
    note: 'refund of the 18.40 payment',
  },
  {
    key: 'demo-010',
    kind: 'deposit',
    at: '2026-10-31T23:59:59.999Z',
    account: MARTA_MAIN,
    amount: '100.00',
    note: 'last millisecond of October (UTC)',
  },
  {
    key: 'demo-011',
    kind: 'deposit',
    at: '2026-11-01T00:00:00.000Z',
    account: MARTA_MAIN,
    amount: '200.00',
    note: 'first millisecond of November (UTC)',
  },
  {
    key: 'demo-012',
    kind: 'deposit',
    at: '2026-11-01T09:00:00.000Z',
    account: MARTA_MAIN,
    amount: '2500.10',
    note: 'salary',
  },
  {
    key: 'demo-013',
    kind: 'withdraw',
    at: '2026-11-03T16:00:00.000Z',
    account: PRIYA,
    amount: '1250.00',
    note: 'tuition',
  },
  {
    key: 'demo-014',
    kind: 'transfer',
    at: '2026-11-08T20:00:00.000Z',
    from: MARTA_MAIN,
    to: TOMAS_USD,
    amount: '60.00',
    note: 'dinner split with another user',
  },
  {
    key: 'demo-015',
    kind: 'deposit',
    at: '2026-11-11T09:00:00.000Z',
    account: LUCAS_EUR,
    amount: '640.00',
    note: 'freelance payment',
  },
  {
    key: 'demo-016',
    kind: 'withdraw',
    at: '2026-11-15T14:30:00.000Z',
    account: MARTA_MAIN,
    amount: '230.45',
    note: 'groceries and bills',
  },
  {
    key: 'demo-017',
    kind: 'deposit',
    at: '2026-11-20T09:00:00.000Z',
    account: MARTA_EURO,
    amount: '800.00',
    note: 'travel budget',
  },
  {
    key: 'demo-018',
    kind: 'deposit',
    at: '2026-11-25T09:00:00.000Z',
    account: MARTA_LONDON,
    amount: '400.00',
    note: 'travel budget',
  },
  {
    key: 'demo-019',
    kind: 'deposit',
    at: '2026-11-28T09:00:00.000Z',
    account: LUCAS_GBP,
    amount: '90.00',
    note: 'gift',
  },
  {
    key: 'demo-020',
    kind: 'deposit',
    at: '2026-12-01T09:00:00.000Z',
    account: MARTA_MAIN,
    amount: '2500.10',
    note: 'salary',
  },
  {
    key: 'demo-021',
    kind: 'withdraw',
    at: '2026-12-02T10:45:00.000Z',
    account: MARTA_EURO,
    amount: '142.30',
    note: 'hotel deposit',
  },
  {
    key: 'demo-022',
    kind: 'deposit',
    at: '2026-12-03T09:00:00.000Z',
    account: TOMAS_EUR,
    amount: '300.00',
    note: 'opening funds',
  },
  {
    key: 'demo-023',
    kind: 'transfer',
    at: '2026-12-04T15:00:00.000Z',
    from: MARTA_EURO,
    to: TOMAS_EUR,
    amount: '50.00',
    note: 'shared tickets, EUR to EUR',
  },
  {
    key: 'demo-024',
    kind: 'declined',
    at: '2026-12-05T08:00:00.000Z',
    account: MARTA_MAIN,
    amount: '9999.00',
    note: 'declined attempt: no effect on balances',
  },
  {
    key: 'demo-025',
    kind: 'withdraw',
    at: '2026-12-06T17:20:00.000Z',
    account: MARTA_LONDON,
    amount: '35.20',
    note: 'museum tickets',
  },
  {
    key: 'demo-026',
    kind: 'transfer',
    at: '2026-12-10T19:00:00.000Z',
    from: TOMAS_USD,
    to: MARTA_MAIN,
    amount: '25.00',
    note: 'paying back',
  },
  {
    key: 'demo-027',
    kind: 'hold',
    at: '2026-12-12T12:00:00.000Z',
    account: MARTA_MAIN,
    amount: '120.00',
    note: 'card authorisation: lowers available, not balance',
  },
  {
    key: 'demo-028',
    kind: 'hold',
    at: '2026-12-13T12:00:00.000Z',
    account: PRIYA,
    amount: '300.00',
    note: 'card authorisation',
  },
];
