import { allowed, claimCutsInput, type ClaimCuts, type ClaimLineView, type ClaimView, formatMoney } from '@hrms/shared';
import { CLAIM_FLAG } from '@hrms/shared/labels';
import { useState } from 'react';
import { Badge } from '../../components/badge.tsx';
import { Button } from '../../components/button.tsx';
import { Dialog } from '../../components/dialog.tsx';
import { Field, TextArea } from '../../components/field.tsx';
import { FormDialog } from '../../components/form-dialog.tsx';
import { Empty } from '../../components/section.tsx';
import { formatDate } from '../../lib/format.ts';
import { useApiForm } from '../../lib/use-api-form.ts';

type Cuts = ReadonlyMap<string, ClaimCuts[number]>;

interface Props {
  claim: ClaimView;
  /** For the person whose claim it is, while they may change it. */
  onEdit?: (line: ClaimLineView) => void;
  onRemove?: (line: ClaimLineView) => void;
  /** For an approver who may allow less. */
  cuts?: Cuts;
  onCut?: (cuts: Cuts) => void;
}

/** The expenses in a claim. A list and not a table, so it reads well on a phone. */
export function ClaimLines({ claim, onEdit, onRemove, cuts, onCut }: Props) {
  const [cutting, setCutting] = useState<ClaimLineView>();
  const [receipt, setReceipt] = useState<ClaimLineView>();
  const lines = claim.lines.map((line) => {
    const cut = cuts?.get(line.id);
    return cut ? { ...line, approvedAmount: cut.amount, cutReason: cut.reason } : line;
  });
  const total = lines.reduce((sum, line) => sum + allowed(line), 0);
  if (lines.length === 0) return <Empty>Nothing here yet. Add your first expense.</Empty>;
  return (
    <>
      <ul className="divide-y divide-line text-sm">
        {lines.map((line) => (
          <li key={line.id} className="py-3">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="font-medium break-words">{line.description}</p>
                <p className="text-muted">
                  {line.category.name} · {formatDate(line.date)}
                </p>
              </div>
              <p className="text-right whitespace-nowrap">
                <span className="font-semibold">{formatMoney(allowed(line))}</span>
                {line.approvedAmount !== null && <span className="block text-muted">of {formatMoney(line.amount)}</span>}
              </p>
            </div>
            {line.flags.length > 0 && (
              <p className="mt-2 flex flex-wrap gap-2">
                {line.flags.map((flag) => (
                  <Badge key={flag} tone="warn">
                    {CLAIM_FLAG[flag]}
                  </Badge>
                ))}
              </p>
            )}
            {line.cutReason && <p className="mt-1 text-muted">Less was allowed: {line.cutReason}</p>}
            {line.noReceipt && <p className="mt-1 text-muted">No receipt: {line.noReceipt}</p>}
            <div className="mt-1 -ml-4 flex flex-wrap">
              {line.fileId && (
                <Button look="quiet" onClick={() => setReceipt(line)}>
                  See receipt<span className="sr-only">: {line.description}</span>
                </Button>
              )}
              {onEdit && (
                <Button look="quiet" onClick={() => onEdit(line)}>
                  Change<span className="sr-only">: {line.description}</span>
                </Button>
              )}
              {onRemove && (
                <Button look="quiet" onClick={() => onRemove(line)}>
                  Remove<span className="sr-only">: {line.description}</span>
                </Button>
              )}
              {onCut && (
                <Button look="quiet" onClick={() => setCutting(line)}>
                  Allow less<span className="sr-only">: {line.description}</span>
                </Button>
              )}
              {onCut && cuts?.has(line.id) && (
                <Button
                  look="quiet"
                  onClick={() => onCut(new Map([...cuts].filter(([id]) => id !== line.id)))}
                >
                  Undo<span className="sr-only">: {line.description}</span>
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
      <p className="flex justify-between gap-4 border-t border-line pt-3 text-sm font-semibold">
        <span>Total</span>
        <span>
          {formatMoney(total, claim.currency)}
          {total !== claim.total && <span className="block text-right font-normal text-muted">of {formatMoney(claim.total)}</span>}
        </span>
      </p>
      {receipt && <ReceiptDialog line={receipt} onClose={() => setReceipt(undefined)} />}
      {cutting && cuts && onCut && (
        <CutDialog
          line={cutting}
          onSave={(cut) => onCut(new Map(cuts).set(cut.lineId, cut))}
          onClose={() => setCutting(undefined)}
        />
      )}
    </>
  );
}

function ReceiptDialog({ line, onClose }: { line: ClaimLineView; onClose: () => void }) {
  const src = `/api/v1/claim-lines/${line.id}/file`;
  return (
    <Dialog title={line.description} description={`${line.category.name}, ${formatDate(line.date)}`} wide onClose={onClose}>
      {line.fileType === 'application/pdf' ? (
        <iframe src={src} title="Receipt" className="h-[60dvh] w-full rounded-lg border border-line" />
      ) : (
        <img src={src} alt="Receipt" className="mx-auto max-h-[60dvh] rounded-lg" />
      )}
      <p className="mt-4 text-center text-sm">
        <a href={src} target="_blank" rel="noreferrer" className="font-medium text-accent underline">
          Open in a new tab
        </a>
      </p>
    </Dialog>
  );
}

const cutInput = claimCutsInput.unwrap().element.omit({ lineId: true });

/** Kept in the page, and sent together with the decision. */
function CutDialog({ line, onSave, onClose }: { line: ClaimLineView; onSave: (cut: ClaimCuts[number]) => void; onClose: () => void }) {
  const form = useApiForm(cutInput, { amount: '', reason: line.cutReason ?? '' }, (values) => {
    onSave({ lineId: line.id, ...values });
    onClose();
    return Promise.resolve();
  });
  const { register, errors } = form;
  return (
    <FormDialog
      title="Allow less"
      description={`${line.description}: ${formatMoney(line.amount)} was claimed.`}
      form={form}
      submit="Save"
      onClose={onClose}
    >
      <Field label="Amount to allow" inputMode="decimal" autoComplete="off" error={errors.amount?.message} {...register('amount')} />
      <TextArea label="Reason" hint="They can see this." error={errors.reason?.message} {...register('reason')} />
    </FormDialog>
  );
}
