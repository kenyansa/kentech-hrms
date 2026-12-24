import { z } from 'zod';

// Zod otherwise tries to compile its checks from text, which the content security policy blocks and
// reports. Imported before everything else, because it looks as soon as a rule is used.
z.config({ jitless: true });
