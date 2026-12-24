import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { routes } from '../src/app.ts';
import type { Resource, Route } from '../src/lib/route.ts';
import { addUser, admin, app, type Client, forgetAttempts, newClient, PASSWORD, resetDb, signIn, signUpOwner } from './helpers.ts';
import request from 'supertest';

// Reads the list of routes itself, so a new route is checked here without anyone adding it.
// A new kind of record needs one line in `ids`: TypeScript asks for it.

let alpha: Client;
let beta: Client;
let powerless: Client;
let ids: Record<Resource, string>;

beforeAll(async () => {
  await resetDb();
  alpha = (await signUpOwner('Alpha', 'owner@alpha.example')).client;
  beta = (await signUpOwner('Beta', 'owner@beta.example')).client;
  const member = await addUser(alpha, 'employee', 'member@alpha.example');
  ids = { user: member.id };

  const person = await addUser(alpha, 'employee', 'powerless@alpha.example');
  await admin.userRole.deleteMany({ where: { userId: person.id } });
  powerless = person.client;
});
beforeEach(() => forgetAttempts());
afterAll(() => admin.$disconnect());

const call = (client: Client, { method, path, resource }: Route) => {
  const url = `/api/v1${path.replace(':id', resource ? ids[resource] : '')}`;
  return client[method](url).send(method === 'get' ? undefined : {});
};

const label = (route: Route) => `${route.method.toUpperCase()} ${route.path}`;
const named = (list: Route[]) => list.map((route) => [label(route), route] as const);

const closed = routes.filter((r) => r.access !== 'public');
const needsPermission = closed.filter((r) => r.access !== 'password' && r.access !== 'signed-in');

it('knows which routes are public', () => {
  // Making a route public should be a deliberate change to this list.
  expect(routes.filter((r) => r.access === 'public').map(label).sort()).toEqual([
    'POST /auth/forgotten-password',
    'POST /auth/link',
    'POST /auth/password',
    'POST /auth/sign-in',
    'POST /auth/sign-up',
    'POST /auth/verification-email',
    'POST /auth/verify-email',
  ]);
});

it.each(named(closed))('%s refuses someone without a session', async (_name, route) => {
  const { status, body } = await call(newClient(), route);
  expect([status, body.error?.code]).toEqual([401, 'not_signed_in']);
});

it.each(named(closed.filter((r) => r.access !== 'password')))(
  '%s refuses someone who has not given their second factor',
  async (_name, route) => {
    const { client, next } = await signIn('owner@alpha.example', PASSWORD);
    expect(next).toBe('enter_code');
    const { status, body } = await call(client, route);
    expect([status, body.error?.code]).toEqual([401, 'not_signed_in']);
  },
);

it.each(named(needsPermission))('%s refuses someone without the permission', async (_name, route) => {
  const { status, body } = await call(powerless, route);
  expect([status, body.error?.code]).toEqual([403, 'forbidden']);
});

it.each(named(closed.filter((r) => r.resource)))(
  '%s hides records from another company',
  async (_name, route) => {
    const { status, body } = await call(beta, route);
    expect([status, body.error?.code]).toEqual([404, 'not_found']);
  },
);

describe('reading from another company', () => {
  it.each(named(closed.filter((r) => r.method === 'get' && !r.resource)))(
    '%s shows nothing of the first company',
    async (_name, route) => {
      const { status, text } = await call(beta, route);
      expect(status).toBe(200);
      expect(text.toLowerCase()).not.toContain('alpha');
      expect(text).not.toContain(ids.user);
    },
  );
});

it.each(named(routes.filter((r) => r.method !== 'get')))('%s refuses other websites', async (_name, route) => {
  for (const origin of [undefined, 'https://evil.example']) {
    const url = `/api/v1${route.path.replace(':id', ids.user)}`;
    const sent = request(app)[route.method](url);
    const { status, body } = await (origin ? sent.set('Origin', origin) : sent).send({});
    expect([status, body.error?.code]).toEqual([403, 'bad_origin']);
  }
});
