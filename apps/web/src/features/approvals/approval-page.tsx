import { type ApprovalView, type ClaimCuts, type ClaimView, type Decision, decisionInput, moveInput } from '@hrms/shared';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { PageTitle } from '../../components/app-layout.tsx';
import { Badge } from '../../components/badge.tsx';
import { Button } from '../../components/button.tsx';
import { SelectField, TextArea } from '../../components/field.tsx';
import { ConfirmDialog, finish, FormDialog } from '../../components/form-dialog.tsx';
import { Loading, Notice } from '../../components/notice.tsx';
import { Section } from '../../components/section.tsx';
import { api, messageOf } from '../../lib/api.ts';
import { formatDateTime } from '../../lib/format.ts';
import { APPROVAL, APPROVAL_ACTION, APPROVAL_KIND } from '@hrms/shared/labels';
import { toOptions, useColleagues, useGet } from '../../lib/options.ts';
import { useApiForm } from '../../lib/use-api-form.ts';
import { ClaimLines } from '../claims/claim-lines.tsx';

const DECISION: Record<Decision, { title: string; label: string; done: string; comment: string }> = {
  approved: { title: 'Approve this request', label: 'Approve', done: 'Approved.', comment: 'Comment (optional)' },
  returned: { title: 'Send it back to correct', label: 'Send back', done: 'Sent back.', comment: 'What should they correct?' },
  rejected: { title: 'Reject this request', label: 'Reject', done: 'Rejected.', comment: 'Reason' },
};

export function ApprovalPage() {
  const { id } = useParams();
  const approval = useGet<ApprovalView>(`/approvals/${id}`);
  const [open, setOpen] = useState<Decision | 'withdraw' | 'move'>();
  const close = () => setOpen(undefined);
  const claim = useGet<ClaimView>(`/claims/${approval.data?.subjectId}`, approval.data?.kind === 'claim');
  // Kept here until the decision, which sends them.
  const [cuts, setCuts] = useState<ReadonlyMap<string, ClaimCuts[number]>>(new Map());
  if (approval.error) return <Notice kind="error">{messageOf(approval.error)}</Notice>;
  if (!approval.data) return <Loading />;

  const a = approval.data;
  const isLeave = a.kind === 'leave' || a.kind === 'leave_hr';
  const undecided = a.state === 'pending' || a.state === 'returned';
  return (
    <div className="space-y-5">
      <Link to="/app/approvals" className="inline-block py-1 text-sm text-accent underline">
        All approvals
      </Link>
      <PageTitle
        title={APPROVAL_KIND[a.kind]}
        intro={`From ${a.requester}${a.waitingFor.length > 0 ? `, waiting for ${a.waitingFor.join(' or ')}` : ''}`}
        action={<Badge tone={APPROVAL[a.state][1]}>{APPROVAL[a.state][0]}</Badge>}
      />
      <Section title={a.kind === 'profile_change' ? 'What would change' : 'What they ask for'}>
        <dl className="divide-y divide-line text-sm">
          {a.details.map((d) => (
            <div key={d.label} className="py-2.5 sm:grid sm:grid-cols-[12rem_1fr] sm:gap-4">
              <dt className="text-muted">{d.label}</dt>
              <dd className="break-words">
                {undecided && d.from !== undefined && (
                  <>
                    <span className="text-muted">{d.from ?? 'Not given'}</span> to{' '}
                  </>
                )}
                <span className="font-medium">{d.to ?? 'nothing'}</span>
              </dd>
            </div>
          ))}
        </dl>
      </Section>
      {a.kind === 'claim' && (
        <Section title="Expenses">
          {claim.error && <Notice kind="error">{messageOf(claim.error)}</Notice>}
          {claim.isPending && <Loading />}
          {claim.data && <ClaimLines claim={claim.data} {...(claim.data.canCut && { cuts, onCut: setCuts })} />}
        </Section>
      )}
      {(isLeave || a.kind === 'claim') && a.canWithdraw && (
        <p className="text-sm">
          <Link to={isLeave ? `/app/leave/requests/${a.subjectId}` : `/app/claims/${a.subjectId}`} className="font-medium text-accent underline">
            {a.state === 'returned' ? 'Correct it and send it again' : isLeave ? 'See this leave' : 'See this claim'}
          </Link>
        </p>
      )}
      {(a.canDecide || a.canWithdraw || a.canMove) && (
        <div className="flex flex-wrap gap-3">
          {a.canDecide && (
            <>
              <Button onClick={() => setOpen('approved')}>Approve</Button>
              <Button look="plain" onClick={() => setOpen('returned')}>
                Send back
              </Button>
              <Button look="danger" onClick={() => setOpen('rejected')}>
                Reject
              </Button>
            </>
          )}
          {a.canWithdraw && (
            <Button look="plain" onClick={() => setOpen('withdraw')}>
              Withdraw
            </Button>
          )}
          {a.canMove && (
            <Button look="plain" onClick={() => setOpen('move')}>
              Move to someone else
            </Button>
          )}
        </div>
      )}
      <Section title="What has happened">
        <ol className="divide-y divide-line text-sm">
          {a.actions.map((action) => (
            <li key={action.id} className="py-2.5">
              <p>
                <span className="font-medium">{action.by}</span> {APPROVAL_ACTION[action.action]}
                {action.onBehalfOf && ` for ${action.onBehalfOf}`}
                {action.soleApprover && ', as the only possible approver'}
                <span className="text-muted"> · {formatDateTime(action.at)}</span>
              </p>
              {action.comment && <p className="text-muted">{action.comment}</p>}
            </li>
          ))}
        </ol>
      </Section>
      {open === 'withdraw' && (
        <ConfirmDialog
          title="Withdraw this request?"
          text="Nothing changes, and nobody needs to look at it any more."
          label="Withdraw"
          run={() => api.post(`/approvals/${a.id}/withdrawal`)}
          done="Withdrawn."
          onClose={close}
        />
      )}
      {open === 'move' && <MoveDialog approval={a} onClose={close} />}
      {open && open !== 'withdraw' && open !== 'move' && <DecisionDialog approval={a} decision={open} cuts={open === 'approved' ? [...cuts.values()] : []} onClose={close} />}
    </div>
  );
}

function DecisionDialog(props: { approval: ApprovalView; decision: Decision; cuts: ClaimCuts; onClose: () => void }) {
  const { approval, decision, cuts, onClose } = props;
  const { title, label, done, comment } = DECISION[decision];
  const form = useApiForm(decisionInput, { decision, comment: '', step: approval.step, cuts }, async (values) => {
    await api.post(`/approvals/${approval.id}/decision`, values);
    finish(onClose, done);
  });
  return (
    <FormDialog title={title} form={form} submit={label} onClose={onClose}>
      <TextArea label={comment} error={form.errors.comment?.message} {...form.register('comment')} />
    </FormDialog>
  );
}

function MoveDialog({ approval, onClose }: { approval: ApprovalView; onClose: () => void }) {
  const colleagues = useColleagues();
  const form = useApiForm(moveInput, { userId: '' }, async (values) => {
    await api.post(`/approvals/${approval.id}/move`, values);
    finish(onClose, 'Moved.');
  });
  return (
    <FormDialog
      title="Move to someone else"
      description="They decide this step instead. Later steps stay the same."
      form={form}
      submit="Move"
      onClose={onClose}
    >
      <SelectField
        label="Person"
        none="Choose a person"
        options={toOptions(colleagues.data)}
        error={form.errors.userId?.message}
        {...form.register('userId')}
      />
    </FormDialog>
  );
}
