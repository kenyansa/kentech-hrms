import { randomUUID } from 'node:crypto';
import { addDays, BUILT_IN_ROLE_DETAILS, BUILT_IN_ROLES, type BuiltInRole, kenyanHolidays, todayIn } from '@hrms/shared';
import type { Employee, Prisma } from '../src/generated/prisma/client.ts';
import { fromDate, toDate } from '../src/lib/dates.ts';
import { type Tx, withCompany } from '../src/lib/db.ts';
import { hashPassword } from '../src/modules/auth/accounts.ts';
import { countDays } from '../src/modules/leave/rules.ts';
import { settleLeave } from '../src/modules/leave/service.ts';
import { giveStartingSetup } from '../src/modules/organisation/setup.ts';
import { firstEntries } from '../src/modules/people/job.ts';

// A made-up company, the same every time apart from its IDs and dates.

/** It writes years of records at once, which a busy computer takes a while over. */
const PATIENT = { timeout: 120_000 };

const FIRST = 'Achieng Akinyi Amina Asha Baraka Chebet Daudi Esther Faith Farah Grace Hassan Imani Jabali Jelani Kamau Kiprono Lilian Makena Mercy Mumbi Musa Mwende Nafula Naliaka Neema Njeri Nyambura Omar Otieno Peter Rehema Ruth Salim Samuel Tabitha Wairimu Wanjiku Yusuf Zawadi'.split(' ');
const LAST = 'Abdi Barasa Chepkoech Gathoni Hussein Juma Karanja Kariuki Kibet Kilonzo Kimani Koech Langat Macharia Maina Mbugua Muli Muthoni Mutiso Mutua Mwangi Ndungu Njoroge Nyongesa Ochieng Odhiambo Okoth Omondi Onyango Rotich Ruto Simiyu Wafula Wambua Waweru'.split(' ');

/** Department, the one above it, approved headcount, and the job titles of its people. */
const DEPARTMENTS = [
  ['Operations', null, 95, ['Operations officer', 'Driver', 'Store keeper']],
  ['Logistics', 'Operations', 45, ['Driver', 'Dispatcher']],
  ['Warehouse', 'Operations', 35, ['Store keeper', 'Loader']],
  ['Sales', null, 50, ['Sales representative', 'Account manager']],
  ['Field sales', 'Sales', 30, ['Sales representative']],
  ['Finance', null, 28, ['Accountant', 'Accounts clerk']],
  ['People', null, 24, ['HR officer']],
  ['Technology', null, 30, ['Software developer', 'Support technician']],
] as const;
const BRANCHES = ['Nairobi', 'Mombasa', 'Kisumu'];

export const SAMPLE_PASSWORD = 'baobab shade river';

/** What everyone had left three months ago, and leave for some of them around today. */
async function addLeave(tx: Tx, companyId: string, people: Employee[], today: string) {
  const { id: typeId, policies } = await tx.leaveType.findFirstOrThrow({ where: { law: 'annual' }, include: { policies: true } });
  const policyId = policies[0]!.id;
  const admin = await tx.user.findFirstOrThrow({ where: { email: { startsWith: 'hr@' } } });
  const holidays = new Set((await tx.holiday.findMany()).map((h) => fromDate(h.date)));
  const from = addDays(today, -90);
  const ledger: Prisma.LeaveLedgerCreateManyInput[] = [];
  const requests: Prisma.LeaveRequestCreateManyInput[] = [];
  const years: Prisma.LeaveRequestYearCreateManyInput[] = [];
  for (const [i, { id: employeeId }] of people.entries()) {
    const shared = { companyId, employeeId, typeId, createdById: admin.id };
    ledger.push({ ...shared, kind: 'opening', item: 'opening', days: 400 + ((i * 50) % 900), date: toDate(from), reason: 'From the old system' });
    // The people with logins start with a clean calendar.
    if (i < 20 || i % 6 !== 0) continue;
    const startsOn = addDays(today, ((i * 7) % 45) - 12);
    const asked = { startsOn, endsOn: addDays(startsOn, 1 + (i % 9)), half: null };
    const portions = countDays(asked, 'working_days', { workDays: [1, 2, 3, 4, 5], holidays }, 1);
    if (portions.length === 0) continue;
    const id = randomUUID();
    requests.push({
      id,
      companyId,
      employeeId,
      typeId,
      policyId,
      startsOn: toDate(startsOn),
      endsOn: toDate(asked.endsOn),
      days: portions.reduce((sum, p) => sum + p.days, 0),
      state: 'approved',
      requestedById: admin.id,
    });
    for (const { yearStart, date, days } of portions) {
      years.push({ companyId, requestId: id, yearStart: toDate(yearStart), date: toDate(date), days });
      ledger.push({ ...shared, kind: 'taken', item: `taken:${id}:${yearStart}`, days: -days, date: toDate(date), policyId });
    }
  }
  await tx.leaveRequest.createMany({ data: requests });
  await tx.leaveRequestYear.createMany({ data: years });
  await tx.leaveLedger.createMany({ data: ledger });
}

