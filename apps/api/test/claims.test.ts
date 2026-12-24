import { randomUUID } from 'node:crypto';
import { addDays, type ApprovalRow, type BatchView, type ClaimSetup, type ClaimView, type NotificationView, type Page } from '@hrms/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addEmployee, addStaff, addUser, admin, type Client, forgetAttempts, inbox, PNG, resetDb, signUpOwner, TODAY } from './helpers.ts';

let owner: Client;
let finance: Awaited<ReturnType<typeof addStaff>>;
let finance2: Awaited<ReturnType<typeof addStaff>>;
let manager: Awaited<ReturnType<typeof addStaff>>;
let jane: Awaited<ReturnType<typeof addStaff>>;
let hr: Awaited<ReturnType<typeof addStaff>>;
let categories: Record<string, string>;

beforeAll(async () => {
  await resetDb();
  owner = (await signUpOwner('Alpha', 'owner@alpha.example')).client;
  hr = await addStaff(owner, 'hr_admin', 'Hana');
  finance = await addStaff(owner, 'finance', 'Femi');
  finance2 = await addStaff(owner, 'finance', 'Fiona');
  manager = await addStaff(owner, 'manager', 'Musa', { managerId: hr.employeeId });
  jane = await addStaff(owner, 'employee', 'Jane', { managerId: manager.employeeId });
  const { body } = await owner.get('/api/v1/claims/setup').expect(200);
  categories = Object.fromEntries((body as ClaimSetup).categories.map((c) => [c.name, c.id]));
  await hr.client
    .put(`/api/v1/expense-categories/${categories.Meals}`)
    .send({ name: 'Meals', lineLimit: '2,000', dayLimit: '', monthLimit: '', receiptAbove: '0' })
    .expect(204);
});
beforeEach(() => forgetAttempts());
afterAll(() => admin.$disconnect());

const keyed = (client: Client, path: string, key: string = randomUUID()) => client.post(`/api/v1${path}`).set('Idempotency-Key', key);
let pictures = 0;
/** Each receipt is a different file, unless the test wants the same one twice. */
async function upload(client: Client, body = Buffer.concat([PNG, Buffer.from(String(pictures++))])) {
  const sent = await client.post('/api/v1/claims/files').query({ fileName: 'receipt.png' }).set('Content-Type', 'image/png').send(body).expect(200);
  return sent.body.id as string;
}
interface Line {
  category: string;
  amount: number | string;
  date?: string;
  fileId?: string | null;
  noReceipt?: string;
}
const lineBody = ({ category, noReceipt = '', date = addDays(TODAY, -1), amount, fileId = null }: Line) => ({
  categoryId: categories[category],
  amount,
  date,
  description: category,
  fileId,
  noReceipt,
});
async function draft(client: Client, lines: Line[], title = 'Trip to Nakuru') {
  const { body } = await keyed(client, '/claims').send({ title, purpose: 'Client visit', client: 'Acme' }).expect(200);
  for (const line of lines) {
    const fileId = line.fileId === undefined ? await upload(client) : line.fileId;
    await client.post(`/api/v1/claims/${body.id}/lines`).send(lineBody({ ...line, fileId })).expect(200);
  }
  return body.id as string;
}
const submit = (client: Client, id: string) => client.post(`/api/v1/claims/${id}/submission`);
const view = async (client: Client, id: string) => (await client.get(`/api/v1/claims/${id}`).expect(200)).body as ClaimView;
async function decide(client: Client, claimId: string, more: object = {}) {
  const request = await admin.approvalRequest.findFirstOrThrow({ where: { subjectId: claimId } });
  return client.post(`/api/v1/approvals/${request.id}/decision`).send({ decision: 'approved', comment: '', step: request.step, ...more });
}
/** Sent, approved by the manager and by Femi in finance. */
async function approved(lines: Line[] = [{ category: 'Fuel', amount: '1,000' }], who = jane) {
  const id = await draft(who.client, lines);
  await submit(who.client, id).expect(204);
  expect((await decide(manager.client, id)).status).toBe(204);
  expect((await decide(finance.client, id)).status).toBe(204);
  return id;
}
const batchOf = async (client: Client, claimIds: string[]) => {
  const { body } = await keyed(client, '/payment-batches').send({ claimIds }).expect(200);
  return (await client.get(`/api/v1/payment-batches/${body.id}`).expect(200)).body as BatchView;
};
let refs = 0;
const pay = (client: Client, id: string, reference = `QWE${1000 + refs++}`) =>
  client.post(`/api/v1/payments/${id}/record`).send({ method: 'mpesa', reference, paidOn: TODAY });
const news = async (client: Client) =>
  ((await client.get('/api/v1/me/notifications').expect(200)).body as Page<NotificationView>).items.map((n) => n.text);

