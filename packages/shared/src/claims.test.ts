import { describe, expect, it } from 'vitest';
import { flagLines, type Limits, type LineToCheck } from './claims.ts';
import { amountInput, formatMoney, optionalAmountInput, parseMoney } from './money.ts';

describe('money', () => {
  it.each([
    ['1200', 120_000],
    ['1,200.50', 120_050],
    ['0.07', 7],
    ['0.7', 70],
    ['1234567.89', 123_456_789],
    [' 5 ', 500],
  ])('reads %s exactly', (text, cents) => expect(parseMoney(text)).toBe(cents));

  it.each(['', '-5', '1,20', '1.234', '1e3', '0x10', 'KES 5', '1 000', '12,00,000'])('refuses %s', (text) =>
    expect(parseMoney(text)).toBeUndefined(),
  );

  it('writes what it reads', () => {
    for (const cents of [0, 5, 99, 100, 123_456_789, 100_000_000]) expect(parseMoney(formatMoney(cents))).toBe(cents);
    expect(formatMoney(-120_050, 'KES')).toBe('KES -1,200.50');
  });

  it('refuses nothing, zero and too much', () => {
    for (const bad of ['', '0', 0, -1, 1.5, '99999999999']) expect(amountInput.safeParse(bad).success).toBe(false);
    expect(optionalAmountInput.parse('')).toBeNull();
    expect(optionalAmountInput.parse('0')).toBe(0);
  });
});

describe('flags on a claim', () => {
  const rules = { lineLimit: null, dayLimit: null, monthLimit: null, receiptAbove: null };
  const limits = new Map<string, Limits>([
    ['fare', rules],
    ['meals', { ...rules, lineLimit: 200_000 }],
    ['day', { ...rules, dayLimit: 200_000 }],
    ['month', { ...rules, monthLimit: 500_000, receiptAbove: 0 }],
  ]);
  const when = { today: '2026-12-24', maxAgeDays: 60 };
  let next = 0;
  const line = (categoryId: string, amount: number, more: Partial<LineToCheck> = {}): LineToCheck => ({
    id: String(next++),
    categoryId,
    date: '2026-12-01',
    amount,
    hasReceipt: true,
    receiptUsed: false,
    ...more,
  });
  const check = (lines: LineToCheck[], earlier: Parameters<typeof flagLines>[2] = []) => [
    ...flagLines(lines, limits, earlier, when).values(),
  ];

  it('C1: fare of 1,200 is fine and meals of 2,500 are over a limit of 2,000', () => {
    expect(check([line('fare', 120_000), line('meals', 250_000)])).toEqual([[], ['over_limit']]);
    expect(check([line('meals', 200_000)])).toEqual([[]]);
  });

  it('adds up a day over lines and earlier claims', () => {
    expect(check([line('day', 120_000), line('day', 80_001), line('day', 90_000, { date: '2026-12-02' })])).toEqual([
      [],
      ['over_limit'],
      [],
    ]);
    expect(check([line('day', 100_000)], [{ categoryId: 'day', date: '2026-12-01', amount: 150_000 }])).toEqual([['over_limit']]);
    expect(check([line('day', 100_000)], [{ categoryId: 'fare', date: '2026-12-01', amount: 150_000 }])).toEqual([[]]);
  });

  it('adds up a calendar month', () => {
    const earlier = [{ categoryId: 'month', date: '2026-12-20', amount: 450_000 }];
    expect(check([line('month', 60_000)], earlier)).toEqual([['over_limit']]);
    expect(check([line('month', 60_000, { date: '2026-11-30' })], earlier)).toEqual([[]]);
  });

  it('points out missing receipts, repeats and old expenses', () => {
    expect(check([line('month', 100, { hasReceipt: false })])).toEqual([['no_receipt']]);
    expect(check([line('fare', 100, { receiptUsed: true })])).toEqual([['duplicate']]);
    expect(check([line('fare', 100), line('day', 100)])).toEqual([[], ['duplicate']]);
    expect(check([line('fare', 100, { date: '2026-10-25' }), line('fare', 100, { date: '2026-10-24' })])).toEqual([[], ['old']]);
  });
});
