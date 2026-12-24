import type { Me, Page, SignInView } from '@hrms/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { testInbox } from '../src/lib/email.ts';
import { codeFor, stepAt } from '../src/modules/auth/totp.ts';
import {
  addUser,
  admin,
  forgetAttempts,
  freshCode,
  linkFor,
  newClient,
  PASSWORD,
  resetDb,
  setUpTwoFactor,
  signIn,
  sendAll,
  signUpOwner,
} from './helpers.ts';

const EMAIL = 'owner@alpha.example';
const signUp = { name: 'Asha', email: EMAIL, companyName: 'Alpha', password: PASSWORD };
const NEW_PASSWORD = 'seven quiet rivers';

beforeEach(resetDb);
afterAll(() => admin.$disconnect());

describe('sign-up', () => {
  it('needs a verified email before signing in', async () => {
    await newClient().post('/api/v1/auth/sign-up').send(signUp).expect(204);
    const refused = await newClient().post('/api/v1/auth/sign-in').send(signUp).expect(403);
    expect(refused.body.error.code).toBe('email_not_verified');

    const token = await linkFor(EMAIL);
    await newClient().post('/api/v1/auth/verify-email').send({ token }).expect(204);
    await newClient().post('/api/v1/auth/verify-email').send({ token }).expect(410);
    expect((await signIn(EMAIL)).next).toBe('set_up_two_factor');
  });

  it('replies the same for an address that already has an account, and changes nothing', async () => {
    await signUpOwner('Alpha', EMAIL);
    const reply = await newClient()
      .post('/api/v1/auth/sign-up')
      .send({ ...signUp, companyName: 'Impostor', password: NEW_PASSWORD });
    expect([reply.status, reply.text]).toEqual([204, '']);
    await sendAll();
    expect(testInbox.at(-1)!.subject).toMatch(/already have/);
    expect(await admin.company.count()).toBe(1);
    await signIn(EMAIL);
  });

  it('lets the real owner of an address replace a sign-up that was never verified', async () => {
    await newClient().post('/api/v1/auth/sign-up').send({ ...signUp, companyName: 'Squatter' }).expect(204);
    const oldToken = await linkFor(EMAIL);
    await newClient().post('/api/v1/auth/sign-up').send({ ...signUp, password: NEW_PASSWORD }).expect(204);
    await newClient().post('/api/v1/auth/verify-email').send({ token: oldToken }).expect(410);
    await newClient()
      .post('/api/v1/auth/verify-email')
      .send({ token: await linkFor(EMAIL) })
      .expect(204);
    await signIn(EMAIL, NEW_PASSWORD);
    expect((await admin.company.findMany()).map((c) => c.name)).toEqual(['Alpha']);
  });

  it('treats an email in capitals as the same address', async () => {
    await signUpOwner('Alpha', EMAIL);
    await signIn(EMAIL.toUpperCase());
  });

  it('explains which fields are wrong', async () => {
    const { body } = await newClient()
      .post('/api/v1/auth/sign-up')
      .send({ ...signUp, email: 'nope', password: 'password1234' })
      .expect(400);
    expect(body.error).toMatchObject({ code: 'invalid_input', requestId: expect.any(String) });
    expect(Object.keys(body.error.fields).sort()).toEqual(['email', 'password']);
  });
});

