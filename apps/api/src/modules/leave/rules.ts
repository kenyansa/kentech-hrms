import {
  addDays,
  addMonths,
  type EmployeeStatus,
  type EmploymentType,
  type HalfDay,
  hasBalance,
  type LeaveRules,
  type LedgerKind,
  type PayBand,
} from '@hrms/shared';

// Everything about leave that is arithmetic, with no database. All days here are whole hundredths,
// so 1.75 days is 175 and nothing is lost to rounding.

export const toHundredths = (days: number) => Math.round(days * 100);
export const fromHundredths = (days: number) => days / 100;

// ---- Counting days ----

export interface WorkCalendar {
  /** ISO days: 1 is Monday. */
  workDays: number[];
  /** For the person's branch. */
  holidays: Set<string>;
}

const isoDay = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay() || 7;

function* eachDay(from: string, to: string) {
  for (let day = from; day <= to; day = addDays(day, 1)) yield day;
}

/** The first day of the leave year that a date falls in. */
export function yearStart(date: string, month: number) {
  const start = `${date.slice(0, 4)}-${String(month).padStart(2, '0')}-01`;
  return start <= date ? start : addMonths(start, -12);
}

export interface Portion {
  yearStart: string;
  /** The first day charged in that year. */
  date: string;
  days: number;
}

/** The days a leave uses, for each leave year it touches. */
export function countDays(
  { startsOn, endsOn, half }: { startsOn: string; endsOn: string; half: HalfDay | null },
  unit: LeaveRules['unit'],
  { workDays, holidays }: WorkCalendar,
  month: number,
): Portion[] {
  const portions = new Map<string, Portion>();
  for (const day of eachDay(startsOn, endsOn)) {
    if (unit === 'working_days' && (!workDays.includes(isoDay(day)) || holidays.has(day))) continue;
    const year = yearStart(day, month);
    const portion = portions.get(year) ?? { yearStart: year, date: day, days: 0 };
    portion.days += half ? 50 : 100;
    portions.set(year, portion);
  }
  return [...portions.values()];
}

/** Splits days between rates of pay, after those already taken in the same year. */
export function paySplit(bands: PayBand[], usedBefore: number, days: number) {
  const split: { percent: number; days: number }[] = [];
  let bandStart = 0;
  for (const band of bands) {
    const bandEnd = band.days === null ? Infinity : bandStart + toHundredths(band.days);
    const inBand = Math.min(bandEnd, usedBefore + days) - Math.max(bandStart, usedBefore);
    if (inBand > 0) split.push({ percent: band.percent, days: inBand });
    bandStart = bandEnd;
  }
  return split;
}

// ---- Policies ----

export interface Policy extends LeaveRules {
  id: string;
  /** Versions of one policy share this. */
  seriesId: string;
  version: number;
  startsOn: string | null;
  /** When its first version began. */
  seriesStartsOn: string | null;
  ended: boolean;
  priority: number;
  branchId: string | null;
  departmentId: string | null;
  employmentType: EmploymentType | null;
}

export interface Group {
  branchId: string | null;
  /** Their department and every one above it. */
  departmentIds: string[];
  employmentType: EmploymentType;
}

/** The policy that covers someone on a date: the newest version of each, then the highest priority. */
export function policyOn(policies: Policy[], who: Group, date: string): Policy | null {
  const newest = new Map<string, Policy>();
  for (const policy of policies) {
    if (policy.startsOn !== null && policy.startsOn > date) continue;
    const other = newest.get(policy.seriesId);
    if (!other || policy.version > other.version) newest.set(policy.seriesId, policy);
  }
  return (
    [...newest.values()]
      .filter(
        (p) =>
          !p.ended &&
          (p.branchId === null || p.branchId === who.branchId) &&
          (p.departmentId === null || who.departmentIds.includes(p.departmentId)) &&
          (p.employmentType === null || p.employmentType === who.employmentType),
      )
      // The same order every time, even when two have the same priority.
      .sort((a, b) => b.priority - a.priority || a.seriesId.localeCompare(b.seriesId))[0] ?? null
  );
}

