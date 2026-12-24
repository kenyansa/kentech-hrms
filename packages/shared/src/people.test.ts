import { describe, expect, it } from 'vitest';
import { workflowInput } from './approvals.ts';
import { ageOn, kenyanHolidays, todayIn } from './dates.ts';
import { beneficiariesInput, documentState, needsGuardian, newEmployeeInput, statusChangeInput } from './people.ts';

const [a, b] = ['7b0e7f0e-3c55-4b0e-9a51-0d1b3a4c5d6e', '0f9d2c1b-8a7e-4f6d-8c5b-4a3f2e1d0c9b'];
const shares = (...values: number[]) => ({
  shares: values.map((share, i) => ({ personId: [a, b][i], share, guardianName: '', guardianPhone: '' })),
});

describe('beneficiary shares', () => {
  it('must add up to exactly 100%', () => {
    expect(beneficiariesInput.safeParse(shares(6000, 4000)).success).toBe(true);
    expect(beneficiariesInput.safeParse(shares(3333, 6667)).success).toBe(true);
    for (const wrong of [shares(5900, 4000), shares(6001, 4000), shares(9999), shares()]) {
      expect(beneficiariesInput.safeParse(wrong).success).toBe(false);
    }
  });

  it('name each person once', () => {
    const twice = [shares(5000).shares[0], shares(5000).shares[0]];
    expect(beneficiariesInput.safeParse({ shares: twice }).success).toBe(false);
  });

  it('need a guardian until the 18th birthday', () => {
    expect(needsGuardian('2008-12-25', '2026-12-24')).toBe(true);
    expect(needsGuardian('2008-12-24', '2026-12-24')).toBe(false);
    expect(needsGuardian(null, '2026-12-24')).toBe(false);
  });
});

describe('dates', () => {
  it('follow the company’s time zone, not the server’s', () => {
    const lateEvening = new Date('2026-12-24T22:30:00Z');
    expect(todayIn('Africa/Nairobi', lateEvening)).toBe('2026-12-25');
    expect(todayIn('UTC', lateEvening)).toBe('2026-12-24');
  });

  it('count whole years', () => {
    expect(ageOn('2000-02-29', '2026-02-28')).toBe(25);
    expect(ageOn('2000-02-29', '2026-03-01')).toBe(26);
  });

  it('know Kenya’s holidays, and move those on a Sunday', () => {
    const on = (year: number) => Object.fromEntries(kenyanHolidays(year).map((h) => [h.name, h.date]));
    expect(on(2026)).toMatchObject({ 'Good Friday': '2026-04-03', 'Easter Monday': '2026-04-06' });
    // 1 January 2023 was a Sunday. So was 25 December 2022, and Boxing Day already had the Monday.
    expect(on(2023)['New Year’s Day (observed)']).toBe('2023-01-02');
    expect(on(2022)['Christmas Day (observed)']).toBe('2022-12-27');
  });
});

it('shows a verified document as expired after its last day', () => {
  const doc = { status: 'verified', expiresOn: '2026-12-24' } as const;
  expect(documentState(doc, '2026-12-24')).toBe('verified');
  expect(documentState(doc, '2026-12-25')).toBe('expired');
  expect(documentState({ ...doc, status: 'rejected' }, '2026-12-25')).toBe('rejected');
});

it('needs a last day and a reason when someone leaves', () => {
  const change = { effectiveDate: '2026-12-01', reason: 'New job', leavingNotes: '', newManagerId: '' };
  const parse = (more: object) => statusChangeInput.safeParse({ ...change, leavingReason: '', lastDay: '', ...more });
  expect(parse({ status: 'active' }).success).toBe(true);
  expect(parse({ status: 'exited' }).success).toBe(false);
  expect(parse({ status: 'exited', leavingReason: 'resignation' }).success).toBe(true);
  expect(parse({ status: 'notice', leavingReason: 'resignation' }).success).toBe(false);
  expect(parse({ status: 'notice', leavingReason: 'resignation', lastDay: '2026-11-30' }).success).toBe(false);
});

it('needs a work email to invite a new employee', () => {
  const person = {
    legalName: 'Asha',
    staffNumber: '1',
    workEmail: '',
    employmentType: 'permanent',
    startDate: '2026-12-01',
    probationEnd: '',
    branchId: '',
    departmentId: '',
    jobTitleId: '',
    managerId: '',
  };
  expect(newEmployeeInput.safeParse({ ...person, invite: false }).success).toBe(true);
  expect(newEmployeeInput.safeParse({ ...person, invite: true }).success).toBe(false);
});

it('refuses a workflow that small requests could pass unseen', () => {
  const step = { approver: 'line_manager', roleId: '', userId: '' };
  expect(workflowInput.safeParse({ steps: [{ ...step, minimum: 5 }] }).success).toBe(false);
  expect(workflowInput.safeParse({ steps: [{ ...step, minimum: null }, { ...step, minimum: 5 }] }).success).toBe(true);
});
