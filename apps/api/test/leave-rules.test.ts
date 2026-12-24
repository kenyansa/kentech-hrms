import { addDays, addMonths, type LeaveRules, monthsEnd, STARTING_LEAVE } from '@hrms/shared';
import { describe, expect, it } from 'vitest';
import {
  balanceOf,
  type Book,
  countDays,
  type Entry,
  lowestFrom,
  missingRows,
  mostFrom,
  paySplit,
  type Policy,
  policyOn,
  project,
  yearStart,
} from '../src/modules/leave/rules.ts';

// L1 to L11 are the worked examples in the plan. L9 needs a database: see leave.test.ts.

const annual = STARTING_LEAVE[0]!.rules;
const policy = (more: Partial<LeaveRules & Policy> = {}): Policy => ({
  ...annual,
  id: 'p1',
  seriesId: 's1',
  version: 1,
  startsOn: null,
  seriesStartsOn: null,
  ended: false,
  priority: 0,
  branchId: null,
  departmentId: null,
  employmentType: null,
  ...more,
});
const book = (startDate: string, rules: Partial<LeaveRules & Policy> = {}, posted: Partial<Entry>[] = []): Book => ({
  person: { startDate, openFrom: startDate, statuses: [{ date: startDate, status: 'active' }], suspendedEarns: true },
  policies: [policy(rules)],
  group: { branchId: null, departmentIds: [], employmentType: 'permanent' },
  month: 1,
  posted: posted.map((e, i) => ({
    kind: 'grant',
    days: 0,
    date: startDate,
    expiresOn: null,
    item: `item:${i}`,
    sequence: 0,
    policyId: null,
    ...e,
  })),
});
const on = (b: Book, date: string) => balanceOf(project(b, date)) / 100;
const settle = (b: Book, today: string): Book => ({
  ...b,
  person: { ...b.person, openFrom: today },
  posted: [...b.posted, ...missingRows(b, today)],
});
const sum = (b: Book, kind: string) => b.posted.filter((e) => e.kind === kind).reduce((n, e) => n + e.days, 0) / 100;

