import { randomUUID } from 'node:crypto';
import {
  addDays,
  type BuilderSetup,
  type Cell,
  type ClaimSetup,
  NO_FILTERS,
  periodDates,
  type ReportDefinition,
  type ReportExport,
  type ReportLibrary,
  type ReportResult,
} from '@hrms/shared';
import ExcelJS from 'exceljs';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runExports } from '../src/modules/reports/exports.ts';
import { STANDARD_REPORTS } from '../src/modules/reports/standard.ts';
import { addEmployee, addStaff, admin, type Client, forgetAttempts, resetDb, roleId, signUpOwner, TODAY } from './helpers.ts';

type Staff = Awaited<ReturnType<typeof addStaff>>;
let owner: Client;
let hr: Staff;
let finance: Staff;
let manager: Staff;
let mercy: Staff;
let sales: string;
let companyId: string;

const lastMonth = periodDates({ name: 'last_month' }, TODAY) as { from: string; to: string };

beforeAll(async () => {
  await resetDb();
  owner = (await signUpOwner('Alpha', 'owner@alpha.example')).client;
  hr = await addStaff(owner, 'hr_admin', 'Hawa');
  finance = await addStaff(owner, 'finance', 'Femi');
  manager = await addStaff(owner, 'manager', 'Musa');
  sales = await department('Sales', 3);
  mercy = await addStaff(owner, 'employee', 'Mercy', { managerId: manager.employeeId, departmentId: sales });
  await addEmployee(owner, { legalName: '=1+1 Mũthoni', departmentId: sales, managerId: manager.employeeId });
  companyId = (await admin.company.findFirstOrThrow()).id;

  // Claims with uneven cents, for people inside and outside the manager's team.
  const { body } = await owner.get('/api/v1/claims/setup').expect(200);
  const { categories } = body as ClaimSetup;
  let n = 0;
  for (const [who, amounts] of [[mercy, [123_45, 999_99, 5_01]], [hr, [777_77]], [manager, [10]]] as const) {
    const user = await admin.employee.findUniqueOrThrow({ where: { id: who.employeeId } });
    const total = amounts.reduce((a: number, b: number) => a + b, 0);
    const claim = await admin.claim.create({
      data: { companyId, employeeId: who.employeeId, title: `Trip of ${user.legalName}`, purpose: 'Sales', state: 'approved', total, approvedTotal: total, submittedAt: new Date(), approvedAt: new Date(), createdById: who.id },
    });
    for (const amount of amounts) {
      await admin.claimLine.create({
        data: { companyId, claimId: claim.id, categoryId: categories[n++ % 3]!.id, date: new Date(TODAY), amount, description: 'Bus' },
      });
    }
  }
});
beforeEach(() => forgetAttempts());
afterAll(() => admin.$disconnect());

async function department(name: string, approvedHeadcount: number | null) {
  await owner.post('/api/v1/departments').send({ name, parentId: '', approvedHeadcount }).expect(204);
  return (await admin.department.findFirstOrThrow({ where: { name } })).id;
}
const standard = (key: string, more: object = {}) => ({ report: { kind: 'standard', key }, ...more });
const custom = (definition: Partial<ReportDefinition>, more: object = {}) => ({
  report: {
    kind: 'custom',
    name: 'Mine',
    definition: { dataset: 'employees', columns: ['employee'], period: { name: 'today' }, filters: NO_FILTERS, ...definition },
  },
  ...more,
});
const run = (client: Client, body: object) => client.post('/api/v1/reports/run').send({ pageSize: 100, ...body });
const result = async (client: Client, body: object) => (await run(client, body).expect(200)).body as ReportResult;
const column = (r: ReportResult, key: string): Cell[] => {
  const i = r.columns.findIndex((c) => c.key === key);
  return r.rows.map((row) => row.cells[i]!);
};
async function file(client: Client, body: object) {
  const { body: made } = await client.post('/api/v1/reports/exports').send(body).expect(200);
  const reply = await client.get(`/api/v1/reports/exports/${made.id}/file`).responseType('blob').expect(200);
  return reply.body as Buffer;
}
async function sheets(body: Buffer) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(body as unknown as ExcelJS.Buffer);
  return book;
}
async function pdfText(body: Buffer) {
  const doc = await getDocument({ data: new Uint8Array(body), verbosity: 0 }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const { items } = await (await doc.getPage(i)).getTextContent();
    pages.push(items.map((item) => ('str' in item ? item.str : '')).join(''));
  }
  return pages;
}

