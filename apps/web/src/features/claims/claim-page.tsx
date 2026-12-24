import {
  claimLineInput,
  type ClaimLineView,
  type ClaimSetup,
  type ClaimView,
  FILE_TYPES,
  formatMoney,
  limitText,
  needsReceipt,
  parseMoney,
} from '@hrms/shared';
import { CLAIM, PAYMENT_METHOD } from '@hrms/shared/labels';
import { useState } from 'react';
import { useWatch } from 'react-hook-form';
import { Link, useNavigate, useParams } from 'react-router';
import { PageTitle, useSignedIn } from '../../components/app-layout.tsx';
import { Badge } from '../../components/badge.tsx';
import { Button } from '../../components/button.tsx';
import { Field, SelectField } from '../../components/field.tsx';
import { ConfirmDialog, finish, FormDialog } from '../../components/form-dialog.tsx';
import { Loading, Notice } from '../../components/notice.tsx';
import { Details, Section } from '../../components/section.tsx';
import { api, messageOf } from '../../lib/api.ts';
import { formatDate } from '../../lib/format.ts';
import { toOptions, useGet } from '../../lib/options.ts';
import { useApiForm } from '../../lib/use-api-form.ts';
import { ClaimLines } from './claim-lines.tsx';
import { ClaimDialog } from './claims-page.tsx';

type Open = 'edit' | 'send' | 'delete' | 'withdraw' | { line?: ClaimLineView } | { remove: ClaimLineView };

export function ClaimPage() {
  const me = useSignedIn();
  const { id } = useParams();
  const navigate = useNavigate();
  const claim = useGet<ClaimView>(`/claims/${id}`);
  const setup = useGet<ClaimSetup>('/claims/setup');
  const [open, setOpen] = useState<Open>();
  const close = () => setOpen(undefined);
  const c = claim.data;
  if (claim.error) return <Notice kind="error">{messageOf(claim.error)}</Notice>;
  if (!c) return <Loading />;
  const approved = c.approvedTotal !== null && (c.state === 'approved' || c.state === 'paid');
  return (
    <div className="space-y-5">
      <Link to={c.isMine ? '/app/claims' : '/app/claims/all'} className="inline-block py-1 text-sm text-accent underline">
        {c.isMine ? 'My claims' : 'All claims'}
      </Link>
      <PageTitle
        title={c.title}
        intro={c.isMine ? undefined : c.employee.name}
        action={<Badge tone={CLAIM[c.state][1]}>{CLAIM[c.state][0]}</Badge>}
      />
      {c.approvalComment && c.state !== 'paid' && (
        <Notice>
          {c.state === 'returned' ? 'What to correct' : 'Comment'}: {c.approvalComment}
        </Notice>
      )}
      <Section
        title="Expenses"
        action={
          c.canEdit && (
            <Button disabled={!setup.data} onClick={() => setOpen({})}>
              Add an expense
            </Button>
          )
        }
      >
        <ClaimLines
          claim={c}
          {...(c.canEdit && {
            onEdit: (line: ClaimLineView) => setOpen({ line }),
            onRemove: (line: ClaimLineView) => setOpen({ remove: line }),
          })}
        />
      </Section>
      <Section
        title="Details"
        action={
          c.canEdit && (
            <Button look="plain" onClick={() => setOpen('edit')}>
              Change
            </Button>
          )
        }
      >
        <Details
          items={[
            ['What it was for', c.purpose],
            ['Client or project', c.client],
            ['Claimed', formatMoney(c.total, c.currency)],
            ...(approved ? [['Approved', formatMoney(c.approvedTotal!, c.currency)] as [string, string]] : []),
            ...(c.waitingFor.length > 0 ? [['Waiting for', c.waitingFor.join(' or ')] as [string, string]] : []),
            ...(c.payment
              ? [['Paid', `${formatDate(c.payment.paidOn)}, ${PAYMENT_METHOD[c.payment.method]}, reference ${c.payment.reference}`] as [string, string]]
              : []),
          ]}
        />
      </Section>
      <div className="flex flex-wrap gap-3">
        {c.canEdit && (
          <Button disabled={c.lines.length === 0} onClick={() => setOpen('send')}>
            {c.state === 'returned' ? 'Send again' : 'Send for approval'}
          </Button>
        )}
        {c.canEdit && c.state === 'draft' && (
          <Button look="plain" onClick={() => setOpen('delete')}>
            Delete
          </Button>
        )}
        {c.isMine && c.approvalId && (c.state === 'submitted' || c.state === 'returned') && (
          <Button look="plain" onClick={() => setOpen('withdraw')}>
            Withdraw
          </Button>
        )}
      </div>
      {open === 'edit' && <ClaimDialog claim={c} onClose={close} />}
      {open === 'send' && (
        <ConfirmDialog
          title="Send this claim?"
          text={`${formatMoney(c.total, c.currency)} in total. You cannot change it while it waits for a decision.`}
          label="Send"
          run={() => api.post(`/claims/${c.id}/submission`)}
          done="Your claim is sent."
          onClose={close}
        />
      )}
      {open === 'delete' && (
        <ConfirmDialog
          title="Delete this claim?"
          text="Nobody has seen it yet. Its expenses go too."
          label="Delete"
          danger
          run={async () => {
            await api.delete(`/claims/${c.id}`);
            await navigate('/app/claims', { replace: true });
          }}
          done="Deleted."
          onClose={close}
        />
      )}
      {open === 'withdraw' && (
        <ConfirmDialog
          title="Withdraw this claim?"
          text="It cannot be sent again. To claim the same money later, start a new claim."
          label="Withdraw"
          danger
          run={() => api.post(`/approvals/${c.approvalId}/withdrawal`)}
          done="Withdrawn."
          onClose={close}
        />
      )}
      {typeof open === 'object' && 'remove' in open && (
        <ConfirmDialog
          title={`Remove “${open.remove.description}”?`}
          text="Its receipt is removed from the claim too."
          label="Remove"
          danger
          run={() => api.delete(`/claim-lines/${open.remove.id}`)}
          done="Removed."
          onClose={close}
        />
      )}
      {typeof open === 'object' && !('remove' in open) && setup.data && (
        <LineDialog claimId={c.id} line={open.line} setup={setup.data} today={me.today} onClose={close} />
      )}
    </div>
  );
}

