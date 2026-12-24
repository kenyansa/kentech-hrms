import { createApp } from './app.ts';
import { config } from './config.ts';
import { db } from './lib/db.ts';
import { backgroundDone } from './lib/email.ts';

const server = createApp().listen(config.PORT, () => {
  console.log(`API listening on http://localhost:${config.PORT}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.close(async () => {
      await backgroundDone();
      await db.$disconnect();
      process.exit(0);
    });
  });
}
