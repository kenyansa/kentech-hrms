import { expect, it } from 'vitest';
import { BUILT_IN_ROLE_DETAILS, BUILT_IN_ROLES } from './permissions.ts';
import { copyOf, roleInput } from './roles.ts';

const message = (grants: object[]) => roleInput.safeParse({ name: 'Mine', grants }).error?.issues[0]?.message;

it('lets every built-in role be copied as it is, except the Employee role', () => {
  for (const role of BUILT_IN_ROLES.filter((r) => r !== 'employee')) {
    expect(message(copyOf(BUILT_IN_ROLE_DETAILS[role].grants)), role).toBeUndefined();
  }
});

it('refuses permissions that would not work or that reach too far', () => {
  expect(message([])).toBe('Choose at least one permission');
  expect(message([{ permission: 'leave.read', scope: 'company' }])).toContain('also needs “See employee records”');
  expect(message([{ permission: 'employee.read', scope: 'team' }, { permission: 'leave.read', scope: 'company' }])).toContain('for the same people');
  expect(message([{ permission: 'employee.read', scope: 'company' }, { permission: 'leave.read', scope: 'team' }])).toBeUndefined();
  for (const [permission, scope] of [['leave.request', 'own'], ['audit.read', 'team'], ['leave.adjust', 'department'], ['employee.read', 'own']]) {
    expect(message([{ permission, scope }])).toBe('One of these cannot be given that way');
  }
});
