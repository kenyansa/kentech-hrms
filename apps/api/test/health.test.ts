import request from 'supertest';
import { afterAll, beforeEach, expect, it } from 'vitest';
import { beat, lateWork } from '../src/lib/heartbeat.ts';
import { admin, app, resetDb, signUpOwner } from './helpers.ts';

const HOUR = 3_600_000;
const names = ['emails', 'reports', 'daily'];
beforeEach(async () => {
  await resetDb();
  await admin.heartbeat.deleteMany();
});
afterAll(() => admin.$disconnect());

it('says what has stopped, and nothing about any company', async () => {
  const { body } = await request(app).get('/api/health/background').expect(503);
  expect(body).toEqual({ ok: false, late: names });
  for (const name of names) await beat(name);
  await request(app).get('/api/health/background').expect(200, { ok: true, late: [] });
  expect(await lateWork(Date.now() + HOUR)).toEqual(['emails', 'reports']);
  expect(await lateWork(Date.now() + 3 * HOUR)).toEqual(names);
});

it('watches backups once there has been one, and emails that do not leave', async () => {
  await admin.heartbeat.createMany({ data: [...names, 'backup'].map((name) => ({ name, beatAt: new Date() })) });
  expect(await lateWork()).toEqual([]);
  await admin.heartbeat.update({ where: { name: 'backup' }, data: { beatAt: new Date(Date.now() - 27 * HOUR) } });
  expect(await lateWork()).toEqual(['backup']);

  await signUpOwner('Alpha', 'owner@alpha.example');
  const { id: companyId } = await admin.company.findFirstOrThrow();
  await admin.emailOutbox.create({ data: { companyId, to: 'a@alpha.example', subject: 'Hi', body: 'x', createdAt: new Date(Date.now() - 2 * HOUR) } });
  expect(await lateWork()).toEqual(['backup', 'email delivery']);
});
