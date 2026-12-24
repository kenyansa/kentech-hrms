import type { ReportLibrary, RoleView } from '@hrms/shared';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { addEmployee, addStaff, addUser, admin, type Client, forgetAttempts, resetDb, roleId, setUpTwoFactor, signIn, signUpOwner } from './helpers.ts';

let owner: Client;
let hr: Client;
let member: Awaited<ReturnType<typeof addStaff>>;

beforeAll(async () => {
  await resetDb();
  owner = (await signUpOwner('Alpha', 'owner@alpha.example')).client;
  hr = (await addUser(owner, 'hr_admin', 'hr@alpha.example')).client;
  member = await addStaff(owner, 'employee', 'Mercy');
  await addEmployee(owner, { legalName: 'Under Mercy', managerId: member.employeeId });
  await addEmployee(owner, { legalName: 'Someone Else' });
});
beforeEach(() => forgetAttempts());
afterAll(() => admin.$disconnect());

const grant = (permission: string, scope = 'company') => ({ permission, scope });
const roles = async () => (await owner.get('/api/v1/roles').expect(200)).body as RoleView[];
const make = async (name: string, grants: object[]) =>
  (await owner.post('/api/v1/roles').send({ name, grants }).expect(200)).body.id as string;
/** Changing someone's roles signs them out, so Mercy signs in again. */
async function giveMercy(ids: string[]) {
  await owner.put(`/api/v1/users/${member.id}/roles`).send({ roleIds: ids }).expect(204);
  // As if new, so that the second factor can be set up again here.
  await admin.user.update({ where: { id: member.id }, data: { totpEnabledAt: null, totpSecret: null } });
  const { client, next } = await signIn(member.email);
  if (next === 'set_up_two_factor') await setUpTwoFactor(client);
  member.client = client;
}

it('gives people exactly what the role says, from the next click', async () => {
  const lead = await make('Team lead', [grant('employee.read', 'team')]);
  const employee = await roleId(owner, 'employee');
  await giveMercy([employee, lead]);
  const names = async () => {
    const { body } = await member.client.get('/api/v1/employees').expect(200);
    return (body as { items: { name: string }[] }).items.map((e) => e.name).sort();
  };
  expect(await names()).toEqual(['Mercy', 'Under Mercy']);
  await member.client.get('/api/v1/reports').expect(403);

  await owner.put(`/api/v1/roles/${lead}`).send({ name: 'Report reader', grants: [grant('employee.read'), grant('report.run')] }).expect(204);
  expect(await names()).toContain('Someone Else');
  const { body } = await member.client.get('/api/v1/reports').expect(200);
  // Without leave.read, no leave reports.
  expect((body as ReportLibrary).standard.map((r) => r.key)).not.toContain('leave_taken');
  expect((await roles()).find((r) => r.id === lead)).toMatchObject({ name: 'Report reader', builtIn: null, people: 1 });

  const log = await admin.auditLog.findFirstOrThrow({ where: { action: 'role.changed' } });
  expect(log).toMatchObject({ before: { name: 'Team lead', grants: ['employee.read (team)'] }, after: { name: 'Report reader' } });
});

it('keeps roles that are in use, and deletes the rest', async () => {
  const used = (await roles()).find((r) => r.name === 'Report reader')!.id;
  expect((await owner.delete(`/api/v1/roles/${used}`).expect(409)).body.error.code).toBe('role_in_use');
  await giveMercy([await roleId(owner, 'employee')]);
  await owner.delete(`/api/v1/roles/${used}`).expect(204);
  expect((await roles()).some((r) => r.id === used)).toBe(false);
});

it('refuses built-in roles, taken names and permissions a company may not give', async () => {
  const body = { name: 'New', grants: [grant('employee.read')] };
  const manager = await roleId(owner, 'manager');
  expect((await owner.put(`/api/v1/roles/${manager}`).send(body).expect(409)).body.error.code).toBe('built_in_role');
  expect((await owner.delete(`/api/v1/roles/${manager}`).expect(409)).body.error.code).toBe('built_in_role');
  await make('Taken', body.grants);
  expect((await owner.post('/api/v1/roles').send({ ...body, name: 'Taken' }).expect(409)).body.error.code).toBe('name_taken');
  await owner.post('/api/v1/roles').send({ ...body, grants: [grant('leave.adjust', 'team')] }).expect(400);
  await owner.post('/api/v1/roles').send({ ...body, grants: [grant('leave.read')] }).expect(400);
});

it('lets nobody make a role that is stronger than they are', async () => {
  await hr.post('/api/v1/roles').send({ name: 'Mine', grants: [grant('employee.read')] }).expect(403);
  // Someone who manages roles, but does not see the audit log.
  const access = await make('Access manager', [grant('user.invite'), grant('role.manage'), grant('employee.read', 'team')]);
  await giveMercy([await roleId(owner, 'employee'), access]);
  const auditor = await make('Log reader', [grant('audit.read')]);
  const refused = async (sent: { expect: (status: number) => Promise<{ body: { error: { code: string } } }> }) =>
    expect((await sent.expect(403)).body.error.code).toBe('cannot_give_role');
  await refused(member.client.post('/api/v1/roles').send({ name: 'Up', grants: [grant('audit.read')] }));
  await refused(member.client.post('/api/v1/roles').send({ name: 'Up', grants: [grant('employee.read')] }));
  await refused(member.client.put(`/api/v1/roles/${access}`).send({ name: 'Up', grants: [grant('employee.read'), grant('role.manage'), grant('user.invite')] }));
  await refused(member.client.put(`/api/v1/roles/${auditor}`).send({ name: 'Down', grants: [grant('user.invite')] }));
  await refused(member.client.delete(`/api/v1/roles/${auditor}`));
  await member.client.post('/api/v1/roles').send({ name: 'Fine', grants: [grant('employee.read', 'team')] }).expect(200);
});