describe('sign-in', () => {
  it('gives one answer for a wrong password and an unknown email', async () => {
    await signUpOwner('Alpha', EMAIL);
    for (const email of [EMAIL, 'nobody@alpha.example']) {
      const { body } = await newClient()
        .post('/api/v1/auth/sign-in')
        .send({ email, password: 'wrong password here' })
        .expect(401);
      expect(body.error.code).toBe('wrong_sign_in');
    }
  });

  it('stops after 10 failures, but does not count successes', async () => {
    await signUpOwner('Alpha', EMAIL);
    for (let i = 0; i < 12; i++) await signIn(EMAIL);
    const wrong = () => newClient().post('/api/v1/auth/sign-in').send({ email: EMAIL, password: 'wrong password' });
    for (let i = 0; i < 10; i++) await wrong().expect(401);
    await wrong().expect(429);
    // Even the right password waits.
    await newClient().post('/api/v1/auth/sign-in').send({ email: EMAIL, password: PASSWORD }).expect(429);
  });

  it('keeps a history that each person can see', async () => {
    const { client } = await signUpOwner('Alpha', EMAIL);
    await newClient().post('/api/v1/auth/sign-in').send({ email: EMAIL, password: 'wrong password' }).expect(401);
    const { body } = await client.get('/api/v1/me/sign-ins').expect(200);
    expect((body as Page<SignInView>).items.map((e) => e.outcome)).toEqual(['wrong_password', 'signed_in']);
  });

  it('sets a cookie that scripts and other sites cannot use, and stores only its hash', async () => {
    await signUpOwner('Alpha', EMAIL);
    const reply = await newClient().post('/api/v1/auth/sign-in').send({ email: EMAIL, password: PASSWORD });
    const cookie = reply.get('Set-Cookie')![0]!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    const token = /hrms_session=([^;]+)/.exec(cookie)![1]!;
    expect(await admin.session.count({ where: { tokenHash: token } })).toBe(0);
  });
});

describe('sessions', () => {
  const age = (minutes: number) =>
    admin.session.updateMany({ data: { lastSeenAt: new Date(Date.now() - minutes * 60_000) } });

  it('end after 30 idle minutes for an owner, but not for a plain employee', async () => {
    const owner = await signUpOwner('Alpha', EMAIL);
    const employee = await addUser(owner.client, 'employee');
    await age(29);
    await owner.client.get('/api/v1/me').expect(200);
    await age(31);
    await owner.client.get('/api/v1/me').expect(401);
    await employee.client.get('/api/v1/me').expect(200);
  });

  it('end after 12 hours for everyone, and on signing out', async () => {
    const { client } = await signUpOwner('Alpha', EMAIL);
    await admin.session.updateMany({ data: { expiresAt: new Date() } });
    await client.get('/api/v1/me').expect(401);

    const again = await signIn(EMAIL);
    await again.client.post('/api/v1/auth/sign-out').expect(204);
    expect(await admin.session.count({ where: { expiresAt: { gt: new Date() } } })).toBe(0);
  });

  it('stop working when the company is suspended', async () => {
    const { client } = await signUpOwner('Alpha', EMAIL);
    await admin.company.updateMany({ data: { suspendedAt: new Date() } });
    await client.get('/api/v1/me').expect(401);
    await newClient().post('/api/v1/auth/sign-in').send({ email: EMAIL, password: PASSWORD }).expect(401);
  });
});