function LineDialog(props: { claimId: string; line?: ClaimLineView; setup: ClaimSetup; today: string; onClose: () => void }) {
  const { claimId, line, setup, today, onClose } = props;
  const [file, setFile] = useState<File>();
  // Kept after the first try, so that trying again does not upload it twice.
  const [sent, setSent] = useState<{ file: File; id: string }>();
  const form = useApiForm(
    claimLineInput,
    {
      date: line?.date ?? today,
      categoryId: line?.category.id ?? '',
      amount: line ? formatMoney(line.amount) : '',
      description: line?.description ?? '',
      fileId: line?.fileId ?? null,
      noReceipt: line?.noReceipt ?? '',
    },
    async (values) => {
      let { fileId } = values;
      if (file) {
        fileId = sent?.file === file ? sent.id : (await api.upload<{ id: string }>(`/claims/files?fileName=${encodeURIComponent(file.name)}`, file)).id;
        setSent({ file, id: fileId });
      }
      const body = { ...values, fileId };
      await (line ? api.put(`/claim-lines/${line.id}`, body) : api.post(`/claims/${claimId}/lines`, body));
      finish(onClose, line ? 'Saved.' : 'Expense added.');
    },
  );
  const { register, errors } = form;
  const [categoryId, amount] = useWatch({ control: form.control, name: ['categoryId', 'amount'] });
  const category = setup.categories.find((c) => c.id === categoryId);
  const cents = parseMoney(String(amount));
  const limits = category ? limitText(category, setup.currency) : '';
  const hasReceipt = Boolean(file) || Boolean(line?.fileId);
  const mustExplain = Boolean(category && cents && needsReceipt(category, cents) && !hasReceipt);
  const over = Boolean(category?.lineLimit && cents && cents > category.lineLimit);
  // A category that was removed since stays on the line until someone changes it.
  const options = toOptions(setup.categories);
  return (
    <FormDialog title={line ? 'Change this expense' : 'Add an expense'} form={form} submit={line ? 'Save' : 'Add expense'} onClose={onClose}>
      <Field
        label="Receipt"
        type="file"
        accept={FILE_TYPES.join(',')}
        hint={line?.fileId ? 'You already added one. Choose a file to replace it.' : 'Take a photo of it, or choose a picture or PDF.'}
        error={errors.fileId?.message}
        className="py-2"
        onChange={(event) => setFile(event.target.files?.[0])}
      />
      <SelectField
        label="Category"
        none="Choose a category"
        options={options}
        hint={limits ? `${limits[0]!.toUpperCase()}${limits.slice(1)}.` : undefined}
        error={errors.categoryId?.message}
        {...register('categoryId')}
      />
      <div className="grid grid-cols-2 gap-3">
        <Field
          label={`Amount (${setup.currency})`}
          inputMode="decimal"
          autoComplete="off"
          error={errors.amount?.message}
          {...register('amount')}
        />
        <Field label="Date" type="date" max={today} error={errors.date?.message} {...register('date')} />
      </div>
      <Field label="What was it?" autoComplete="off" error={errors.description?.message} {...register('description')} />
      {over && <Notice kind="warn">This is over the limit. You can still send it, and an approver may allow less.</Notice>}
      {!hasReceipt && (
        <Field
          label={mustExplain ? 'Why is there no receipt?' : 'Why is there no receipt? (optional)'}
          autoComplete="off"
          error={errors.noReceipt?.message}
          {...register('noReceipt')}
        />
      )}
    </FormDialog>
  );
}