describe('a claim from receipt to payment', () => {
  it('C1 and C2: flags the meal, lets finance cut it to the limit, pays 3,200 and emails at each step', async () => {
    const id = await draft(jane.client, [
      { category: 'Fare and taxi', amount: '1,200' },
      { category: 'Meals', amount: '2,500' },
    ]);
    const before = await view(jane.client, id);
    expect(before.total).toBe(370_000);
    expect(before.lines.map((l) => l.flags)).toEqual([[], ['over_limit']]);
    await submit(jane.client, id).expect(204);
    expect((await inbox('musa@alpha.example')).at(-1)!.subject).toBe('A request waits for you');
    expect((await news(manager.client))[0]).toContain('Trip to Nakuru, KES 3,700.00');

    // Over the limit, so approving needs a reason. A line manager cannot change amounts.
    expect((await decide(manager.client, id)).body.error.code).toBe('limit_reason');
    const meal = before.lines[1]!.id;
    const cuts = [{ lineId: meal, amount: '2,000', reason: 'The limit is 2,000' }];
    expect((await decide(manager.client, id, { cuts })).status).toBe(403);
    expect((await decide(manager.client, id, { comment: 'Late dinner with the client' })).status).toBe(204);
    expect((await view(jane.client, id)).state).toBe('submitted');

    expect((await inbox('femi@alpha.example')).at(-1)!.subject).toBe('A request waits for you');
    expect((await view(finance.client, id)).canCut).toBe(true);
    expect((await decide(finance.client, id, { cuts })).status).toBe(204);
    const after = await view(jane.client, id);
    expect(after).toMatchObject({ state: 'approved', total: 370_000, approvedTotal: 320_000 });
    expect(after.lines[1]).toMatchObject({ amount: 250_000, approvedAmount: 200_000, cutReason: 'The limit is 2,000' });
    expect((await inbox('jane@alpha.example')).at(-1)!.subject).toBe('Your claim was approved');

    const batch = await batchOf(finance2.client, [id]);
    expect(batch).toMatchObject({ people: 1, total: 320_000, open: 1 });
    await pay(finance2.client, batch.payments[0]!.id, 'sfx 123abc').expect(204);
    const paid = await view(jane.client, id);
    expect(paid).toMatchObject({ state: 'paid', payment: { method: 'mpesa', reference: 'SFX123ABC', paidOn: TODAY } });
    expect((await inbox('jane@alpha.example')).at(-1)!.subject).toBe('Your claim was paid');
    expect((await news(jane.client))[0]).toContain('KES 3,200.00 was paid');
  });

  it('is not sent without lines, or without a receipt or a reason for none', async () => {
    const empty = await draft(jane.client, []);
    expect((await submit(jane.client, empty)).body.error.code).toBe('no_lines');
    const id = await draft(jane.client, [{ category: 'Meals', amount: 500, fileId: null }]);
    expect((await submit(jane.client, id)).body.error.code).toBe('receipt_needed');
    const line = (await view(jane.client, id)).lines[0]!.id;
    await jane.client.put(`/api/v1/claim-lines/${line}`).send(lineBody({ category: 'Meals', amount: 500, noReceipt: 'Lost it' })).expect(204);
    await submit(jane.client, id).expect(204);
    expect((await view(manager.client, id)).lines[0]).toMatchObject({ flags: ['no_receipt'], noReceipt: 'Lost it' });
  });

  it('cannot change once sent, comes back when returned, and keeps its history', async () => {
    const id = await draft(jane.client, [{ category: 'Parking', amount: 30_000 }]);
    await submit(jane.client, id).expect(204);
    const line = (await view(jane.client, id)).lines[0]!.id;
    const change = lineBody({ category: 'Parking', amount: 10_000, noReceipt: 'Street parking' });
    for (const call of [
      jane.client.put(`/api/v1/claim-lines/${line}`).send(change),
      jane.client.delete(`/api/v1/claim-lines/${line}`),
      jane.client.post(`/api/v1/claims/${id}/lines`).send(change),
      jane.client.delete(`/api/v1/claims/${id}`),
      submit(jane.client, id),
    ]) {
      expect((await call).body.error.code).toBe('claim_changed');
    }
    expect((await decide(manager.client, id, { decision: 'returned', comment: 'Wrong amount' })).status).toBe(204);
    expect(await view(jane.client, id)).toMatchObject({ state: 'returned', approvalComment: 'Wrong amount', canEdit: true });
    expect((await jane.client.delete(`/api/v1/claims/${id}`)).status).toBe(409);
    await jane.client.put(`/api/v1/claim-lines/${line}`).send(change).expect(204);
    await submit(jane.client, id).expect(204);
    expect(await view(jane.client, id)).toMatchObject({ state: 'submitted', total: 10_000 });
    const actions = await admin.approvalAction.findMany({ where: { request: { subjectId: id } }, orderBy: { createdAt: 'asc' } });
    expect(actions.map((a) => a.action)).toEqual(['submitted', 'returned', 'submitted']);
  });

  it('is created once when the browser sends it twice, and a draft can be deleted', async () => {
    const key = randomUUID();
    const input = { title: 'Twice', purpose: 'Testing', client: '' };
    const first = await keyed(jane.client, '/claims', key).send(input).expect(200);
    const second = await keyed(jane.client, '/claims', key).send(input).expect(200);
    expect(second.body.id).toBe(first.body.id);
    await jane.client.delete(`/api/v1/claims/${first.body.id}`).expect(204);
    await jane.client.get(`/api/v1/claims/${first.body.id}`).expect(404);
  });

  it('points out the same receipt used twice, even by someone else', async () => {
    const picture = Buffer.concat([PNG, Buffer.from('same')]);
    const one = await draft(jane.client, [{ category: 'Fuel', amount: 77_700, fileId: await upload(jane.client, picture) }]);
    await submit(jane.client, one).expect(204);
    const two = await draft(manager.client, [{ category: 'Fuel', amount: 12_300, fileId: await upload(manager.client, picture) }]);
    expect((await view(manager.client, two)).lines[0]!.flags).toEqual(['duplicate']);
  });

  it('refuses dates in the future and receipts of someone else', async () => {
    const id = await draft(jane.client, []);
    const add = (line: Line) => jane.client.post(`/api/v1/claims/${id}/lines`).send(lineBody(line));
    expect((await add({ category: 'Fuel', amount: 100, date: addDays(TODAY, 1) })).body.error.code).toBe('date_in_future');
    expect((await add({ category: 'Fuel', amount: 100, fileId: await upload(manager.client) })).status).toBe(404);
    expect((await add({ category: 'Fuel', amount: 0 })).status).toBe(400);
  });
});