describe('earning days', () => {
  it('L1 and L2: credits a month when it is complete', () => {
    const b = book('2026-03-01');
    expect(on(b, '2026-06-30')).toBe(5.25);
    expect(on(b, '2026-07-01')).toBe(7);
  });

  it('L3: gives someone who joins mid-year a share, or all of it', () => {
    expect(on(book('2026-07-01', { earned: 'yearly', carryOver: 'none' }), '2026-07-01')).toBe(10.5);
    expect(on(book('2026-07-20', { earned: 'yearly' }), '2026-07-20')).toBe(10.5);
    expect(on(book('2026-07-01', { earned: 'yearly', joiners: 'full' }), '2026-12-31')).toBe(21);
    expect(on(book('2025-07-01', { earned: 'yearly', carryOver: 'none' }), '2026-01-01')).toBe(21);
  });

  it('L10: credits once, however often the job runs', () => {
    const once = settle(book('2026-03-01'), '2026-04-01');
    expect(once.posted).toHaveLength(1);
    expect(missingRows(once, '2026-04-01')).toEqual([]);
    expect(missingRows({ ...once, person: { ...once.person, openFrom: '2026-03-01' } }, '2026-04-01')).toEqual([]);
  });

  it('gives the same whether the job runs every day or catches up after months', () => {
    const rules = { carryOver: 'limited', carryMax: 5, carryMonths: 3 } as const;
    let daily = book('2025-08-31', rules);
    for (let day = '2025-08-31'; day <= '2026-06-30'; day = addDays(day, 1)) daily = settle(daily, day);
    const late = settle(book('2025-08-31', rules), '2026-06-30');
    expect(on(daily, '2026-06-30')).toBe(on(late, '2026-06-30'));
    expect(daily.posted.length).toBe(late.posted.length);
  });

  it('credits the last day of short months to someone who started on the 31st', () => {
    const b = settle(book('2026-01-31'), '2026-04-30');
    expect(b.posted.map((e) => e.date)).toEqual(['2026-02-28', '2026-03-31', '2026-04-30']);
  });

  it('adds up to exactly a year, even when a twelfth is not a round number', () => {
    expect(on(book('2026-01-01', { days: 20 }), '2027-01-01')).toBe(20);
  });

  it('stops after someone leaves, takes back what was credited since, and keeps their last month', () => {
    const credited = settle(book('2026-03-01'), '2026-08-15');
    const left = {
      ...credited,
      person: {
        ...credited.person,
        statuses: [...credited.person.statuses, { date: '2026-05-31', status: 'exited' as const }],
      },
    };
    expect(on(credited, '2026-08-15')).toBe(8.75);
    // March, April and May are complete.
    expect(on(left, '2026-08-15')).toBe(5.25);
    expect(sum(settle(left, '2026-08-15'), 'accrual')).toBe(5.25);
  });

  it('follows the company’s choice for suspended people', () => {
    const b = book('2026-01-01');
    const statuses = [...b.person.statuses, { date: '2026-02-10', status: 'suspended' as const }];
    expect(on({ ...b, person: { ...b.person, statuses } }, '2026-04-01')).toBe(5.25);
    expect(on({ ...b, person: { ...b.person, statuses, suspendedEarns: false } }, '2026-04-01')).toBe(1.75);
  });

  it('counts an opening balance instead of what was earned before it', () => {
    const b = book('2026-01-01', {}, [{ kind: 'opening', item: 'opening', date: '2026-06-15', days: 400 }]);
    expect(on(b, '2026-06-30')).toBe(4);
    expect(on(b, '2026-07-01')).toBe(5.75);
  });

  it('starts afresh from an opening balance, even when credits and leave are already recorded', () => {
    const b = settle(book('2026-01-01', {}, [{ kind: 'taken', item: 'taken:r:2026', date: '2026-03-02', days: -100 }]), '2026-06-20');
    b.posted.push({ ...b.posted[0]!, kind: 'opening', item: 'opening', date: '2026-06-15', days: 1000 });
    const after = settle(b, '2026-06-20');
    expect(on(after, '2026-06-20')).toBe(10);
    expect(after.posted.reduce((n, e) => n + e.days, 0)).toBe(1000);
  });
});

describe('the end of a year', () => {
  const eight = (rules: Partial<LeaveRules>) =>
    book('2026-01-01', { earned: 'manual', ...rules }, [{ date: '2026-02-01', days: 800 }]);

  it('L6: carries up to the most allowed, and the rest expires', () => {
    const b = settle(eight({ carryOver: 'limited', carryMax: 5 }), '2027-01-01');
    expect(on(b, '2026-12-31')).toBe(8);
    expect(on(b, '2027-01-01')).toBe(5);
    expect([sum(b, 'carry_in'), sum(b, 'expired')]).toEqual([5, -3]);
    // The rows alone give the same balance.
    expect(b.posted.reduce((n, e) => n + e.days, 0)).toBe(500);
  });

  it('L7: expires what is left of the carried days', () => {
    const b = eight({ carryOver: 'limited', carryMax: 5, carryMonths: 3 });
    b.posted.push({ ...b.posted[0]!, kind: 'taken', item: 'taken:r:2027', date: '2027-02-10', days: -200 });
    const after = settle(b, '2027-04-01');
    expect(on(b, '2027-03-31')).toBe(3);
    expect(on(b, '2027-04-01')).toBe(0);
    expect(after.posted.find((e) => e.item === 'expire:2027-04-01')?.days).toBe(-300);
  });

  it('uses carried days before new ones', () => {
    const b = eight({ earned: 'yearly', days: 10, carryOver: 'limited', carryMax: 5, carryMonths: 3 });
    b.posted.push({ ...b.posted[0]!, kind: 'taken', item: 'taken:r:2027', date: '2027-01-10', days: -400 });
    // 1 carried day expires and all 10 new ones stay.
    expect(on(b, '2027-04-01')).toBe(10);
  });

  it('corrects itself when leave from last year is recorded or cancelled late', () => {
    const closed = settle(eight({ carryOver: 'limited', carryMax: 5 }), '2027-01-01');
    const taken = { ...closed.posted[0]!, kind: 'taken' as const, item: 'taken:r:2026', date: '2026-12-28', days: -200 };
    const late = settle({ ...closed, posted: [...closed.posted, taken] }, '2027-01-05');
    // 6 were left and not 8, so 5 still carry over and only 1 expires.
    expect(on(late, '2027-01-05')).toBe(5);
    expect(sum(late, 'expired')).toBe(-1);
    const cancelled = settle({ ...late, posted: [...late.posted, { ...taken, kind: 'returned', days: 200, sequence: 1 }] }, '2027-01-06');
    expect(on(cancelled, '2027-01-06')).toBe(5);
    expect(sum(cancelled, 'expired')).toBe(-3);
  });

  it('keeps annual leave for 18 months by default, as the law asks', () => {
    const b = book('2025-01-01', {}, [{ item: 'stop', date: '2025-01-01', days: 0 }]);
    const { lots } = project(b, '2026-01-01');
    expect(lots.find((lot) => lot.expiresOn)?.expiresOn).toBe('2027-06-30');
  });

  it('works for years that start in another month', () => {
    expect(yearStart('2026-06-30', 7)).toBe('2025-07-01');
    expect(yearStart('2026-07-01', 7)).toBe('2026-07-01');
    expect(on({ ...book('2025-07-01', { earned: 'yearly', carryOver: 'none' }), month: 7 }, '2026-07-01')).toBe(21);
  });
});

