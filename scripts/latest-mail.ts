// Shows the newest email saved in development.
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const folder = new URL('../var/mail/', import.meta.url);
const newest = existsSync(folder) ? readdirSync(folder).sort().at(-1) : undefined;
console.log(newest ? readFileSync(new URL(newest, folder), 'utf8') : 'No email has been sent yet.');