// ---- The ledger ----

/** One row of the ledger, for one person and one kind of leave. */
export interface Entry {
  kind: LedgerKind;
  days: number;
  date: string;
  expiresOn: string | null;
  /**
   * What the row is about, such as "month:2026-04-01" or "taken:<request>:<year>". Rows with the
   * same item add up, so a later row corrects or cancels an earlier one.
   */
  item: string;
  sequence: number;
  policyId: string | null;
}

export interface Person {
  startDate: string;
  /** Automatic credits dated before this are final. */
  openFrom: string;
  statuses: { date: string; status: EmployeeStatus }[];
  suspendedEarns: boolean;
}

export interface Book {
  person: Person;
  policies: Policy[];
  group: Group;
  /** The month that leave years start in. */
  month: number;
  posted: Entry[];
}

interface Lot {
  left: number;
  date: string;
  expiresOn: string | null;
}

export interface Projection {
  /** Every item with a date up to the last day asked for, whether posted or still to come. */
  items: Omit<Entry, 'sequence'>[];
  /** What is left, by when it expires. */
  lots: Lot[];
  /** The balance after each date on which something happens. */
  points: { date: string; balance: number }[];
}

const statusOn = ({ statuses }: Person, date: string) => statuses.findLast((s) => s.date <= date);

const earns = (person: Person, date: string) => {
  const status = statusOn(person, date)?.status;
  return (
    status === 'probation' ||
    status === 'active' ||
    status === 'notice' ||
    (status === 'suspended' && person.suspendedEarns)
  );
};

/** A month is earned if they still worked here on its last day, which may be the day they left. */
const earnedMonth = (person: Person, creditedOn: string) => {
  const lastDay = addDays(creditedOn, -1);
  return earns(person, lastDay) || (statusOn(person, lastDay)?.status === 'exited' && statusOn(person, lastDay)?.date === lastDay);
};

const hasLeft = (person: Person, creditedOn: string) => {
  const status = statusOn(person, creditedOn);
  return status?.status === 'exited' && status.date < addDays(creditedOn, -1);
};

/** Rounds the running total and not each month, so twelve months always give exactly a year. */
const monthlyCredit = (perYear: number, month: number) =>
  Math.round((month * perYear) / 12) - Math.round(((month - 1) * perYear) / 12);

/** Calendar months from one date to another, whatever the days. */
const monthsBetween = (from: string, to: string) =>
  (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7));

/** Credits that no row exists for yet. */
function newCredits(book: Book, until: string, have: Set<string>) {
  const { person, policies, group, month } = book;
  const credits: Omit<Entry, 'sequence'>[] = [];
  const add = (item: string, date: string, days: number, policyId: string) => {
    if (days > 0) credits.push({ kind: 'accrual', item, date, days, expiresOn: null, policyId });
  };
  if (policies.some((p) => p.earned === 'monthly')) {
    // Earlier months are final, and there may be years of them.
    for (let n = Math.max(1, monthsBetween(person.startDate, person.openFrom)); ; n++) {
      const date = addMonths(person.startDate, n);
      if (date > until) break;
      if (date < person.openFrom || have.has(`month:${date}`) || !earnedMonth(person, date)) continue;
      const policy = policyOn(policies, group, date);
      if (policy?.earned === 'monthly') add(`month:${date}`, date, monthlyCredit(toHundredths(policy.days), n), policy.id);
    }
  }
  let year = yearStart(person.openFrom > person.startDate ? person.openFrom : person.startDate, month);
  for (; year <= until; year = addMonths(year, 12)) {
    if (have.has(`year:${year}`)) continue;
    const nextYear = addMonths(year, 12);
    // Later than the start of the year for someone who joins, or a policy that begins, during it.
    const begins = [year, person.startDate, policyOn(policies, group, addDays(nextYear, -1))?.seriesStartsOn ?? year];
    const date = begins.sort().at(-1)!;
    if (date >= nextYear || date > until || date < person.openFrom || !earns(person, date)) continue;
    const policy = policyOn(policies, group, date);
    if (policy?.earned !== 'yearly') continue;
    const perYear = toHundredths(policy.days);
    // The month they join in counts as a whole one.
    let months = 12;
    while (months > 1 && addMonths(year, 12 - months + 1) <= date) months--;
    add(`year:${year}`, date, policy.joiners === 'full' ? perYear : Math.round((perYear * months) / 12), policy.id);
  }
  return credits;
}

