import {
  beneficiariesInput,
  type BeneficiaryVersionView,
  type EmergencyContactView,
  emergencyContactInput,
  type FamilyView,
  needsGuardian,
  type RelatedPersonView,
  relatedPersonInput,
  sharesTotal,
  WHOLE_SHARE,
} from '@hrms/shared';
import { useMutation } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { Button } from '../../components/button.tsx';
import { Dialog } from '../../components/dialog.tsx';
import { CheckField, Field } from '../../components/field.tsx';
import { ConfirmDialog, finish, FormDialog } from '../../components/form-dialog.tsx';
import { Loading, Notice } from '../../components/notice.tsx';
import { Empty, Section } from '../../components/section.tsx';
import { api, messageOf } from '../../lib/api.ts';
import { formatDate, formatDateTime, formatShare } from '../../lib/format.ts';
import { useGet } from '../../lib/options.ts';
import { useMe } from '../../lib/session.ts';
import { useApiForm } from '../../lib/use-api-form.ts';
import { useEmployee } from './record-page.tsx';

type Open =
  | { kind: 'contact'; item?: EmergencyContactView }
  | { kind: 'relative'; item?: RelatedPersonView }
  | { kind: 'remove'; path: string; name: string }
  | { kind: 'beneficiaries' };

export function FamilyTab() {
  const { id, isMe, canEdit } = useEmployee();
  const family = useGet<FamilyView>(`/employees/${id}/family`);
  const [open, setOpen] = useState<Open>();
  const close = () => setOpen(undefined);
  if (family.error) return <Notice kind="error">{messageOf(family.error)}</Notice>;
  if (!family.data) return <Loading />;

  const { contacts, people, beneficiaries } = family.data;
  const canChange = isMe || canEdit;
  const [latest, ...earlier] = beneficiaries;
  const row = (item: EmergencyContactView | RelatedPersonView, text: string, edit: Open, path: string) => (
    <li key={item.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3 text-sm">
      <div>
        <p className="font-medium">
          {item.name} <span className="font-normal text-muted">({item.relationship})</span>
        </p>
        <p className="text-muted">{text}</p>
      </div>
      {canChange && (
        <div className="flex gap-1">
          <Button look="quiet" onClick={() => setOpen(edit)}>
            Edit<span className="sr-only"> {item.name}</span>
          </Button>
          <Button look="quiet" onClick={() => setOpen({ kind: 'remove', path, name: item.name })}>
            Remove<span className="sr-only"> {item.name}</span>
          </Button>
        </div>
      )}
    </li>
  );
  const add = (kind: 'contact' | 'relative', label: string): ReactNode =>
    canChange && (
      <Button look="plain" onClick={() => setOpen({ kind })}>
        {label}
      </Button>
    );
  return (
    <div className="space-y-5">
      <Section title="Emergency contacts" action={add('contact', 'Add a contact')}>
        {contacts.length === 0 && <Empty>Nobody yet. Add at least one person to call in an emergency.</Empty>}
        <ul className="divide-y divide-line">
          {contacts.map((c) => row(c, c.phone, { kind: 'contact', item: c }, `/contacts/${c.id}`))}
        </ul>
      </Section>
      <Section title="Next of kin and dependants" action={add('relative', 'Add a person')}>
        {people.length === 0 && <Empty>Nobody yet.</Empty>}
        <ul className="divide-y divide-line">
          {people.map((p) => {
            const text = [
              p.isNextOfKin && 'Next of kin',
              p.isDependant && 'Dependant',
              p.dateOfBirth && `Born ${formatDate(p.dateOfBirth)}`,
              p.phone,
            ];
            return row(p, text.filter(Boolean).join(' · '), { kind: 'relative', item: p }, `/relatives/${p.id}`);
          })}
        </ul>
      </Section>
      <Section
        title="Beneficiaries"
        action={
          canChange &&
          people.length > 0 && (
            <Button look="plain" onClick={() => setOpen({ kind: 'beneficiaries' })}>
              {latest ? 'Change beneficiaries' : 'Name beneficiaries'}
            </Button>
          )
        }
      >
        {latest ? (
          <Shares version={latest} />
        ) : (
          <Empty>
            {people.length > 0 ? 'Nobody is named yet.' : 'Add a next of kin or dependant first, then name them here.'}
          </Empty>
        )}
        {earlier.length > 0 && (
          <details className="mt-4 text-sm">
            <summary className="cursor-pointer font-medium">Earlier lists</summary>
            <div className="mt-3 space-y-4">
              {earlier.map((version) => (
                <Shares key={version.id} version={version} />
              ))}
            </div>
          </details>
        )}
      </Section>
      {open?.kind === 'contact' && <ContactDialog id={id} item={open.item} onClose={close} />}
      {open?.kind === 'relative' && <RelativeDialog id={id} item={open.item} onClose={close} />}
      {open?.kind === 'beneficiaries' && (
        <BeneficiariesDialog id={id} people={people} latest={latest} onClose={close} />
      )}
      {open?.kind === 'remove' && (
        <ConfirmDialog
          title={`Remove ${open.name}?`}
          text="Lists of beneficiaries already sent still name them."
          label="Remove"
          danger
          run={() => api.delete(open.path)}
          done={`${open.name} is removed.`}
          onClose={close}
        />
      )}
    </div>
  );
}

const Shares = ({ version }: { version: BeneficiaryVersionView }) => (
  <div className="text-sm">
    <ul className="space-y-1">
      {version.shares.map((share) => (
        <li key={share.personId}>
          <span className="font-medium">{formatShare(share.share)}</span> {share.name} ({share.relationship})
          {share.guardianName && <span className="text-muted">, guardian {share.guardianName}</span>}
        </li>
      ))}
    </ul>
    <p className="mt-1 text-muted">
      Sent {formatDateTime(version.submittedAt)} by {version.submittedBy}
    </p>
  </div>
);

function ContactDialog({ id, item, onClose }: { id: string; item?: EmergencyContactView; onClose: () => void }) {
  const { name = '', relationship = '', phone = '' } = item ?? {};
  const form = useApiForm(emergencyContactInput, { name, relationship, phone }, async (values) => {
    await (item ? api.put(`/contacts/${item.id}`, values) : api.post(`/employees/${id}/contacts`, values));
    finish(onClose, 'Saved.');
  });
  const { register, errors } = form;
  return (
    <FormDialog title={item ? `Edit ${name}` : 'Add an emergency contact'} form={form} submit="Save" onClose={onClose}>
      <Field label="Name" autoComplete="off" error={errors.name?.message} {...register('name')} />
      <Field label="Relationship" autoComplete="off" error={errors.relationship?.message} {...register('relationship')} />
      <Field label="Phone" type="tel" autoComplete="off" error={errors.phone?.message} {...register('phone')} />
    </FormDialog>
  );
}

function RelativeDialog({ id, item, onClose }: { id: string; item?: RelatedPersonView; onClose: () => void }) {
  const defaults = {
    name: item?.name ?? '',
    relationship: item?.relationship ?? '',
    dateOfBirth: item?.dateOfBirth ?? '',
    phone: item?.phone ?? '',
    isNextOfKin: item?.isNextOfKin ?? false,
    isDependant: item?.isDependant ?? false,
  };
  const form = useApiForm(relatedPersonInput, defaults, async (values) => {
    await (item ? api.put(`/relatives/${item.id}`, values) : api.post(`/employees/${id}/relatives`, values));
    finish(onClose, 'Saved.');
  });
  const { register, errors } = form;
  return (
    <FormDialog title={item ? `Edit ${item.name}` : 'Add a person'} form={form} submit="Save" onClose={onClose}>
      <Field label="Name" autoComplete="off" error={errors.name?.message} {...register('name')} />
      <Field label="Relationship" autoComplete="off" error={errors.relationship?.message} {...register('relationship')} />
      <Field label="Date of birth" type="date" error={errors.dateOfBirth?.message} {...register('dateOfBirth')} />
      <Field label="Phone" type="tel" autoComplete="off" error={errors.phone?.message} {...register('phone')} />
      <div>
        <CheckField label="Next of kin" {...register('isNextOfKin')} />
        <CheckField label="Dependant" {...register('isDependant')} />
      </div>
    </FormDialog>
  );
}

interface Draft {
  percent: string;
  guardianName: string;
  guardianPhone: string;
}
const toShare = (percent: string) => (percent.trim() === '' ? 0 : Number((Number(percent) * 100).toFixed(4)));

function BeneficiariesDialog({
  id,
  people,
  latest,
  onClose,
}: {
  id: string;
  people: RelatedPersonView[];
  latest?: BeneficiaryVersionView;
  onClose: () => void;
}) {
  const today = useMe().data?.today ?? '';
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() =>
    Object.fromEntries(
      people.map((p) => {
        const last = latest?.shares.find((s) => s.personId === p.id);
        return [
          p.id,
          {
            percent: last ? String(last.share / 100) : '',
            guardianName: last?.guardianName ?? '',
            guardianPhone: last?.guardianPhone ?? '',
          },
        ];
      }),
    ),
  );
  const change = (personId: string, part: Partial<Draft>) =>
    setDrafts((old) => ({ ...old, [personId]: { ...old[personId]!, ...part } }));
  const shares = people
    .map((p) => {
      const { percent, guardianName, guardianPhone } = drafts[p.id]!;
      const young = needsGuardian(p.dateOfBirth, today);
      return {
        personId: p.id,
        share: toShare(percent),
        guardianName: young ? guardianName : '',
        guardianPhone: young ? guardianPhone : '',
      };
    })
    .filter((s) => s.share !== 0);
  const total = sharesTotal(shares);
  const send = useMutation({
    mutationFn: async () => {
      const checked = beneficiariesInput.safeParse({ shares });
      if (!checked.success) return checked.error.issues[0]?.message;
      await api.post(`/employees/${id}/beneficiaries`, { shares });
      finish(onClose, 'Beneficiaries saved.');
    },
  });
  const problem = send.data ?? (send.error && messageOf(send.error));
  return (
    <Dialog
      title="Beneficiaries"
      description="Give each person a share. Leave it empty for anyone who gets none. The shares must add up to 100%."
      onClose={onClose}
    >
      <form
        noValidate
        className="space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          send.mutate();
        }}
      >
        {people.map((p) => {
          const draft = drafts[p.id]!;
          return (
            <div key={p.id} className="space-y-3">
              <Field
                label={`${p.name}’s share (%)`}
                inputMode="decimal"
                value={draft.percent}
                onChange={(event) => change(p.id, { percent: event.target.value })}
              />
              {needsGuardian(p.dateOfBirth, today) && toShare(draft.percent) !== 0 && (
                <div className="grid grid-cols-2 gap-3 border-l-2 border-line pl-3">
                  <Field
                    label={`${p.name}’s guardian`}
                    hint="Needed under 18"
                    value={draft.guardianName}
                    onChange={(event) => change(p.id, { guardianName: event.target.value })}
                  />
                  <Field
                    label="Guardian’s phone"
                    type="tel"
                    value={draft.guardianPhone}
                    onChange={(event) => change(p.id, { guardianPhone: event.target.value })}
                  />
                </div>
              )}
            </div>
          );
        })}
        <p aria-live="polite" className={total === WHOLE_SHARE ? 'text-sm' : 'text-sm font-medium text-danger'}>
          Total: {Number.isNaN(total) ? 'enter numbers only' : `${formatShare(total)}${total === WHOLE_SHARE ? '' : ' of 100%'}`}
        </p>
        {problem && <Notice kind="error">{problem}</Notice>}
        <Button type="submit" busy={send.isPending} className="w-full">
          Save beneficiaries
        </Button>
      </form>
    </Dialog>
  );
}
