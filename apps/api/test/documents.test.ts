import { addDays, type DocumentTypeView, type EmployeeDocuments, type IncompleteEmployee, type Page } from '@hrms/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  addStaff,
  admin,
  type Client,
  documentTypeId,
  forgetAttempts,
  PDF,
  PNG,
  resetDb,
  signUpOwner,
  TODAY,
  uploadDocument,
} from './helpers.ts';

type Staff = Awaited<ReturnType<typeof addStaff>>;
let owner: Client;
let hr: Staff;
let member: Staff;
let colleague: Staff;
let manager: Staff;
let idType: string;

beforeAll(async () => {
  await resetDb();
  owner = (await signUpOwner('Alpha', 'owner@alpha.example')).client;
  hr = await addStaff(owner, 'hr_admin', 'Hawa');
  manager = await addStaff(owner, 'manager', 'Musa');
  member = await addStaff(owner, 'employee', 'Mercy', { managerId: manager.employeeId });
  colleague = await addStaff(owner, 'employee', 'Omar');
  idType = await documentTypeId(owner, 'National ID or passport');
});
beforeEach(() => forgetAttempts());
afterAll(() => admin.$disconnect());

const upload = async (who: Staff, query: Record<string, string> = {}) =>
  (await uploadDocument(who.client, who.employeeId, { typeId: idType, ...query })).body.id as string;
const decide = (client: Client, id: string, body: object) => client.post(`/api/v1/documents/${id}/decision`).send(body);
const documents = async (who: Staff) =>
  (await who.client.get(`/api/v1/employees/${who.employeeId}/documents`).expect(200)).body as EmployeeDocuments;

describe('an uploaded ID', () => {
  it('is verified by HR, and hidden from colleagues and managers', async () => {
    const id = await upload(member);
    expect((await documents(member)).documents[0]).toMatchObject({ state: 'pending', fileName: 'my id.pdf', canCheck: false });

    const file = await hr.client.get(`/api/v1/documents/${id}/file`).expect(200);
    expect(Buffer.compare(file.body as Buffer, PDF)).toBe(0);
    await decide(hr.client, id, { decision: 'verified', reason: '' }).expect(204);
    const after = await documents(member);
    expect(after.documents[0]).toMatchObject({ state: 'verified', checkedBy: 'Hawa' });
    expect(after.required.find((r) => r.typeId === idType)?.done).toBe(true);

    for (const client of [colleague.client, manager.client]) {
      await client.get(`/api/v1/documents/${id}/file`).expect(404);
      await client.get(`/api/v1/employees/${member.employeeId}/documents`).expect(404);
    }
    await member.client.get(`/api/v1/documents/${id}/file`).expect(200);
    expect(await admin.auditLog.count({ where: { action: 'document.viewed', entityId: id } })).toBe(2);
  });

  it('is checked once, and a rejection says why', async () => {
    const id = await upload(colleague);
    await decide(hr.client, id, { decision: 'rejected', reason: '' }).expect(400);
    await decide(hr.client, id, { decision: 'rejected', reason: 'It is blurred' }).expect(204);
    await decide(hr.client, id, { decision: 'verified', reason: '' }).expect(409);
    expect((await documents(colleague)).documents[0]).toMatchObject({ state: 'rejected', rejectionReason: 'It is blurred' });
  });

  it('keeps the old version when replaced, and only once', async () => {
    const old = (await documents(colleague)).documents[0]!.id;
    const id = await upload(colleague, { replacesId: old });
    const list = (await documents(colleague)).documents;
    expect(list.map((d) => [d.version, d.replaced])).toEqual([
      [2, false],
      [1, true],
    ]);
    const again = await uploadDocument(colleague.client, colleague.employeeId, { typeId: idType, replacesId: old });
    expect(again.status).toBe(409);
    await colleague.client.get(`/api/v1/documents/${old}/file`).expect(200);
    expect(list[0]!.id).toBe(id);
  });

  it('cannot be checked by the person it belongs to', async () => {
    const id = await upload(hr);
    const reply = await decide(hr.client, id, { decision: 'verified', reason: '' }).expect(403);
    expect(reply.body.error.code).toBe('own_document');
    await decide(owner, id, { decision: 'verified', reason: '' }).expect(204);
  });

  it('stops counting after its last day', async () => {
    const who = await addStaff(owner, 'employee', 'Eshe');
    const id = await upload(who, { expiresOn: TODAY });
    await decide(hr.client, id, { decision: 'verified', reason: '' }).expect(204);
    const isDone = async () => (await documents(who)).required.find((r) => r.typeId === idType)!.done;
    expect(await isDone()).toBe(true);
    await admin.document.update({ where: { id }, data: { expiresOn: new Date(addDays(TODAY, -1)) } });
    expect(await isDone()).toBe(false);
    expect((await documents(who)).documents[0]!.state).toBe('expired');
  });
});