/** The rows for the same thing added together, with the first one's date and policy. */
function byItem(posted: Entry[]) {
  const items = new Map<string, Entry & { first: number }>();
  for (const entry of [...posted].sort((a, b) => a.sequence - b.sequence)) {
    const item = items.get(entry.item);
    if (item) {
      item.days += entry.days;
      item.sequence = entry.sequence;
    } else {
      items.set(entry.item, { ...entry, first: entry.days });
    }
  }
  return items;
}

const isClosing = (item: string) => item.startsWith('close:') || item.startsWith('expire:');
const isCredit = (item: string) => item.startsWith('month:') || item.startsWith('year:');

/**
 * Works out one kind of leave for one person, from the start to any date, past or future. Credits,
 * grants and leave taken come from the ledger, with coming credits added. Expiry and the end of
 * each year are worked out again every time, so a late change to last year still gives the right
 * answer. `extra` is leave not in the ledger, such as pending requests.
 */
export function project(book: Book, until: string, extra: { date: string; days: number }[] = []): Projection {
  const { person, policies, group, month } = book;
  const posted = byItem(book.posted);
  const opening = posted.get('opening');
  const events: Projection['items'] = [];
  for (const entry of posted.values()) {
    if (isClosing(entry.item)) continue;
    let { days } = entry;
    // Someone recorded late as having left did not earn what came after.
    if (isCredit(entry.item)) days = hasLeft(person, entry.date) ? 0 : entry.first;
    events.push({ ...entry, days });
  }
  events.push(...newCredits(book, until, new Set(posted.keys())));
  // An opening balance replaces everything before it, and what was earned on its day.
  const replaced = (e: { item: string; date: string }) =>
    opening !== undefined && (e.date < opening.date || (isCredit(e.item) && e.date === opening.date));
  const counted = events
    .map((e) => (replaced(e) ? { ...e, days: 0 } : e))
    .filter((e) => e.date <= until);
  const moves = [
    ...counted.map((e) => ({ date: e.date, days: e.days, expiresOn: e.expiresOn })),
    ...extra.map((e) => ({ date: e.date, days: -e.days, expiresOn: null })),
  ]
    .filter((m) => m.days !== 0 && m.date <= until)
    // Days given on a date can be used on that date.
    .sort((a, b) => a.date.localeCompare(b.date) || b.days - a.days);

  const items: Projection['items'] = counted;
  const points: Projection['points'] = [];
  let lots: Lot[] = [];
  let debt = 0;
  const close = (kind: LedgerKind, item: string, date: string, days: number, expiresOn: string | null, policyId: string | null) => {
    if (days !== 0) items.push({ kind, item, date, days, expiresOn, policyId });
  };

  let next = 0;
  let year = moves[0] ? addMonths(yearStart(moves[0].date, month), 12) : '9999-12-31';
  for (;;) {
    const expiries = lots.flatMap((lot) => (lot.expiresOn ? [addDays(lot.expiresOn, 1)] : []));
    const date = [moves[next]?.date ?? '9999-12-31', year, ...expiries].sort()[0]!;
    if (date > until) break;

    const gone = lots.filter((lot) => lot.expiresOn !== null && lot.expiresOn < date);
    close('expired', `expire:${date}`, date, -gone.reduce((sum, lot) => sum + lot.left, 0), null, null);
    lots = lots.filter((lot) => !gone.includes(lot));

    if (date === year) {
      const pinned = [...posted.values()].find((e) => e.item.startsWith(`close:${year}:`))?.policyId;
      const policy = policies.find((p) => p.id === pinned) ?? policyOn(policies, group, addDays(year, -1));
      // Days that have their own last day keep it.
      const unused = lots.filter((lot) => lot.expiresOn === null).reduce((sum, lot) => sum + lot.left, 0);
      if (policy && hasBalance(policy.earned) && unused > 0) {
        const most = { none: 0, limited: toHundredths(policy.carryMax ?? 0), unlimited: Infinity }[policy.carryOver];
        const carried = Math.min(unused, most);
        const expiresOn = policy.carryMonths === null ? null : addDays(addMonths(year, policy.carryMonths), -1);
        close('expired', `close:${year}:expired`, date, carried - unused, null, policy.id);
        close('carry_out', `close:${year}:out`, date, -carried, null, policy.id);
        close('carry_in', `close:${year}:in`, date, carried, expiresOn, policy.id);
        lots = lots.filter((lot) => lot.expiresOn !== null);
        if (carried > 0) lots.push({ left: carried, date, expiresOn });
      }
      year = addMonths(year, 12);
    }

    for (; moves[next]?.date === date; next++) {
      const move = moves[next]!;
      if (move.days > 0) {
        const repaid = Math.min(debt, move.days);
        debt -= repaid;
        if (move.days > repaid) lots.push({ left: move.days - repaid, date, expiresOn: move.expiresOn });
        continue;
      }
      let need = -move.days;
      // The days that expire first are used first, so carried days go before new ones.
      lots.sort((a, b) => (a.expiresOn ?? '9999').localeCompare(b.expiresOn ?? '9999') || a.date.localeCompare(b.date));
      for (const lot of lots) {
        const used = Math.min(lot.left, need);
        lot.left -= used;
        need -= used;
      }
      debt += need;
      lots = lots.filter((lot) => lot.left > 0);
    }
    points.push({ date, balance: lots.reduce((sum, lot) => sum + lot.left, 0) - debt });
  }
  return { items, lots, points };
}

