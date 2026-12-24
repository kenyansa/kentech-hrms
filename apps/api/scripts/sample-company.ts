// Adds a made-up company of 200 people, for trying things out. Never on a live system: everyone
// who reads this file knows the password.
import { isProduction } from '../src/config.ts';
import { db, findLogin } from '../src/lib/db.ts';
import { loadSampleCompany, SAMPLE_PASSWORD } from './sample.ts';

if (isProduction) throw new Error('The sample company is for development only');
// Another domain adds another company, which the browser tests use to get a fresh one.
const domain = process.argv[2] ?? 'baobab.example';
if (await findLogin(`owner@${domain}`)) {
  console.log(`The sample company is already here. Sign in as owner@${domain} with "${SAMPLE_PASSWORD}".`);
} else {
  const { logins } = await loadSampleCompany({ domain });
  console.log(`Added Baobab Traders, with 200 people. The password for each login is "${SAMPLE_PASSWORD}".`);
  for (const { email, role } of logins) console.log(`  ${email}  (${role})`);
}
await db.$disconnect();
