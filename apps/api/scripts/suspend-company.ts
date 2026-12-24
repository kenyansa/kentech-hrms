// Shuts a company out, or lets it back in. Its data stays as it is.
//   suspend-company.ts owner@example.com          everyone in the company is signed out at once
//   suspend-company.ts owner@example.com --resume
import { recordChange } from '../src/lib/audit.ts';
import { db, findLogin, withCompany } from '../src/lib/db.ts';

const [email, option] = process.argv.slice(2);
if (!email || (option !== undefined && option !== '--resume')) throw new Error('Give the email of someone in the company, and --resume to let it back in');
const login = await findLogin(email.toLowerCase());
if (!login) throw new Error('Nobody signs in with that email');
const suspend = option === undefined;

const name = await withCompany(login.companyId, async (tx) => {
  const { companyId } = login;
  const company = await tx.company.findUniqueOrThrow({ where: { id: companyId } });
  if ((company.suspendedAt !== null) === suspend) throw new Error(`${company.name} is already ${suspend ? 'suspended' : 'open'}`);
  await tx.company.update({ where: { id: companyId }, data: { suspendedAt: suspend ? new Date() : null } });
  if (suspend) await tx.session.deleteMany();
  // No actor: this is done on the server, by whoever runs the system.
  const action = suspend ? 'company.suspended' : 'company.resumed';
  await recordChange(tx, { companyId, actorId: null }, { action, entity: 'company', entityId: companyId });
  return company.name;
});
console.log(`${name} is ${suspend ? 'suspended' : 'open again'}.`);
await db.$disconnect();