describe('uploads', () => {
  const send = (type: string, body: Buffer) =>
    member.client
      .post(`/api/v1/employees/${member.employeeId}/documents`)
      .query({ typeId: idType, fileName: 'x.pdf' })
      .set('Content-Type', type)
      .send(body);

  it('are judged by their contents, not their name or claimed type', async () => {
    const html = Buffer.from('<script>alert(1)</script>');
    for (const reply of [await send('application/pdf', html), await send('text/html', html)]) {
      expect([reply.status, reply.body.error?.code]).toEqual([400, 'file_type']);
    }
    const { body } = await send('application/pdf', PNG).expect(200);
    const file = await member.client.get(`/api/v1/documents/${body.id}/file`).expect(200);
    expect(file.headers).toMatchObject({ 'content-type': 'image/png', 'x-content-type-options': 'nosniff' });
    expect(file.headers['content-security-policy']).toMatch(/^sandbox; default-src 'none'/);
  });

  it('can be up to 10 MB', async () => {
    const pdf = (bytes: number) => Buffer.concat([PDF, Buffer.alloc(bytes - PDF.length)]);
    await send('application/pdf', pdf(10 * 1024 * 1024)).expect(200);
    const reply = await send('application/pdf', pdf(10 * 1024 * 1024 + 1)).expect(413);
    expect(reply.body.error.code).toBe('file_too_big');
  });

  it('go only to your own record, unless you are HR', async () => {
    const reply = await uploadDocument(member.client, colleague.employeeId, { typeId: idType });
    expect(reply.status).toBe(404);
  });
});

it('keeps some kinds between HR and owners', async () => {
  const type = { name: 'Warning letter', requiredFor: [], expires: false, visibility: 'hr_only', aboutRelative: false };
  await hr.client.post('/api/v1/document-types').send(type).expect(204);
  const typeId = await documentTypeId(hr.client, 'Warning letter');
  const { body } = await uploadDocument(hr.client, member.employeeId, { typeId });
  const types = (await member.client.get('/api/v1/document-types').expect(200)).body as DocumentTypeView[];
  expect(types.map((t) => t.name)).not.toContain('Warning letter');
  expect((await documents(member)).documents.map((d) => d.type.name)).not.toContain('Warning letter');
  await member.client.get(`/api/v1/documents/${body.id}/file`).expect(404);
  expect((await uploadDocument(member.client, member.employeeId, { typeId })).status).toBe(404);
});

it('shows HR who is missing what', async () => {
  const { body } = await hr.client.get('/api/v1/documents/incomplete').query({ search: 'Mercy' }).expect(200);
  const [mercy] = (body as Page<IncompleteEmployee>).items;
  // Five kinds are required and one is verified.
  expect(mercy).toMatchObject({ name: 'Mercy', complete: 20 });
  expect(mercy!.missing).not.toContain('National ID or passport');
});
