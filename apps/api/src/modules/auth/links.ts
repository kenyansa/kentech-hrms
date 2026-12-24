import type { LinkKind } from '../../generated/prisma/client.ts';
import { config } from '../../config.ts';
import { findEmailLink, type Tx, withCompany } from '../../lib/db.ts';
import { ApiError } from '../../lib/errors.ts';
import { hashToken, newToken } from '../../lib/tokens.ts';
import { isShutOut, withAccess } from './session.ts';

const HOUR = 60 * 60 * 1000;
const LIFETIME: Record<LinkKind, number> = { verify: 24 * HOUR, invite: 72 * HOUR, reset: HOUR };
const PAGE: Record<LinkKind, string> = {
  verify: '/verify-email',
  invite: '/accept-invitation',
  reset: '/reset-password',
};

/** Creates a link that works once, and returns its address. */
export async function newLink(tx: Tx, user: { id: string; companyId: string }, kind: LinkKind) {
  const token = newToken();
  await tx.emailLink.create({
    data: {
      companyId: user.companyId,
      userId: user.id,
      kind,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + LIFETIME[kind]),
    },
  });
  // After "#", the token never reaches server logs or other sites.
  return new URL(`${PAGE[kind]}#${token}`, config.WEB_ORIGIN).href;
}

/** Runs `work` in the company the link belongs to. Fails if the link is used up, late or of another kind. */
export async function withLink<T>(
  token: string,
  kinds: LinkKind[],
  work: (tx: Tx, link: Awaited<ReturnType<typeof loadLink>>) => Promise<T>,
) {
  const found = await findEmailLink(hashToken(token));
  if (!found) throw new ApiError(410, 'link_expired');
  return withCompany(found.companyId, async (tx) => work(tx, await loadLink(tx, found.linkId, kinds)));
}

async function loadLink(tx: Tx, id: string, kinds: LinkKind[]) {
  const link = await tx.emailLink.findUnique({ where: { id }, include: { user: { include: withAccess } } });
  if (!link || !kinds.includes(link.kind) || isShutOut(link.user)) {
    throw new ApiError(410, 'link_expired');
  }
  return link;
}

/** Uses up a link. Only one request can delete it, so it cannot be used twice at once. */
export async function useLink(tx: Tx, id: string) {
  const { count } = await tx.emailLink.deleteMany({ where: { id, expiresAt: { gt: new Date() } } });
  if (count === 0) throw new ApiError(410, 'link_expired');
}