describe('who can do what', () => {
  it('C3: a manager cannot approve their own claim', async () => {
    const id = await draft(manager.client, [{ category: 'Fuel', amount: 5_000 }]);
    await submit(manager.client, id).expect(204);
    const request = await admin.approvalRequest.findFirstOrThrow({ where: { subjectId: id } });
    expect((await manager.client.get(`/api/v1/approvals/${request.id}`).expect(200)).body.canDecide).toBe(false);
    expect((await decide(manager.client, id)).status).toBe(403);
  });

  it('keeps drafts private and shows sent claims to the right people', async () => {
    const id = await draft(jane.client, [{ category: 'Fuel', amount: 5_000 }], 'Private draft');
    for (const { client } of [manager, finance, hr]) await client.get(`/api/v1/claims/${id}`).expect(404);
    const [line] = (await view(jane.client, id)).lines;
    await finance.client.get(`/api/v1/claim-lines/${line!.id}/file`).expect(404);
    await submit(jane.client, id).expect(204);
    await finance.client.get(`/api/v1/claim-lines/${line!.id}/file`).expect(200);
    await hr.client.get(`/api/v1/claims/${id}`).expect(404);
    const seen = (await hr.client.get('/api/v1/claims').expect(200)).body as Page<unknown>;
    expect(seen.total).toBe(0);
  });

  it('lets HR read a claim while they decide it for someone without a manager', async () => {
    const loner = await addStaff(owner, 'employee', 'Lone');
    const id = await draft(loner.client, [{ category: 'Fuel', amount: 5_000 }]);
    await submit(loner.client, id).expect(204);
    expect((await view(hr.client, id)).lines).toHaveLength(1);
    const { body } = await hr.client.get('/api/v1/approvals').expect(200);
    expect((body as Page<ApprovalRow>).items.map((r) => r.requester)).toContain('Lone');
  });

  it('does not let whoever approved a claim record its payment, or anyone pay themselves', async () => {
    const batch = await batchOf(finance.client, [await approved()]);
    expect(batch.payments[0]!.blocked).toMatch(/someone else/);
    expect((await pay(finance.client, batch.payments[0]!.id)).body.error.code).toBe('approved_it');
    await pay(finance2.client, batch.payments[0]!.id).expect(204);

    const own = await draft(finance2.client, [{ category: 'Fuel', amount: 5_000 }]);
    await submit(finance2.client, own).expect(204);
    // Fiona has no manager, so it starts with HR.
    expect((await decide(hr.client, own)).status).toBe(204);
    expect((await decide(finance.client, own)).status).toBe(204);
    const mine = await batchOf(finance2.client, [own]);
    expect((await pay(finance2.client, mine.payments[0]!.id)).body.error.code).toBe('own_payment');
  });
});

