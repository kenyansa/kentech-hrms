import type { Organisation, OrgChartNode, Page } from '@hrms/shared';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { loadSampleCompany, SAMPLE_PASSWORD } from '../scripts/sample.ts';
import { admin, type Client, resetDb, setUpTwoFactor, signIn } from './helpers.ts';

let owner: Client;
let employee: Client;
const get = async (path: string, client = owner) => (await client.get(`/api/v1${path}`).expect(200)).body as unknown;

beforeAll(async () => {
  await resetDb();
  await loadSampleCompany();
  owner = (await signIn('owner@baobab.example', SAMPLE_PASSWORD)).client;
  await setUpTwoFactor(owner);
  employee = (await signIn('employee@baobab.example', SAMPLE_PASSWORD)).client;
});
afterAll(() => admin.$disconnect());

it('lists 200 employees in pages, with filters', async () => {
  const seen = new Set<string>();
  for (let page = 1; page <= 8; page++) {
    const { items, total } = (await get(`/employees?page=${page}`)) as Page<{ id: string }>;
    expect(total).toBe(200);
    items.forEach((item) => seen.add(item.id));
  }
  expect(seen.size).toBe(200);
  const interns = (await get('/employees?employmentType=intern')) as Page<{ employmentType: string }>;
  expect(new Set(interns.items.map((e) => e.employmentType))).toEqual(new Set(['intern']));
});

it('draws an org chart that reaches everyone once', async () => {
  const seen: string[] = [];
  const walk = async (under?: string): Promise<void> => {
    for (const node of (await get(`/org-chart${under ? `?under=${under}` : ''}`, employee)) as OrgChartNode[]) {
      seen.push(node.id);
      if (node.reports > 0) await walk(node.id);
    }
  };
  await walk();
  expect(seen).toHaveLength(200);
  expect(new Set(seen).size).toBe(200);
});

it('counts people in the departments below, and works out vacancies', async () => {
  const { departments } = (await get('/organisation')) as Organisation;
  const find = (name: string) => departments.find((d) => d.name === name)!;
  const direct = await admin.employee.count({ where: { department: { name: 'Operations' } } });
  const below = await admin.employee.count({ where: { department: { name: { in: ['Logistics', 'Warehouse'] } } } });
  expect(find('Operations').headcount).toBe(direct + below);
  expect(find('Operations').vacancies).toBe(Math.max(0, 95 - direct - below));
  // Choosing a department in the list includes those inside it.
  const listed = (await get(`/employees?departmentId=${find('Operations').id}`)) as Page<unknown>;
  expect(listed.total).toBe(direct + below);
});

it('refuses a department inside itself, a used name, and archiving what is in use', async () => {
  const { departments, branches } = (await get('/organisation')) as Organisation;
  const find = (name: string) => departments.find((d) => d.name === name)!;
  const change = (body: object) => owner.put(`/api/v1/departments/${find('Operations').id}`).send(body);
  const inside = await change({ name: 'Operations', parentId: find('Logistics').id, approvedHeadcount: null });
  expect(inside.body.error.code).toBe('department_loop');
  const taken = await change({ name: 'Sales', parentId: '', approvedHeadcount: null });
  expect(taken.body.error.code).toBe('name_taken');
  expect((await owner.delete(`/api/v1/branches/${branches[0]!.id}`)).body.error.code).toBe('in_use');
  await owner.post('/api/v1/branches').send({ name: 'Eldoret' }).expect(204);
  const added = ((await get('/organisation')) as Organisation).branches.find((b) => b.name === 'Eldoret')!;
  await owner.delete(`/api/v1/branches/${added.id}`).expect(204);
  expect(((await get('/organisation')) as Organisation).branches.map((b) => b.name)).not.toContain('Eldoret');
});

it('adds Kenya’s holidays once', async () => {
  const add = () => owner.post('/api/v1/holidays/kenya').send({ year: 2040 }).expect(200);
  expect((await add()).body.added).toBe(10);
  expect((await add()).body.added).toBe(0);
});

it('lets only those with the setting change the organisation', async () => {
  await employee.post('/api/v1/branches').send({ name: 'Mine' }).expect(403);
  await employee.get('/api/v1/organisation').expect(200);
});
