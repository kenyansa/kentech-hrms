import { describe, expect, it } from 'vitest';
import { BUILT_IN_ROLE_DETAILS, combineGrants, covers, holds, holdsAll, mayGive, PERMISSIONS } from './permissions.ts';

const { employee, manager, hr_admin, finance, auditor, owner } = BUILT_IN_ROLE_DETAILS;

describe('built-in roles', () => {
  it('give the owner every permission', () => {
    const grants = combineGrants(owner.grants);
    expect(PERMISSIONS.filter((p) => !holds(grants, p))).toEqual([]);
  });

  it('keep claims away from HR, and sensitive details and documents away from managers and auditors', () => {
    expect(holds(combineGrants(hr_admin.grants), 'claim.read')).toBe(false);
    for (const role of [manager, auditor]) {
      expect(holds(combineGrants(role.grants), 'employee.read_sensitive')).toBe(false);
      expect(holds(combineGrants(role.grants), 'document.read')).toBe(false);
    }
  });

  it('let only the owner manage roles', () => {
    for (const role of [employee, manager, hr_admin, finance, auditor]) {
      expect(holds(combineGrants(role.grants), 'role.manage')).toBe(false);
    }
  });
});

describe('covers', () => {
  const grants = combineGrants([...employee.grants, ...manager.grants]);

  it('adds up overlapping roles', () => {
    expect(covers(grants, 'leave.read', { own: true })).toBe(true);
    expect(covers(grants, 'leave.read', { team: true })).toBe(true);
    expect(covers(grants, 'leave.read', { branch: true, department: true })).toBe(false);
  });

  it('does not count yourself as your team', () => {
    expect(covers(grants, 'leave.approve', { own: true })).toBe(false);
  });

  it('lets company scope cover anyone', () => {
    expect(covers(combineGrants(hr_admin.grants), 'leave.read', {})).toBe(true);
  });

  it('refuses a permission that is not held', () => {
    expect(covers(grants, 'claim.pay', { own: true, team: true })).toBe(false);
  });
});

describe('holdsAll', () => {
  const hr = combineGrants([...employee.grants, ...hr_admin.grants]);

  it('stops anyone giving away more than they hold', () => {
    expect(holdsAll(hr, employee.grants)).toBe(true);
    expect(holdsAll(hr, hr_admin.grants)).toBe(true);
    expect(holdsAll(hr, finance.grants)).toBe(false);
    expect(holdsAll(hr, owner.grants)).toBe(false);
  });

  it('lets HR give the Manager role, but no other role beyond their own', () => {
    const role = (builtIn: keyof typeof BUILT_IN_ROLE_DETAILS) => ({
      builtIn,
      grants: BUILT_IN_ROLE_DETAILS[builtIn].grants,
    });
    const allowed = (['employee', 'manager', 'hr_admin', 'finance', 'auditor', 'owner'] as const).filter((r) =>
      mayGive(hr, role(r)),
    );
    expect(allowed).toEqual(['employee', 'manager', 'hr_admin']);
    expect(mayGive(combineGrants(finance.grants), role('manager'))).toBe(false);
    // A company's copy of the Manager role is not the built-in one.
    expect(mayGive(hr, { builtIn: null, grants: manager.grants })).toBe(false);
  });

  it('does not treat a narrow scope as a wider one', () => {
    const team = combineGrants([{ permission: 'leave.read', scope: 'team' }]);
    expect(holdsAll(team, [{ permission: 'leave.read', scope: 'company' }])).toBe(false);
    expect(holdsAll(team, [{ permission: 'leave.read', scope: 'own' }])).toBe(false);
  });
});