describe('what is available', () => {
  it('L11: takes off days taken and days waiting', () => {
    const b = book('2025-12-01', { earned: 'yearly', days: 24, carryOver: 'unlimited' }, [
      { date: '2025-12-01', days: 200, item: 'year:2025-01-01', kind: 'accrual' },
      { date: '2026-03-02', days: -800, kind: 'taken' },
    ]);
    const pending = [{ date: '2026-08-03', days: 300 }];
    expect(balanceOf(project(b, '2026-08-03', pending)) / 100).toBe(15);
  });

  it('counts days earned by then, but refuses to leave a later booking short', () => {
    const b = book('2026-01-01', {}, [{ kind: 'taken', date: '2026-07-01', days: -1000, item: 'taken:r:2026' }]);
    // 10.5 days are earned by 1 July, so 0.5 can still go before it.
    const fits = project(b, '2026-07-01', [{ date: '2026-03-02', days: 50 }]);
    const short = project(b, '2026-07-01', [{ date: '2026-03-02', days: 100 }]);
    expect(lowestFrom(fits, '2026-03-02')).toBe(0);
    expect(lowestFrom(short, '2026-03-02')).toBeLessThan(0);
    expect(mostFrom(b, '2026-03-02', []) / 100).toBe(0.5);
    // Nothing is booked after it, so all that is earned can go.
    expect(mostFrom(b, '2026-08-01', []) / 100).toBe(2.25);
  });

  it('does not count days that would expire before a later booking', () => {
    const rules = { earned: 'yearly', days: 5, carryOver: 'none', joiners: 'full' } as const;
    const b = book('2026-01-01', rules, [{ kind: 'taken', date: '2027-01-04', days: -500, item: 'taken:r:2027' }]);
    expect(mostFrom(b, '2026-12-24', []) / 100).toBe(5);
  });
});

