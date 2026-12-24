import { createHash, randomBytes } from 'node:crypto';

export const newToken = () => randomBytes(32).toString('base64url');

/** Only hashes are stored, so a leaked database cannot be used to sign in or open links. */
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
