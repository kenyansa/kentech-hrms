import { allowedTotal, formatMoney } from '@hrms/shared';
import { ApiError } from '../../lib/errors.ts';
import type { Kind } from '../approvals/kinds.ts';
import { loadClaim, lockClaims, maySetAmounts } from './service.ts';

/** What the approval system needs to know about claims. */
export const claimApproval: Kind = {
  path: (id) => `/app/claims/${id}`,

  async summaries(tx, subjectIds) {
    const claims = await tx.claim.findMany({ where: { id: { in: subjectIds } }, include: { company: true } });
    return new Map(claims.map((c) => [c.id, `${c.title}, ${formatMoney(c.total, c.company.currency)}`]));
  },

  // The lines, with their receipts, come from the claim itself.
  async details({ tx, me }, subjectId) {
    const claim = await tx.claim.findUniqueOrThrow({ where: { id: subjectId } });
    return [
      { label: 'Claim', to: claim.title },
      { label: 'What it was for', to: claim.purpose },
      ...(claim.client ? [{ label: 'Client or project', to: claim.client }] : []),
      { label: 'Total', to: formatMoney(claim.total, me.company.currency) },
    ];
  },

  /** Lowers lines if asked, and wants a reason for anything still over its limit. */
  async reviewed({ tx, me, audit }, subjectId, { cuts, comment }) {
    await lockClaims(tx, [subjectId]);
    if (cuts.length > 0 && !maySetAmounts(me)) throw new ApiError(403, 'forbidden');
    const { lines } = await loadClaim(tx, subjectId);
    for (const cut of cuts) {
      const line = lines.find((l) => l.id === cut.lineId);
      if (!line) throw new ApiError(404, 'not_found');
      if (cut.amount >= line.amount) throw new ApiError(400, 'cut_too_high');
      await tx.claimLine.update({ where: { id: line.id }, data: { approvedAmount: cut.amount, cutReason: cut.reason } });
      await audit({
        action: 'claim.line_cut',
        entity: 'claim',
        entityId: subjectId,
        before: { amount: line.approvedAmount ?? line.amount },
        after: { amount: cut.amount, reason: cut.reason },
      });
    }
    const now = (await loadClaim(tx, subjectId)).lines;
    if (allowedTotal(now) === 0) throw new ApiError(409, 'nothing_left');
    const stillOver = now.some((line) => line.flags.includes('over_limit') && line.approvedAmount === null);
    if (stillOver && comment.length < 3) throw new ApiError(400, 'limit_reason', 'comment');
  },

  async approved({ tx }, subjectId) {
    const claim = await loadClaim(tx, subjectId);
    if (claim.state !== 'submitted') throw new ApiError(409, 'claim_changed');
    await tx.claim.update({
      where: { id: subjectId },
      data: { state: 'approved', approvedTotal: allowedTotal(claim.lines), approvedAt: new Date() },
    });
  },

  async stopped({ tx }, subjectId, state) {
    await tx.claim.update({ where: { id: subjectId }, data: { state } });
  },
};
