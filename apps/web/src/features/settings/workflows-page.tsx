import { type ApproverKind, workflowInput, type WorkflowView } from '@hrms/shared';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { PageTitle } from '../../components/app-layout.tsx';
import { Button } from '../../components/button.tsx';
import { SelectField } from '../../components/field.tsx';
import { Loading, Notice } from '../../components/notice.tsx';
import { Section } from '../../components/section.tsx';
import { announce } from '../../lib/announce.ts';
import { api, messageOf } from '../../lib/api.ts';
import { APPROVAL_KIND, APPROVER } from '../../lib/labels.ts';
import { optionsOf, toOptions, useColleagues, useGet } from '../../lib/options.ts';
import { refresh } from '../../lib/session.ts';
import { useRoles } from './roles-page.tsx';

const MAX_STEPS = 3;

export function WorkflowsPage() {
  const workflows = useGet<WorkflowView[]>('/workflows');
  return (
    <>
      <PageTitle
        title="Approval steps"
        intro="Who approves each kind of request, in order. Requests already sent finish on the steps they started with."
      />
      {workflows.error && <Notice kind="error">{messageOf(workflows.error)}</Notice>}
      {workflows.isPending && <Loading />}
      <div className="space-y-5">
        {workflows.data?.map((workflow) => (
          // A new version starts the form again from what was saved.
          <Workflow key={`${workflow.kind}-${workflow.version}`} workflow={workflow} />
        ))}
      </div>
      <p className="mt-5 text-sm text-muted">
        Nobody can approve their own request. If a step has nobody, it goes to HR, then to the owners.
      </p>
    </>
  );
}

type Step = WorkflowView['steps'][number];

function Workflow({ workflow }: { workflow: WorkflowView }) {
  const [steps, setSteps] = useState<Step[]>(workflow.steps);
  const roles = useRoles();
  const colleagues = useColleagues();
  const save = useMutation({
    mutationFn: async () => {
      const checked = workflowInput.safeParse({ steps });
      if (!checked.success) return checked.error.issues[0]?.message;
      await api.put(`/workflows/${workflow.kind}`, { steps });
      announce('Saved.');
      void refresh();
    },
  });
  const change = (at: number, part: Partial<Step>) =>
    setSteps(steps.map((step, i) => (i === at ? { ...step, ...part } : step)));
  const problem = save.data ?? (save.error && messageOf(save.error));
  return (
    <Section title={APPROVAL_KIND[workflow.kind]}>
      <ol className="space-y-4">
        {steps.map((step, i) => (
          <li key={i} className="flex flex-wrap items-end gap-3">
            <div className="w-full sm:w-64">
              <SelectField
                label={`Step ${i + 1}`}
                options={optionsOf(APPROVER)}
                value={step.approver}
                onChange={(event) =>
                  change(i, { approver: event.target.value as ApproverKind, roleId: null, userId: null })
                }
              />
            </div>
            {step.approver === 'role' && (
              <div className="min-w-0 flex-1 sm:max-w-64">
                <SelectField
                  label={`Role for step ${i + 1}`}
                  none="Choose a role"
                  options={toOptions(roles.data)}
                  value={step.roleId ?? ''}
                  onChange={(event) => change(i, { roleId: event.target.value || null })}
                />
              </div>
            )}
            {step.approver === 'person' && (
              <div className="min-w-0 flex-1 sm:max-w-64">
                <SelectField
                  label={`Person for step ${i + 1}`}
                  none="Choose a person"
                  options={toOptions(colleagues.data)}
                  value={step.userId ?? ''}
                  onChange={(event) => change(i, { userId: event.target.value || null })}
                />
              </div>
            )}
            {steps.length > 1 && (
              <Button look="quiet" onClick={() => setSteps(steps.filter((_, at) => at !== i))}>
                Remove<span className="sr-only"> step {i + 1}</span>
              </Button>
            )}
          </li>
        ))}
      </ol>
      {problem && (
        <div className="mt-4">
          <Notice kind="error">{problem}</Notice>
        </div>
      )}
      <div className="mt-5 flex flex-wrap gap-3">
        {steps.length < MAX_STEPS && (
          <Button
            look="plain"
            onClick={() => setSteps([...steps, { approver: 'line_manager', roleId: null, userId: null, minimum: null }])}
          >
            Add a step
          </Button>
        )}
        <Button busy={save.isPending} onClick={() => save.mutate()}>
          Save steps
        </Button>
      </div>
    </Section>
  );
}