describe('a grant', () => {
  const grant = { item: 'grant:b', date: '2026-05-01', days: 200, expiresOn: '2026-08-31' };

  it('expires on its own date, and is not carried over', () => {
    const b = book('2026-01-01', { earned: 'manual' }, [grant]);
    expect(on(b, '2026-08-31')).toBe(2);
    expect(on(b, '2026-09-01')).toBe(0);
  });

  it('leaves no trace in the balance after it is reversed, even if part had expired', () => {
    const b = settle(book('2026-01-01', {}, [grant, { kind: 'taken', date: '2026-06-01', days: -100 }]), '2026-10-01');
    const never = settle(book('2026-01-01', {}, [{ kind: 'taken', date: '2026-06-01', days: -100 }]), '2026-10-01');
    const reversed = settle({ ...b, posted: [...b.posted, { ...b.posted[0]!, days: -200, sequence: 1 }] }, '2026-10-01');
    expect(on(reversed, '2026-10-01')).toBe(on(never, '2026-10-01'));
    expect(reversed.posted.reduce((n, e) => n + e.days, 0) / 100).toBe(on(never, '2026-10-01'));
  });
});

describe('counting days', () => {
  const calendar = { workDays: [1, 2, 3, 4, 5], holidays: new Set(['2026-12-25', '2027-01-01']) };
  const count = (startsOn: string, endsOn: string, unit: LeaveRules['unit'] = 'working_days', half: 'morning' | null = null) =>
    countDays({ startsOn, endsOn, half }, unit, calendar, 1).map((p) => p.days / 100);

  it('L4: skips weekends and holidays, and charges each year separately', () => {
    expect(countDays({ startsOn: '2026-12-24', endsOn: '2027-01-04', half: null }, 'working_days', calendar, 1)).toEqual([
      { yearStart: '2026-01-01', date: '2026-12-24', days: 500 },
      { yearStart: '2027-01-01', date: '2027-01-04', days: 100 },
    ]);
  });

  it('counts every calendar day, and half days', () => {
    expect(count('2026-12-24', '2026-12-31', 'calendar_days')).toEqual([8]);
    expect(count('2026-12-24', '2026-12-24', 'working_days', 'morning')).toEqual([0.5]);
    expect(count('2026-12-25', '2026-12-27')).toEqual([]);
  });

  it('L5: ends months of leave on the day before', () => {
    expect(monthsEnd('2026-02-01', 3)).toBe('2026-04-30');
    expect(monthsEnd('2026-11-30', 3)).toBe('2027-02-27');
    expect(addMonths('2024-01-31', 1)).toBe('2024-02-29');
  });

  it('L8: pays 7 sick days in full and the rest at half', () => {
    const { payBands } = STARTING_LEAVE[1]!.rules;
    const full = { percent: 100, days: 700 };
    expect(paySplit(payBands, 0, 900)).toEqual([full, { percent: 50, days: 200 }]);
    expect(paySplit(payBands, 500, 400)).toEqual([
      { percent: 100, days: 200 },
      { percent: 50, days: 200 },
    ]);
  });
});

describe('which policy applies', () => {
  const who = { branchId: 'b1', departmentIds: ['child', 'parent'], employmentType: 'permanent' as const };

  it('is the highest priority one that covers the person', () => {
    const policies = [
      policy(),
      policy({ id: 'p2', seriesId: 's2', priority: 5, departmentId: 'parent' }),
      policy({ id: 'p3', seriesId: 's3', priority: 9, employmentType: 'intern' }),
    ];
    expect(policyOn(policies, who, '2026-01-01')?.id).toBe('p2');
    expect(policyOn(policies, { ...who, departmentIds: [] }, '2026-01-01')?.id).toBe('p1');
  });

  it('changes on the date the new version starts, and leaves earlier credits alone', () => {
    const b = book('2026-01-01');
    b.policies.push(policy({ id: 'p1b', version: 2, startsOn: '2026-04-01', days: 24 }));
    expect(on(b, '2026-03-31')).toBe(3.5);
    expect(on(b, '2026-04-01')).toBe(5.5);
  });

  it('gives this year’s days when a policy begins during the year', () => {
    const started = { startsOn: '2026-06-10', seriesStartsOn: '2026-06-10' };
    const b = book('2024-01-01', { earned: 'yearly', days: 5, joiners: 'full', ...started });
    expect(on(b, '2026-06-09')).toBe(0);
    expect(on(b, '2026-06-10')).toBe(5);
  });
});
