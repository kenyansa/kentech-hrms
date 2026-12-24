import type { AuditEntry, Page, RoleView } from '@hrms/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  addUser,
  admin,
  type Client,
  findUser,
  linkFor,
  newClient,
  PASSWORD,
  resetDb,
  roleId,
  signIn,
  signUpOwner,
} from './helpers.ts';

let owner: Client;
beforeEach(async () => {
  await resetDb();
  owner = (await signUpOwner('Alpha', 'owner@alpha.example')).client;
});
afterAll(() => admin.$disconnect());

describe('invitations', () => {
  it('let someone join once, with the Employee role added', async () => {
    const roleIds = [await roleId(owner, 'finance')];
    const invite = { name: 'Baraka', email: 'baraka@alpha.example', roleIds };
    await owner.post('/api/v1/users').send(invite).expect(200);
    expect(await findUser(owner, invite.email)).toMatchObject({ status: 'invited' });

    const token = await linkFor(invite.email);
    const view = await newClient().post('/api/v1/auth/link').send({ token }).expect(200);
    expect(view.body).toEqual({ kind: 'invite', name: 'Baraka', email: invite.email, companyName: 'Alpha' });
    await newClient().post('/api/v1/auth/password').send({ token, password: PASSWORD }).expect(204);
    await newClient().post('/api/v1/auth/password').send({ token, password: PASSWORD }).expect(410);

    expect((await signIn(invite.email)).next).toBe('set_up_two_factor');
    const joined = await findUser(owner, invite.email);
    expect(joined.status).toBe('active');
    expect(joined.roles.map((r) => r.name)).toEqual(['Employee', 'Finance']);
  });

  it('do not add the Employee role to an auditor', async () => {
    await addUser(owner, 'auditor');
    expect((await findUser(owner, 'auditor@example.com')).roles.map((r) => r.name)).toEqual(['Auditor']);
  });

  it('replace the old link when sent again', async () => {
    const roleIds = [await roleId(owner, 'employee')];
    const { body } = await owner.post('/api/v1/users').send({ name: 'B', email: 'b@alpha.example', roleIds });
    const old = await linkFor('b@alpha.example');
    await owner.post(`/api/v1/users/${body.id}/invitation`).expect(204);
    await newClient().post('/api/v1/auth/link').send({ token: old }).expect(410);
    await newClient()
      .post('/api/v1/auth/link')
      .send({ token: await linkFor('b@alpha.example') })
      .expect(200);
  });

  it('refuse an address in use, here or in another company', async () => {
    await signUpOwner('Beta', 'owner@beta.example');
    const roleIds = [await roleId(owner, 'employee')];
    for (const email of ['owner@alpha.example', 'owner@beta.example']) {
      const { body } = await owner.post('/api/v1/users').send({ name: 'X', email, roleIds }).expect(409);
      expect(body.error.code).toBe('email_taken');
    }
  });

  it('refuse a role from another company', async () => {
    const beta = (await signUpOwner('Beta', 'owner@beta.example')).client;
    const roleIds = [await roleId(beta, 'employee')];
    await owner.post('/api/v1/users').send({ name: 'X', email: 'x@alpha.example', roleIds }).expect(404);
  });
});

describe('HR', () => {
  it('cannot give a role that includes something HR does not hold', async () => {
    const hr = (await addUser(owner, 'hr_admin')).client;
    const { body: roles } = (await hr.get('/api/v1/roles').expect(200)) as { body: RoleView[] };
    expect(roles.filter((r) => r.canGive).map((r) => r.builtIn).sort()).toEqual(['employee', 'hr_admin', 'manager']);
    for (const role of roles) {
      await hr
        .post('/api/v1/users')
        .send({ name: 'X', email: `${role.builtIn}2@alpha.example`, roleIds: [role.id] })
        .expect(role.canGive ? 200 : 403);
    }
  });

  it('can make someone a Manager and undo it, but change no other role', async () => {
    const hr = (await addUser(owner, 'hr_admin')).client;
    const { id } = await addUser(owner, 'employee');
    const [employee, manager, finance, admins] = await Promise.all(
      (['employee', 'manager', 'finance', 'hr_admin'] as const).map((r) => roleId(owner, r)),
    );
    const change = (roleIds: (string | undefined)[]) => hr.put(`/api/v1/users/${id}/roles`).send({ roleIds });
    await change([employee, manager]).expect(204);
    await change([employee, finance]).expect(403);
    await change([employee, admins]).expect(403);
    await change([employee]).expect(204);
    await owner.put(`/api/v1/users/${id}/roles`).send({ roleIds: [finance] }).expect(204);
    // Taking away a role HR cannot give is refused too.
    await change([employee]).expect(403);
  });

  it('cannot disable an owner or change their roles', async () => {
    const hr = (await addUser(owner, 'hr_admin')).client;
    const boss = await findUser(owner, 'owner@alpha.example');
    const { body } = await hr.post(`/api/v1/users/${boss.id}/disable`).expect(403);
    expect(body.error.code).toBe('owner_only');
    await hr.put(`/api/v1/users/${boss.id}/roles`).send({ roleIds: [boss.roles[0]!.id] }).expect(403);
  });
});

describe('disabling', () => {
  it('ends sessions at once and stops new ones, until enabled again', async () => {
    const { client, id, email } = await addUser(owner, 'employee');
    await owner.post(`/api/v1/users/${id}/disable`).expect(204);
    await client.get('/api/v1/me').expect(401);
    await newClient().post('/api/v1/auth/sign-in').send({ email, password: PASSWORD }).expect(401);
    await owner.post(`/api/v1/users/${id}/enable`).expect(204);
    await signIn(email);
  });

  it('is refused for yourself', async () => {
    const me = await findUser(owner, 'owner@alpha.example');
    await owner.post(`/api/v1/users/${me.id}/disable`).expect(409);
  });

  it('always leaves one owner, even when two remove each other at the same moment', async () => {
    const second = await addUser(owner, 'owner', 'second@alpha.example');
    const first = await findUser(owner, 'owner@alpha.example');
    const replies = await Promise.all([
      owner.post(`/api/v1/users/${second.id}/disable`),
      second.client.post(`/api/v1/users/${first.id}/disable`),
    ]);
    expect(replies.filter((r) => r.status === 204)).toHaveLength(1);
    const left = await admin.user.count({
      where: { disabledAt: null, roles: { some: { role: { builtIn: 'owner' } } } },
    });
    expect(left).toBe(1);
  });
});

it('applies a change of roles at once and records it', async () => {
  const { client, id } = await addUser(owner, 'employee');
  await client.get('/api/v1/audit-log').expect(403);
  await owner
    .put(`/api/v1/users/${id}/roles`)
    .send({ roleIds: [await roleId(owner, 'auditor')] })
    .expect(204);
  // The new role needs a second factor first.
  expect((await client.get('/api/v1/me').expect(200)).body.next).toBe('set_up_two_factor');

  const { body } = await owner.get('/api/v1/audit-log').query({ search: 'roles changed' }).expect(200);
  expect((body as Page<AuditEntry>).items[0]).toMatchObject({
    actor: 'Alpha Owner',
    action: 'user.roles_changed',
    subject: 'Test employee',
    before: { roles: ['Employee'] },
    after: { roles: ['Auditor'] },
  });
});

it('lets an owner reset a lost second factor', async () => {
  const { id, email, client } = await addUser(owner, 'finance');
  await owner.post(`/api/v1/users/${id}/two-factor-reset`).expect(204);
  await client.get('/api/v1/me').expect(401);
  expect((await signIn(email)).next).toBe('set_up_two_factor');
});