describe('two-factor login', () => {
  it('asks for a code at the next sign-in, and gives no permissions before it', async () => {
    const { secret } = await signUpOwner('Alpha', EMAIL);
    const { client, next } = await signIn(EMAIL);
    expect(next).toBe('enter_code');
    const before = (await client.get('/api/v1/me').expect(200)).body as Me;
    expect(before).toMatchObject({ next: 'enter_code', grants: {} });

    const code = await freshCode(EMAIL, secret);
    await client.post('/api/v1/auth/two-factor/verify').send({ code }).expect(204);
    const after = (await client.get('/api/v1/me').expect(200)).body as Me;
    expect(after.next).toBeNull();
    expect(after.grants['role.manage']).toEqual(['company']);
  });

  it('accepts each code once, even for two sign-ins at the same moment', async () => {
    const { secret } = await signUpOwner('Alpha', EMAIL);
    const clients = await Promise.all([signIn(EMAIL), signIn(EMAIL)]);
    const code = await freshCode(EMAIL, secret);
    const replies = await Promise.all(
      clients.map(({ client }) => client.post('/api/v1/auth/two-factor/verify').send({ code })),
    );
    expect(replies.map((r) => r.status).sort()).toEqual([204, 400]);
  });

  it('accepts a recovery code once, however it is typed', async () => {
    const { codes } = await signUpOwner('Alpha', EMAIL);
    expect(codes).toHaveLength(8);
    const code = codes[0]!.replaceAll('-', ' ').toLowerCase();
    const first = await signIn(EMAIL);
    await first.client.post('/api/v1/auth/two-factor/verify').send({ code }).expect(204);
    const second = await signIn(EMAIL);
    await second.client.post('/api/v1/auth/two-factor/verify').send({ code }).expect(400);
  });

  it('stops guessing after 10 wrong codes and records them', async () => {
    const { secret } = await signUpOwner('Alpha', EMAIL);
    const { client } = await signIn(EMAIL);
    const wrong = codeFor(secret, stepAt(Date.now()) + 1000);
    for (let i = 0; i < 10; i++) await client.post('/api/v1/auth/two-factor/verify').send({ code: wrong }).expect(400);
    await client.post('/api/v1/auth/two-factor/verify').send({ code: wrong }).expect(429);
    expect(await admin.signInEvent.count({ where: { outcome: 'wrong_code' } })).toBe(10);
  });

  it('cannot be replaced by someone who only has the password', async () => {
    await signUpOwner('Alpha', EMAIL);
    const { client } = await signIn(EMAIL);
    await client.post('/api/v1/auth/two-factor/setup').expect(409);
  });

  it('is optional for a plain employee, unless the company requires it', async () => {
    const owner = await signUpOwner('Alpha', EMAIL);
    const { client, email } = await addUser(owner.client, 'employee');
    expect((await signIn(email)).next).toBeNull();
    await admin.company.updateMany({ data: { requireTwoFactor: true } });
    expect((await signIn(email)).next).toBe('set_up_two_factor');
    await client.get('/api/v1/me/sign-ins').expect(401);
    await admin.company.updateMany({ data: { requireTwoFactor: false } });
    await setUpTwoFactor(client);
    expect((await signIn(email)).next).toBe('enter_code');
  });

  it('stores the secret encrypted', async () => {
    const { secret } = await signUpOwner('Alpha', EMAIL);
    const { totpSecret } = await admin.user.findUniqueOrThrow({ where: { email: EMAIL } });
    expect(totpSecret).toMatch(/^v1\./);
    expect(totpSecret).not.toContain(secret);
  });
});

describe('forgotten password', () => {
  const forgot = (email: string) => newClient().post('/api/v1/auth/forgotten-password').send({ email });

  it('replies the same whether or not the account exists', async () => {
    await signUpOwner('Alpha', EMAIL);
    await sendAll();
    const sent = testInbox.length;
    const [known, unknown] = [await forgot(EMAIL), await forgot('nobody@alpha.example')];
    expect([known.status, known.text]).toEqual([unknown.status, unknown.text]);
    await sendAll();
    expect(testInbox.slice(sent).map((m) => m.to)).toEqual([EMAIL]);
  });

  it('sets a new password once, signs out every session and still needs the code', async () => {
    const { client } = await signUpOwner('Alpha', EMAIL);
    await forgot(EMAIL).expect(204);
    const reset = { token: await linkFor(EMAIL), password: NEW_PASSWORD };
    const replies = await Promise.all([1, 2].map(() => newClient().post('/api/v1/auth/password').send(reset)));
    expect(replies.map((r) => r.status).sort()).toEqual([204, 410]);
    await client.get('/api/v1/me').expect(401);
    await newClient().post('/api/v1/auth/sign-in').send({ email: EMAIL, password: PASSWORD }).expect(401);
    expect((await signIn(EMAIL, NEW_PASSWORD)).next).toBe('enter_code');
  });

  it('refuses a late link, and a link of another kind', async () => {
    await newClient().post('/api/v1/auth/sign-up').send(signUp).expect(204);
    const verify = await linkFor(EMAIL);
    await newClient().post('/api/v1/auth/password').send({ token: verify, password: NEW_PASSWORD }).expect(410);
    await forgot(EMAIL).expect(204);
    const reset = await linkFor(EMAIL);
    expect(reset).not.toBe(verify);
    await admin.emailLink.updateMany({ data: { expiresAt: new Date() } });
    await newClient().post('/api/v1/auth/password').send({ token: reset, password: NEW_PASSWORD }).expect(410);
  });

  it('sends at most three links at a time', async () => {
    await signUpOwner('Alpha', EMAIL);
    await sendAll();
    const sent = testInbox.length;
    for (let i = 0; i < 5; i++) {
      await forgot(EMAIL).expect(204);
      await sendAll();
    }
    expect(testInbox.length - sent).toBe(3);
    await forgetAttempts();
  });
});
