import { z } from 'zod';

// Money is whole cents everywhere. These are the only places that read or write it as text.

/** The most one amount can be: a hundred million shillings fits in the database with room to add. */
const MOST = 1_000_000_000;

/** "1,200.50" becomes 120050. Undefined if it is not an amount. Never goes through a fraction. */
export function parseMoney(text: string) {
  const match = /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!match) return undefined;
  return Number(match[1]!.replaceAll(',', '')) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
}

/** 120050 becomes "1,200.50". */
export function formatMoney(cents: number, currency?: string) {
  const whole = String(Math.trunc(Math.abs(cents) / 100)).replace(/\B(?=(\d{3})+$)/g, ',');
  const amount = `${cents < 0 ? '-' : ''}${whole}.${String(Math.abs(cents) % 100).padStart(2, '0')}`;
  return currency ? `${currency} ${amount}` : amount;
}

const cents = z.int().max(MOST, 'This is too much');

/** Cents, or what someone typed in a form. */
export const amountInput = z
  .union([z.number(), z.string().transform((text) => parseMoney(text) ?? NaN)])
  .pipe(cents.min(1, 'Enter an amount above zero'));

/** The same, where zero is allowed. */
export const amountOrZeroInput = z
  .union([z.number(), z.string().transform((text) => parseMoney(text) ?? NaN)])
  .pipe(cents.min(0));

/** An amount that may be left empty, meaning there is none. */
export const optionalAmountInput = z.union([z.literal('').transform(() => null), z.null(), amountOrZeroInput]);