describe('payments', () => {
  it('C4: two people record one payment at the same moment, and it counts once', async () => {
    const batch = await batchOf(finance2.client, [await approved()]);
    const id = batch.payments[0]!.id;
    const third = await addUser(owner, 'finance', 'third@alpha.example');
    const both = await Promise.all([pay(finance2.client, id), pay(third.client, id)]);
    expect(both.map((r) => r.status).sort()).toEqual([204, 409]);
    expect(await admin.payment.count({ where: { id, recordedAt: { not: null } } })).toBe(1);
  });

  it('makes a file to pay from, with full account numbers, and logs it', async () => {
    await owner
      .put(`/api/v1/employees/${jane.employeeId}/sensitive`)
      .send({ payment: 'M-Pesa 0712345678' })
      .expect(204);
    const batch = await batchOf(finance2.client, [await approved()]);
    const { body } = await finance2.client.post(`/api/v1/payment-batches/${batch.id}/exports`).send({ format: 'xlsx' }).expect(200);
    await finance2.client.get(`/api/v1/reports/exports/${body.id}/file`).expect(200);
    const entry = await admin.auditLog.findFirstOrThrow({ where: { action: 'report.exported' } });
    expect(entry.after).toMatchObject({ rows: 1, dataset: 'payments', privateDetails: true });
  });

  it('puts a claim in one batch only, with one payment for each person', async () => {
    const claims = [await approved(), await approved()];
    const both = await Promise.all(claims.map(() => keyed(finance2.client, '/payment-batches').send({ claimIds: claims })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const good = both.find((r) => r.status === 200)!;
    const { body } = await finance2.client.get(`/api/v1/payment-batches/${good.body.id}`).expect(200);
    expect((body as BatchView).payments).toMatchObject([{ amount: 200_000 }]);
  });

  it('uses a reference once, until the payment is reversed', async () => {
    const [a, b] = [await batchOf(finance2.client, [await approved()]), await batchOf(finance2.client, [await approved()])];
    await pay(finance2.client, a.payments[0]!.id, 'ONCE1').expect(204);
    expect((await pay(finance2.client, b.payments[0]!.id, 'once 1')).body.error.code).toBe('reference_used');
    const reverse = (id: string) => finance2.client.post(`/api/v1/payments/${id}/reverse`).send({ reason: 'Wrong person' });
    await reverse(a.payments[0]!.id).expect(204);
    expect((await reverse(a.payments[0]!.id)).body.error.code).toBe('payment_changed');
    await pay(finance2.client, b.payments[0]!.id, 'ONCE1').expect(204);
    // The claim waits to be paid again, and the first payment stays on record.
    const claimId = a.payments[0]!.claims[0]!.id;
    expect(await view(jane.client, claimId)).toMatchObject({ state: 'approved', payment: null });
    const again = await batchOf(finance2.client, [claimId]);
    await pay(finance2.client, again.payments[0]!.id).expect(204);
    expect(await admin.paymentClaim.count({ where: { claimId } })).toBe(2);
  });

  it('refuses claims that are not approved and dates in the future', async () => {
    const id = await draft(jane.client, [{ category: 'Fuel', amount: 100 }]);
    expect((await keyed(finance2.client, '/payment-batches').send({ claimIds: [id] })).status).toBe(409);
    const batch = await batchOf(finance2.client, [await approved()]);
    const late = { method: 'bank', reference: 'ABC1', paidOn: addDays(TODAY, 1) };
    await finance2.client.post(`/api/v1/payments/${batch.payments[0]!.id}/record`).send(late).expect(400);
  });
});

it('lets an owner with nobody else both approve and pay, and marks it', async () => {
  const solo = await signUpOwner('Solo', 'owner@solo.example', 'Solo');
  const user = await admin.user.findUniqueOrThrow({ where: { email: 'owner@solo.example' } });
  await addEmployee(solo.client, { legalName: 'Solo', userId: user.id });
  const setup = (await solo.client.get('/api/v1/claims/setup').expect(200)).body as ClaimSetup;
  const { body } = await keyed(solo.client, '/claims').send({ title: 'Ink', purpose: 'Printing', client: '' }).expect(200);
  const line = { ...lineBody({ category: '', amount: 100, noReceipt: 'Market' }), categoryId: setup.categories[0]!.id };
  await solo.client.post(`/api/v1/claims/${body.id}/lines`).send({ ...line, description: 'Ink' }).expect(200);
  await submit(solo.client, body.id).expect(204);
  for (let i = 0; i < 2; i++) expect((await decide(solo.client, body.id)).status).toBe(204);
  const batch = await batchOf(solo.client, [body.id]);
  await pay(solo.client, batch.payments[0]!.id).expect(204);
  const entry = await admin.auditLog.findFirstOrThrow({ where: { action: 'payment.recorded', entityId: batch.payments[0]!.id } });
  expect(entry.after).toMatchObject({ soleApprover: true });
});