/** Claims for some people, most of them paid. Those that wait for a decision are left to whoever tries the app. */
async function addClaims(tx: Tx, companyId: string, people: Employee[], today: string) {
  const categories = await tx.expenseCategory.findMany({ orderBy: { position: 'asc' } });
  const finance = await tx.user.findFirstOrThrow({ where: { email: { startsWith: 'finance@' } } });
  const claimants = people.filter((_, i) => i >= 20 && i % 5 === 0);
  const batch = await tx.paymentBatch.create({ data: { companyId, createdById: finance.id } });
  for (const [i, { id: employeeId }] of claimants.entries()) {
    const sent = toDate(addDays(today, -(i % 40) - 1));
    const lines = Array.from({ length: 1 + (i % 3) }, (_, n) => ({
      companyId,
      categoryId: categories[(i + n) % categories.length]!.id,
      date: toDate(addDays(today, -(i % 40) - 3 - n)),
      amount: 45_000 + ((i * 7 + n * 13) % 40) * 5_000,
      description: ['Fuel to the client', 'Taxi from the airport', 'Lunch with the client'][n]!,
      noReceipt: 'Receipt kept by the driver',
      flags: i % 7 === 0 && n === 0 ? ['over_limit'] : [],
    }));
    const total = lines.reduce((sum, line) => sum + line.amount, 0);
    const claim = await tx.claim.create({
      data: {
        companyId,
        employeeId,
        title: ['Trip to Mombasa', 'Client visit in Nakuru', 'Depot check in Kisumu'][i % 3]!,
        purpose: 'Sales visit',
        client: ['Acacia Foods', 'Tausi Hotels', null][i % 3],
        state: 'approved',
        total,
        approvedTotal: total,
        submittedAt: sent,
        approvedAt: sent,
        createdById: finance.id,
      },
    });
    await tx.claimLine.createMany({ data: lines.map((line) => ({ ...line, claimId: claim.id })) });
    if (i % 4 === 0) continue;
    const payment = await tx.payment.create({
      data: {
        companyId,
        batchId: batch.id,
        employeeId,
        amount: total,
        method: 'mpesa',
        reference: `SAMPLE${1000 + i}`,
        paidOn: toDate(today),
        recordedById: finance.id,
        recordedAt: new Date(),
      },
    });
    await tx.paymentClaim.create({ data: { companyId, paymentId: payment.id, claimId: claim.id, amount: total } });
    await tx.claim.update({ where: { id: claim.id }, data: { state: 'paid', paymentId: payment.id } });
  }
}

