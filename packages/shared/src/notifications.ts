import { z } from 'zod';

export const emailSettingsInput = z.object({ emailUpdates: z.boolean() });

export interface NotificationView {
  id: string;
  text: string;
  path: string;
  read: boolean;
  at: string;
}