export const balanceOf = ({ points }: Projection) => points.at(-1)?.balance ?? 0;

/** The lowest balance on or after a date, including the day itself. */
export function lowestFrom({ points }: Projection, date: string) {
  const start = points.findLast((p) => p.date <= date)?.balance ?? 0;
  return Math.min(start, ...points.filter((p) => p.date > date).map((p) => p.balance));
}

/**
 * The most that can still be taken on a date without leaving anything booked later short. Not the
 * same as the balance: days booked for December may be earned by then.
 */
export function mostFrom(book: Book, date: string, waiting: { date: string; days: number }[]) {
  const until = lastDate(book, [...waiting, { date, days: 0 }]);
  const left = (days: number) => lowestFrom(project(book, until, [...waiting, { date, days }]), date);
  const most = balanceOf(project(book, date, waiting));
  if (most <= 0 || left(0) < 0) return Math.min(most, left(0));
  if (left(most) >= 0) return most;
  let fits = 0;
  let short = most;
  while (short - fits > 1) {
    const middle = Math.floor((fits + short) / 2);
    if (left(middle) >= 0) fits = middle;
    else short = middle;
  }
  return fits;
}

/** The last day on which anything booked or waiting is charged. */
export const lastDate = ({ posted }: Book, waiting: { date: string }[]) =>
  [...posted, ...waiting].map((e) => e.date).sort().at(-1) ?? '';

/** The rows that bring the ledger up to date. Empty when it already is. */
export function missingRows(book: Book, today: string): Entry[] {
  const posted = byItem(book.posted);
  const wanted = new Map(project(book, today).items.map((item) => [item.item, item]));
  const rows: Entry[] = [];
  for (const item of wanted.values()) {
    const have = posted.get(item.item);
    if (item.days !== (have?.days ?? 0)) {
      rows.push({ ...item, days: item.days - (have?.days ?? 0), sequence: have ? have.sequence + 1 : 0 });
    }
  }
  // An expiry that should no longer have happened, such as when leave was recorded late.
  for (const have of posted.values()) {
    if (isClosing(have.item) && have.days !== 0 && !wanted.has(have.item)) {
      rows.push({ ...have, days: -have.days, sequence: have.sequence + 1 });
    }
  }
  return rows;
}
