import type { Context } from '../../lib/route.ts';
import { notify } from '../notifications/notify.ts';

/** Tells people that HR changed their leave. The email leaves out the kind of leave. */
export async function tellAboutLeave(
  { tx, me }: Pick<Context, 'tx' | 'me'>,
  employeeIds: string[],
  typeId: string,
  text: (type: string) => string,
  path = '/app/leave',
) {
  const { name } = await tx.leaveType.findUniqueOrThrow({ where: { id: typeId } });
  const employees = await tx.employee.findMany({ where: { id: { in: employeeIds } }, select: { userId: true } });
  await notify(
    tx,
    me.company.id,
    employees.map((e) => e.userId).filter((id) => id !== me.id),
    {
      text: text(name.toLowerCase()),
      path,
      email: { subject: 'Your leave was changed', text: 'HR changed something about your leave. Sign in to see it.' },
    },
  );
}
