import { formatDays, hasBalance } from '@hrms/shared';
import type { HalfDay } from '../../generated/prisma/client.ts';
import { fromDate } from '../../lib/dates.ts';
import type { Tx } from '../../lib/db.ts';
import { ApiError } from '../../lib/errors.ts';
import type { Kind } from '../approvals/kinds.ts';
import { loadPeople, portionsOf, waiting } from './book.ts';
import { fromHundredths, mostFrom } from './rules.ts';
import { chargeLeave, enoughDays, readNote, settleOne } from './service.ts';
import { awayWith } from './views.ts';

const longDate = (date: Date) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(date);

export function datesOf(r: { startsOn: Date; endsOn: Date; half: HalfDay | null }) {
  const start = longDate(r.startsOn);
  if (r.half) return `${start}, ${r.half}`;
  return r.startsOn.getTime() === r.endsOn.getTime() ? start : `${start} to ${longDate(r.endsOn)}`;
}

const load = (tx: Tx, id: string) =>
  tx.leaveRequest.findUniqueOrThrow({ where: { id }, include: { years: true, type: true, policy: true } });

const daysOf = (r: { days: number }) => formatDays(fromHundredths(r.days));

/** What the approval system needs to know about leave. */
export const leaveApproval: Kind = {
  path: (id) => `/app/leave/requests/${id}`,

  async summaries(tx, subjectIds) {
    const requests = await tx.leaveRequest.findMany({
      where: { id: { in: subjectIds } },
      include: { type: true },
    });
    return new Map(requests.map((r) => [r.id, `${r.type.name}, ${datesOf(r)} (${daysOf(r)})`]));
  },

  async details({ tx, me }, subjectId) {
    const request = await load(tx, subjectId);
    const details = [
      { label: 'Leave', to: request.type.name },
      { label: 'Dates', to: datesOf(request) },
      { label: 'Length', to: daysOf(request) },
    ];
    if (request.state === 'pending' && hasBalance(request.policy.earned)) {
      const person = (await loadPeople(tx, me.company.id, [request.employeeId], me.today)).get(request.employeeId)!;
      const left = mostFrom(person.books.get(request.typeId)!, fromDate(request.startsOn), waiting(person, request.typeId));
      details.push({ label: 'Left after this', to: formatDays(fromHundredths(left)) });
    }
    const away = await awayWith(tx, request.employeeId, fromDate(request.startsOn), fromDate(request.endsOn));
    details.push({ label: 'Also away then', to: away.length > 0 ? away.join(', ') : 'Nobody in the team' });
    if (request.fileId) details.push({ label: 'Document', to: 'Attached. Only HR can open it.' });
    const note = readNote(request);
    if (note) details.push({ label: 'Message', to: note });
    return details;
  },

  /** Checked again, because the balance may have changed since it was asked for. */
  async approved(context, subjectId) {
    const { tx, me, audit } = context;
    const { employeeId } = await load(tx, subjectId);
    const person = await settleOne(tx, me, employeeId);
    const request = await load(tx, subjectId);
    if (request.state !== 'pending') throw new ApiError(409, 'request_changed');
    if (person.lastDay !== null && fromDate(request.endsOn) > person.lastDay) throw new ApiError(409, 'outside_employment');
    const portions = portionsOf(request);
    const book = person.books.get(request.typeId)!;
    const policy = book.policies.find((p) => p.id === request.policyId)!;
    if (!enoughDays(person, request.typeId, policy, portions, request.id)) throw new ApiError(409, 'insufficient_balance');
    await tx.leaveRequest.update({ where: { id: subjectId }, data: { state: 'approved' } });
    await chargeLeave(tx, { companyId: me.company.id, actorId: me.id }, request, portions);
    // Leave that began in the past may use days that had already expired.
    await settleOne(tx, me, employeeId);
    await audit({
      action: 'leave.booked',
      entity: 'leave',
      entityId: subjectId,
      after: { days: fromHundredths(request.days), from: fromDate(request.startsOn), to: fromDate(request.endsOn) },
    });
  },

  async stopped({ tx }, subjectId, state) {
    await tx.leaveRequest.update({ where: { id: subjectId }, data: { state } });
  },
};