describe('the same report everywhere', () => {
  it('has the same totals on screen, in Excel and in PDF', async () => {
    const body = custom({ dataset: 'claim_lines', columns: ['employee', 'category', 'amount', 'allowed'], dateField: 'submittedOn', period: { name: 'today' }, groupBy: 'employee' });
    const screen = await result(finance.client, body);
    const expected = 123_45 + 999_99 + 5_01 + 777_77 + 10;
    expect(screen.totals).toEqual([null, null, expected, expected]);
    expect(screen.groups.reduce((sum, g) => sum + (g.totals[2] as number), 0)).toBe(expected);

    const book = await sheets(await file(finance.client, { ...body, format: 'xlsx' }));
    const sheet = book.getWorksheet('Report')!;
    const amounts = sheet.getColumn(3).values.filter((v) => typeof v === 'number');
    expect(Math.round(amounts.at(-1)! * 100)).toBe(expected);
    expect(Math.round(amounts.slice(0, -1).reduce((a, b) => a + b, 0) * 100)).toBe(expected);
    expect(Math.round((book.getWorksheet('Groups')!.getColumn(3).values.at(-1) as number) * 100)).toBe(expected);
    expect(sheet.getRow(1).getCell(3).value).toBe('Claimed (KES)');
    expect(sheet.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
    expect(sheet.autoFilter).toBeTruthy();

    const [page] = await pdfText(await file(finance.client, { ...body, format: 'pdf' }));
    expect(page).toContain('1,906.32');
    expect(page).toContain('Alpha');
    expect(page).toContain('Generated by Femi');
    expect(page).toContain('Page 1 of 1');
  });

  it('keeps formulas as text, and draws every letter of a name', async () => {
    const screen = await result(hr.client, standard('employees'));
    expect(column(screen, 'employee')).toContain('=1+1 Mũthoni');
    const book = await sheets(await file(hr.client, standard('employees', { format: 'xlsx' })));
    const sheet = book.getWorksheet('Report')!;
    const cell = sheet.getColumn(2).values.indexOf('=1+1 Mũthoni');
    expect(cell).toBeGreaterThan(0);
    expect(sheet.getRow(cell).getCell(2).type).toBe(ExcelJS.ValueType.String);
    expect(sheet.getRow(cell).getCell(9).value).toEqual(new Date('2024-01-15'));
    expect((await pdfText(await file(hr.client, standard('employees', { format: 'pdf' })))).join()).toContain('Mũthoni');
  });

  it('lists the filters in words', async () => {
    const more = { filters: { ...NO_FILTERS, departmentIds: [sales] } };
    const screen = await result(hr.client, standard('employees', more));
    expect(screen.total).toBe(2);
    expect(screen.notes).toContainEqual({ label: 'Department', value: 'Sales' });
    const about = (await sheets(await file(hr.client, standard('employees', { ...more, format: 'xlsx' })))).getWorksheet('About this report')!;
    expect(about.getColumn(2).values).toContain('Sales');
  });
});

describe('who sees what', () => {
  it('shows a manager only their team, on screen and in files', async () => {
    const { standard: offered } = (await manager.client.get('/api/v1/reports').expect(200)).body as ReportLibrary;
    expect(offered.map((r) => r.key)).toContain('leave_balances');
    expect(offered.map((r) => r.key)).not.toContain('documents_missing');
    expect(offered.map((r) => r.key)).not.toContain('audit');
    for (const { key, definition } of STANDARD_REPORTS.filter((r) => offered.some((o) => o.key === r.key))) {
      const { rows, groups, totals } = await result(manager.client, standard(key, { period: { name: 'this_year' } }));
      const text = JSON.stringify([rows, groups]);
      for (const other of ['Hawa', 'Femi']) expect(text, key).not.toContain(other);
      if (definition.dataset === 'claims') expect(totals.at(-1)).toBe(123_45 + 999_99 + 5_01);
    }
    const balances = await result(manager.client, standard('leave_balances'));
    expect(new Set(column(balances, 'employee'))).toEqual(new Set(['Mercy', '=1+1 Mũthoni']));
    // The approved number is about the whole department, so it says nothing about part of it.
    expect((await result(manager.client, standard('headcount_department'))).rows[0]!.cells).toEqual(['Sales', 2, null, null]);
    const book = await sheets(await file(manager.client, standard('leave_balances', { format: 'xlsx' })));
    expect(JSON.stringify(book.model.sheets)).not.toContain('Hawa');
    // Asking by filter does not widen it.
    const asked = standard('employees', { filters: { ...NO_FILTERS, managerIds: [hr.employeeId] } });
    expect((await result(manager.client, asked)).total).toBe(0);
  });

  it('refuses people without the permission for reports or for the data', async () => {
    expect((await run(mercy.client, standard('employees'))).status).toBe(403);
    expect((await run(manager.client, standard('audit'))).status).toBe(403);
    expect((await run(manager.client, custom({}))).status).toBe(403);
    expect((await run(hr.client, standard('claims_to_pay'))).status).toBe(403);
    expect((await run(finance.client, standard('leave_balances'))).status).toBe(403);
    const own = await owner.post('/api/v1/reports/exports').send(standard('audit', { format: 'xlsx' })).expect(200);
    await hr.client.get(`/api/v1/reports/exports/${own.body.id}/file`).expect(404);
  });

  it('masks private details on screen, gives them whole in a logged file, and never lets them be searched', async () => {
    await owner.put(`/api/v1/employees/${mercy.employeeId}/sensitive`).send({ nationalId: '12345678', kraPin: 'A001234567Z', nssfNumber: '', shaNumber: '', payment: null }).expect(204);
    const body = custom({ columns: ['employee', 'nationalId'], conditions: [{ field: 'employee', kind: 'is', value: 'mercy' }] });
    expect((await result(hr.client, body)).rows[0]!.cells).toEqual(['Mercy', '••••678']);
    const book = await sheets(await file(hr.client, { ...body, format: 'xlsx' }));
    expect(book.getWorksheet('Report')!.getColumn(2).values).toContain('12345678');
    const entry = await admin.auditLog.findFirstOrThrow({ where: { action: 'report.exported' }, orderBy: { createdAt: 'desc' } });
    expect(entry.after).toMatchObject({ privateDetails: true, rows: 1 });
    for (const more of [
      { conditions: [{ field: 'nationalId', kind: 'contains' as const, value: '1' }] },
      { sort: { field: 'nationalId', down: false } },
      { columns: ['nothing'] },
      { columns: ['employee', 'employee'] },
      { dateField: 'employee' },
    ]) {
      expect((await run(hr.client, custom({ columns: ['employee', 'nationalId'], ...more }))).body.error.code).toBe('report_fields');
    }
  });

  it('shares the definition of a report and not its data', async () => {
    const definition = custom({ columns: ['employee', 'phone'], sort: { field: 'employee', down: false } }).report.definition;
    const input = { name: 'Phones', definition, roleIds: [await roleId(owner, 'manager')] };
    const { body } = await hr.client.post('/api/v1/reports/saved').send(input).expect(200);
    expect((await hr.client.post('/api/v1/reports/saved').send(input)).body.error.code).toBe('name_taken');
    const { saved } = (await manager.client.get('/api/v1/reports').expect(200)).body as ReportLibrary;
    expect(saved).toMatchObject([{ name: 'Phones', owner: 'Hawa', isMine: false, roleIds: [] }]);
    const shared = await result(manager.client, { report: { kind: 'saved', id: body.id } });
    expect(shared.hidden).toEqual(['Personal phone']);
    expect(column(shared, 'employee')).toEqual(['=1+1 Mũthoni', 'Mercy']);
    expect((await run(finance.client, { report: { kind: 'saved', id: body.id } })).status).toBe(404);
    await finance.client.put(`/api/v1/reports/saved/${body.id}`).send(input).expect(404);
    await hr.client.delete(`/api/v1/reports/saved/${body.id}`).expect(204);
    expect((await run(manager.client, { report: { kind: 'saved', id: body.id } })).status).toBe(404);
  });

  it('offers only what someone may build from', async () => {
    const keys = async (client: Client) => ((await client.get('/api/v1/reports/fields').expect(200)).body as BuilderSetup).datasets.map((d) => d.key);
    expect(await keys(finance.client)).toEqual(['employees', 'departments', 'branches', 'claims', 'claim_lines', 'payments', 'pay_inputs']);
    expect(await keys(hr.client)).not.toContain('claims');
  });
});

describe('what the reports say', () => {
  it('runs every standard report for the owner', async () => {
    for (const { key } of STANDARD_REPORTS) {
      const { rows, columns } = await result(owner, standard(key));
      for (const row of rows) expect(row.cells).toHaveLength(columns.length);
    }
  });

  it('uses the department and status of the report’s date', async () => {
    const ops = await department('Operations', null);
    const mover = await addEmployee(owner, { legalName: 'Mover', departmentId: sales });
    await owner
      .post(`/api/v1/employees/${mover}/job`)
      .send({ branchId: '', departmentId: ops, jobTitleId: '', managerId: '', effectiveDate: lastMonth.from, reason: 'Moved' })
      .expect(204);
    const where = async (to: string) => {
      const definition = custom({ columns: ['employee', 'department'], conditions: [{ field: 'employee', kind: 'is', value: 'Mover' }] });
      const { rows } = await result(hr.client, { ...definition, period: { name: 'custom', from: '2024-01-01', to } });
      return rows[0]?.cells[1];
    };
    expect(await where(addDays(lastMonth.from, -1))).toBe('Sales');
    expect(await where(lastMonth.from)).toBe('Operations');
    expect(await where('2024-01-14')).toBeUndefined();
  });

  it('works out turnover from the average of the first and last day', async () => {
    const place = await department('Turning', null);
    const [gone] = [await addEmployee(owner, { legalName: 'Gone', departmentId: place }), await addEmployee(owner, { legalName: 'Stays', departmentId: place })];
    await addEmployee(owner, { legalName: 'New', departmentId: place, startDate: addDays(lastMonth.from, 2) });
    const status = { leavingReason: 'resignation', leavingNotes: '', newManagerId: '', reason: 'Left' };
    for (const [to, day] of [['notice', 1], ['exited', 5]] as const) {
      await owner
        .post(`/api/v1/employees/${gone}/status`)
        .send({ status: to, effectiveDate: addDays(lastMonth.from, day), lastDay: addDays(lastMonth.from, 5), ...status })
        .expect(204);
    }
    const report = await result(hr.client, standard('turnover', { period: { name: 'last_month' } }));
    // Two at the start and two at the end, and one left: 50%.
    expect(report.rows.find((r) => r.cells[0] === 'Turning')!.cells).toEqual(['Turning', 2, 1, 1, 2, 5000]);
    const [, opening, , left, closing, turnover] = report.totals as number[];
    expect(turnover).toBe(Math.round((left! / ((opening! + closing!) / 2)) * 10_000));
    const leavers = await result(hr.client, standard('leavers', { period: { name: 'last_month' } }));
    expect(column(leavers, 'employee')).toEqual(['Gone']);
    expect(column(leavers, 'leavingReason')).toEqual(['Resignation']);
  });

  it('counts only the days inside the period, and the half-pay ones', async () => {
    const type = await admin.leaveType.findFirstOrThrow({ where: { name: 'Sick leave' } });
    // Seven days at full pay and three at half pay. Every working day falls in last month but the first.
    const monday = [...Array(7).keys()].map((i) => addDays(lastMonth.from, i)).find((d) => new Date(d).getUTCDay() === 1)!;
    const { body } = await hr.client
      .post(`/api/v1/employees/${mercy.employeeId}/leave/requests`)
      .set('Idempotency-Key', randomUUID())
      .send({ typeId: type.id, startsOn: monday, endsOn: addDays(monday, 11), half: '', reason: 'Called in' })
      .expect(200);
    const { days } = await admin.leaveRequest.findUniqueOrThrow({ where: { id: body.id } });
    const inputs = async (from: string, to: string) => {
      const r = await result(hr.client, standard('pay_inputs', { period: { name: 'custom', from, to } }));
      const i = column(r, 'employee').indexOf('Mercy');
      return [column(r, 'partPaid')[i], column(r, 'deduct')[i]];
    };
    expect(await inputs(lastMonth.from, lastMonth.to)).toEqual([days - 700, (days - 700) / 2]);
    // The second week alone still knows about the full-pay days of the first.
    expect(await inputs(addDays(monday, 7), addDays(monday, 13))).toEqual([days - 700, (days - 700) / 2]);
    const taken = async (from: string, to: string) =>
      (await result(hr.client, standard('leave_taken', { period: { name: 'custom', from, to } }))).totals.at(-1);
    const week1 = (await taken(monday, addDays(monday, 6))) as number;
    const week2 = (await taken(addDays(monday, 7), addDays(monday, 13))) as number;
    expect(week1 + week2).toBe(days);
    expect(week1).toBeGreaterThan(0);
  });
});

it('makes large reports in the background and says when they are ready', async () => {
  const typeId = (await admin.leaveType.findFirstOrThrow()).id;
  await admin.leaveLedger.createMany({
    data: Array.from({ length: 5001 }, (_, i) => ({ companyId, employeeId: mercy.employeeId, typeId, kind: 'accrual' as const, days: 1, date: new Date(TODAY), item: `test:${i}` })),
  });
  const body = standard('leave_ledger', { period: { name: 'today' } });
  expect((await hr.client.post('/api/v1/reports/exports').send({ ...body, format: 'pdf' })).body.error.code).toBe('pdf_too_long');
  const { body: made } = await hr.client.post('/api/v1/reports/exports').send({ ...body, format: 'xlsx' }).expect(200);
  expect(made.state).toBe('waiting');
  await hr.client.get(`/api/v1/reports/exports/${made.id}/file`).expect(404);
  // Two workers at once make it only once.
  await Promise.all([runExports(), runExports()]);
  const { items } = (await hr.client.get('/api/v1/reports/exports').expect(200)).body as { items: ReportExport[] };
  expect(items[0]).toMatchObject({ id: made.id, state: 'ready' });
  expect(await admin.reportRun.findUniqueOrThrow({ where: { id: made.id } })).toMatchObject({ attempts: 1 });
  const reply = await hr.client.get(`/api/v1/reports/exports/${made.id}/file`).responseType('blob').expect(200);
  expect((await sheets(reply.body)).getWorksheet('Report')!.rowCount).toBeGreaterThan(5001);
  expect(await admin.notification.count({ where: { userId: hr.id, text: { contains: 'is ready' } } })).toBe(1);
});