export async function loadSampleCompany({ domain = 'baobab.example', size = 200 } = {}) {
  const companyId = randomUUID();
  const passwordHash = await hashPassword(SAMPLE_PASSWORD);
  const today = todayIn('Africa/Nairobi');
  const logins: { email: string; role: BuiltInRole }[] = [];

  await withCompany(companyId, async (tx) => {
    await tx.company.create({ data: { id: companyId, name: 'Baobab Traders' } });
    const roles = await tx.role.createManyAndReturn({
      data: BUILT_IN_ROLES.map((builtIn) => ({ companyId, builtIn, name: BUILT_IN_ROLE_DETAILS[builtIn].name })),
    });
    const roleId = (builtIn: BuiltInRole) => roles.find((r) => r.builtIn === builtIn)!.id;
    await giveStartingSetup(tx, companyId, { hr: roleId('hr_admin'), finance: roleId('finance') });

    const branches = await tx.branch.createManyAndReturn({ data: BRANCHES.map((name) => ({ companyId, name })) });
    const departmentIds = new Map(DEPARTMENTS.map(([name]) => [name, randomUUID() as string]));
    await tx.department.createMany({
      data: DEPARTMENTS.map(([name, parent, approvedHeadcount]) => ({
        id: departmentIds.get(name)!,
        companyId,
        name,
        parentId: parent && departmentIds.get(parent)!,
        approvedHeadcount,
      })),
    });
    const titles = ['Managing director', 'Head of department', 'Team lead', ...DEPARTMENTS.flatMap(([, , , jobs]) => jobs)];
    const jobTitles = await tx.jobTitle.createManyAndReturn({
      data: [...new Set(titles)].map((name) => ({ companyId, name })),
    });
    const titleId = (name: string) => jobTitles.find((t) => t.name === name)!.id;
    const year = Number(today.slice(0, 4));
    await tx.holiday.createMany({
      data: [year, year + 1].flatMap(kenyanHolidays).map(({ name, date }) => ({ companyId, name, date: toDate(date) })),
    });

    // The director, then a head for each department, a lead for every nine others, then everyone else.
    const employees: Prisma.EmployeeCreateManyInput[] = [];
    const heads: string[] = [];
    const leads: string[][] = DEPARTMENTS.map(() => []);
    for (let i = 0; i < size; i++) {
      const id = randomUUID();
      const d = (i - 1) % DEPARTMENTS.length;
      const isHead = i > 0 && i <= DEPARTMENTS.length;
      const isLead = i > DEPARTMENTS.length && Math.floor((i - 1) / DEPARTMENTS.length) % 9 === 1;
      const [departmentName, , , jobs] = DEPARTMENTS[Math.max(d, 0)]!;
      const teamLeads = leads[Math.max(d, 0)]!;
      const legalName = `${FIRST[(i * 7) % FIRST.length]} ${LAST[(i * 11 + Math.floor(i / FIRST.length)) % LAST.length]}`;
      const startDate = addDays(today, -(200 + ((i * 97) % 2500)));
      const intern = i % 29 === 28;
      employees.push({
        id,
        companyId,
        staffNumber: `BT${String(i + 1).padStart(4, '0')}`,
        legalName,
        workEmail: `${legalName.toLowerCase().replace(' ', '.')}.${i + 1}@${domain}`,
        workPhone: `+254 700 ${String(100000 + i * 37).slice(0, 3)} ${String(100000 + i * 37).slice(3)}`,
        sex: i % 2 ? 'male' : 'female',
        nationality: 'Kenyan',
        dateOfBirth: toDate(`${1965 + ((i * 13) % 38)}-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`),
        status: i % 41 === 40 ? 'suspended' : i % 17 === 16 ? 'probation' : 'active',
        employmentType: intern ? 'intern' : i % 11 === 10 ? 'fixed_term' : 'permanent',
        startDate: toDate(startDate),
        leaveOpenFrom: toDate(startDate),
        probationEnd: i % 17 === 16 ? toDate(addDays(today, 40)) : null,
        contractEnd: i % 11 === 10 ? toDate(addDays(today, 200)) : null,
        branchId: branches[i % 5 < 3 ? 0 : (i % 5) - 2]!.id,
        departmentId: i === 0 ? null : departmentIds.get(departmentName)!,
        jobTitleId: titleId(i === 0 ? 'Managing director' : isHead ? 'Head of department' : isLead ? 'Team lead' : jobs[i % jobs.length]!),
        managerId: i === 0 ? null : isHead ? employees[0]!.id! : isLead ? heads[d]! : (teamLeads[i % (teamLeads.length || 1)] ?? heads[d]!),
      });
      if (isHead) heads.push(id);
      if (isLead) teamLeads.push(id);
    }

    // Logins for one person of each kind: the director, the heads of People, Finance and Logistics, and someone on that team.
    const inLogistics = 2 + DEPARTMENTS.length * 2;
    for (const [role, index] of [['owner', 0], ['hr_admin', 7], ['finance', 6], ['manager', 2], ['employee', inLogistics]] as const) {
      const employee = employees[index];
      if (!employee) continue;
      if (role === 'employee') employee.managerId = employees[2]!.id!;
      employee.status = 'active';
      employee.probationEnd = null;
      const email = `${role === 'hr_admin' ? 'hr' : role}@${domain}`;
      const user = await tx.user.create({
        data: { companyId, name: employee.legalName, email, passwordHash, emailVerifiedAt: new Date() },
      });
      employee.userId = user.id;
      await tx.userRole.createMany({
        data: [...new Set([role, 'employee'] as const)].map((r) => ({ companyId, userId: user.id, roleId: roleId(r) })),
      });
      logins.push({ email, role });
    }

    const saved = await tx.employee.createManyAndReturn({ data: employees });
    await tx.jobHistory.createMany({ data: saved.flatMap((employee) => firstEntries(employee, null)) });
    await addLeave(tx, companyId, saved, today);
    await addClaims(tx, companyId, saved, today);
  }, PATIENT);
  // As the nightly job leaves it. By itself, because the first time writes years of credits.
  await withCompany(companyId, async (tx) => {
    const people = await tx.employee.findMany({ select: { id: true } });
    const who = { company: { id: companyId }, today };
    await settleLeave(
      tx,
      who,
      people.map((e) => e.id),
    );
  }, PATIENT);
  return { companyId, logins };
}
