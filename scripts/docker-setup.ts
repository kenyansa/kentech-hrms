// Writes .env.docker, with new passwords and a new encryption key. For your own computer:
//   npm run docker:setup
// For a server that people reach by a domain name:
//   npm run docker:setup -- hr.example.com
import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';

const file = new URL('../.env.docker', import.meta.url);
const domain = process.argv[2];

if (domain && !/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(domain)) {
  throw new Error('Give only the domain name, such as hr.example.com');
}
if (existsSync(file)) {
  // Never replaced: the database keeps the old passwords, and the old key is what opens its data.
  console.log('.env.docker is already here, so nothing changed.');
  process.exit();
}

const password = () => randomBytes(24).toString('hex');
const place = domain
  ? `NODE_ENV=production
SITE_ADDRESS=${domain}
WEB_ORIGIN=https://${domain}
HTTP_PORT=80
HTTPS_PORT=443
COMPOSE_PROFILES=

# Your email provider. The app does not start until these are filled in.
SMTP_HOST=
SMTP_PORT=465
SMTP_USER=
SMTP_PASSWORD=
MAIL_FROM=`
  : `NODE_ENV=development
SITE_ADDRESS=:80
WEB_ORIGIN=http://localhost:8080
HTTP_PORT=127.0.0.1:8080
HTTPS_PORT=127.0.0.1:8443
COMPOSE_PROFILES=mail

# Emails are caught and shown at http://localhost:8025.
SMTP_HOST=mail
SMTP_PORT=1025
SMTP_USER=
SMTP_PASSWORD=
MAIL_FROM=hrms@localhost.test`;

writeFileSync(
  file,
  `# Never commit this file.
${place}

DB_ADMIN_PASSWORD=${password()}
DB_OWNER_PASSWORD=${password()}
DB_APP_PASSWORD=${password()}

# Keep a copy somewhere safe, apart from the backups. Without it, encrypted data cannot be read.
ENCRYPTION_KEY=${randomBytes(32).toString('base64')}
`,
  { mode: 0o600, flag: 'wx' },
);
console.log(
  domain
    ? 'Created .env.docker. Fill in your email provider in it, then run: npm run docker'
    : 'Created .env.docker. Next: npm run docker, then open http://localhost:8080',
);
