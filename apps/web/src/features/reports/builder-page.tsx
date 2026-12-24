import {
  type BuilderSetup,
  CONDITION_LABELS,
  type ConditionKind,
  type Dataset,
  type DatasetInfo,
  NO_FILTERS,
  type ReportDefinition,
  type ReportField,
  type ReportResult,
  type SavedReportInput,
} from '@hrms/shared';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, X } from 'lucide-react';
import { useDeferredValue, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { PageTitle, useSignedIn } from '../../components/app-layout.tsx';
import { Button } from '../../components/button.tsx';
import { CheckField, CheckGroup, Field, SelectField } from '../../components/field.tsx';
import { Loading, Notice } from '../../components/notice.tsx';
import { Empty, Section } from '../../components/section.tsx';
import { announce } from '../../lib/announce.ts';
import { api, messageOf } from '../../lib/api.ts';
import type { Option } from '../../lib/options.ts';
import { useGet } from '../../lib/options.ts';
import { refresh } from '../../lib/session.ts';
import { ExportButtons } from './export-buttons.tsx';
import { PeopleFields, PeriodFields } from './report-filters.tsx';
import { Notes } from './report-page.tsx';
import { ReportTable } from './report-table.tsx';

export function BuilderPage() {
  const { id } = useParams();
  const setup = useGet<BuilderSetup>('/reports/fields');
  const saved = useGet<SavedReportInput>(`/reports/saved/${id}`, id !== undefined);
  const error = setup.error ?? saved.error;
  if (error) return <Notice kind="error">{messageOf(error)}</Notice>;
  if (!setup.data || (id && !saved.data)) return <Loading />;
  // Keyed, so that opening another report starts the form again.
  return <Builder key={id} id={id} setup={setup.data} saved={saved.data} />;
}

const isDate = ({ type }: ReportField) => type === 'date' || type === 'time';
const fieldOptions = (fields: ReportField[]): Option[] => fields.map(({ key, label }) => [key, label]);

/** Something sensible to look at as soon as a dataset is chosen. */
const startWith = ({ key, fields, undated }: DatasetInfo): ReportDefinition => ({
  dataset: key,
  columns: fields.filter((f) => !f.secret).slice(0, 5).map((f) => f.key),
  dateField: undated === null ? (fields.find(isDate)?.key ?? null) : null,
  period: { name: 'this_month' },
  filters: NO_FILTERS,
  conditions: [],
  groupBy: null,
  summary: false,
  sort: null,
});

function Builder({ id, setup, saved }: { id?: string; setup: BuilderSetup; saved?: SavedReportInput }) {
  const me = useSignedIn();
  const navigate = useNavigate();
  const [name, setName] = useState(saved?.name ?? '');
  const [roleIds, setRoleIds] = useState(saved?.roleIds ?? []);
  const [definition, setDefinition] = useState(() => saved?.definition ?? startWith(setup.datasets[0]!));
  const change = (next: Partial<ReportDefinition>) => setDefinition({ ...definition, ...next });
  const dataset = setup.datasets.find((d) => d.key === definition.dataset);
  const report = { kind: 'custom', name, definition } as const;
  const shown = useDeferredValue(definition);
  // A condition that is still being typed would only show an error.
  const ready = shown.columns.length > 0 && shown.conditions.every((c) => c.value !== '' || !needsValue(c.kind));
  const preview = useQuery({
    queryKey: ['/reports/run', 'preview', shown],
    queryFn: () => api.post<ReportResult>('/reports/run', { report: { kind: 'custom', definition: shown } }),
    placeholderData: keepPreviousData,
    enabled: ready,
  });
  const save = useMutation({
    mutationFn: () => {
      const body: SavedReportInput = { name, definition, roleIds };
      return id ? api.put(`/reports/saved/${id}`, body).then(() => ({ id })) : api.post<{ id: string }>('/reports/saved', body);
    },
    onSuccess: async (made) => {
      announce('Report saved.');
      void refresh();
      await navigate(`/app/reports/saved/${made.id}`);
    },
  });
  if (!dataset) return <Notice kind="error">This report uses details that you may no longer see.</Notice>;

  const { fields } = dataset;
  const open = fields.filter((f) => !f.secret);
  const labelOf = (key: string) => fields.find((f) => f.key === key)?.label ?? key;
  const move = (from: number, to: number) => {
    const columns = [...definition.columns];
    columns.splice(to, 0, ...columns.splice(from, 1));
    change({ columns });
  };
  return (
    <div className="space-y-5">
      <Link to="/app/reports" className="inline-block py-1 text-sm text-accent underline">
        Reports
      </Link>
      <PageTitle title={id ? 'Change a report' : 'Build a report'} intro="What you choose shows below as you go." />
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
        <Section title="What to show">
          <div className="space-y-4">
            <SelectField
              label="Subject"
              options={setup.datasets.map((d) => [d.key, d.label] as const)}
              value={definition.dataset}
              onChange={(event) => setDefinition(startWith(setup.datasets.find((d) => d.key === (event.target.value as Dataset))!))}
            />
            <div>
              <h3 className="mb-1 text-sm font-medium">Columns, in order</h3>
              {definition.columns.length === 0 && <Empty>Add at least one.</Empty>}
              <ol className="divide-y divide-line rounded-lg border border-line text-sm">
                {definition.columns.map((key, i) => (
                  <li key={key} className="flex items-center justify-between gap-2 pl-3">
                    {labelOf(key)}
                    <span className="flex">
                      <IconButton label={`Move ${labelOf(key)} up`} disabled={i === 0} onClick={() => move(i, i - 1)}>
                        <ArrowUp size={16} aria-hidden />
                      </IconButton>
                      <IconButton label={`Move ${labelOf(key)} down`} disabled={i === definition.columns.length - 1} onClick={() => move(i, i + 1)}>
                        <ArrowDown size={16} aria-hidden />
                      </IconButton>
                      <IconButton label={`Remove ${labelOf(key)}`} onClick={() => change({ columns: definition.columns.filter((c) => c !== key) })}>
                        <X size={16} aria-hidden />
                      </IconButton>
                    </span>
                  </li>
                ))}
              </ol>
            </div>
            <SelectField
              label="Add a column"
              none="Choose a column"
              options={fieldOptions(fields.filter((f) => !definition.columns.includes(f.key)))}
              value=""
              onChange={(event) => event.target.value && change({ columns: [...definition.columns, event.target.value] })}
            />
          </div>
        </Section>
        <Section title="Order and totals">
          <div className="space-y-4">
            <SelectField
              label="Sort by"
              none="The usual order"
              options={fieldOptions(open)}
              value={definition.sort?.field ?? ''}
              onChange={(event) => change({ sort: event.target.value ? { field: event.target.value, down: definition.sort?.down ?? false } : null })}
            />
            {definition.sort && (
              <CheckField
                label="Largest, latest or last first"
                checked={definition.sort.down}
                onChange={(event) => change({ sort: { ...definition.sort!, down: event.target.checked } })}
              />
            )}
            <SelectField
              label="Group by"
              none="No groups"
              options={fieldOptions(open.filter((f) => f.type === 'text'))}
              value={definition.groupBy ?? ''}
              onChange={(event) => change({ groupBy: event.target.value || null, summary: event.target.value ? definition.summary : false })}
            />
            {definition.groupBy && (
              <CheckField label="Only the totals of each group" checked={definition.summary} onChange={(event) => change({ summary: event.target.checked })} />
            )}
          </div>
        </Section>
        <Section title="Which rows">
          <div className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-2">
            <SelectField
              label="Date to use"
              none={dataset.undated ?? undefined}
              options={fieldOptions(fields.filter(isDate))}
              value={definition.dateField ?? ''}
              onChange={(event) => change({ dateField: event.target.value || null })}
            />
            <PeriodFields period={definition.period} today={me.today} onChange={(period) => change({ period })} />
            {dataset.key !== 'audit' && (
              <PeopleFields filters={definition.filters} onChange={(filters) => change({ filters: { ...definition.filters, ...filters } })} />
            )}
          </div>
          <Conditions fields={fields} value={definition.conditions} onChange={(conditions) => change({ conditions })} />
        </Section>
        <Section title="Save it">
          <form
            noValidate
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              save.mutate();
            }}
          >
            <Field label="Name" autoComplete="off" value={name} onChange={(event) => setName(event.target.value)} />
            <CheckGroup label="Share with (optional)">
              {setup.roles.map((role) => (
                <CheckField
                  key={role.id}
                  label={role.name}
                  checked={roleIds.includes(role.id)}
                  onChange={(event) => setRoleIds(event.target.checked ? [...roleIds, role.id] : roleIds.filter((r) => r !== role.id))}
                />
              ))}
            </CheckGroup>
            <p className="text-sm text-muted">Others get this report and not your data. Each sees only what they may see.</p>
            {save.error && <Notice kind="error">{messageOf(save.error)}</Notice>}
            <Button type="submit" busy={save.isPending}>
              Save report
            </Button>
          </form>
        </Section>
      </div>
      <section aria-label="Preview" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg">Preview</h2>
          <ExportButtons send={(format) => api.post('/reports/exports', { report, format })} />
        </div>
        {preview.error && <Notice kind="error">{messageOf(preview.error)}</Notice>}
        {preview.isFetching && !preview.data && <Loading />}
        {preview.data && !preview.error && (
          <div aria-busy={preview.isFetching} className={preview.isPlaceholderData ? 'space-y-4 opacity-60' : 'space-y-4'}>
            <Notes report={preview.data} />
            <ReportTable report={preview.data} />
          </div>
        )}
      </section>
    </div>
  );
}

function IconButton({ label, ...props }: { label: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button type="button" aria-label={label} title={label} {...props} className="grid size-11 place-items-center rounded-lg text-muted hover:bg-page disabled:opacity-30" />;
}

const needsValue = (kind: ConditionKind) => kind !== 'empty' && kind !== 'not_empty';
const kindsFor = ({ type, secret, choices }: ReportField): ConditionKind[] =>
  secret ? ['empty', 'not_empty'] : choices ? ['is', 'empty', 'not_empty'] : type === 'text' ? ['contains', 'is', 'empty', 'not_empty'] : ['at_least', 'at_most', 'is', 'empty', 'not_empty'];

type Condition = ReportDefinition['conditions'][number];
function Conditions({ fields, value, onChange }: { fields: ReportField[]; value: Condition[]; onChange: (value: Condition[]) => void }) {
  const set = (at: number, next: Partial<Condition>) => onChange(value.map((c, i) => (i === at ? { ...c, ...next } : c)));
  return (
    <div className="mt-5 space-y-4">
      {value.map((condition, i) => {
        const field = fields.find((f) => f.key === condition.field);
        if (!field) return null;
        const input = { label: 'Value', value: condition.value };
        return (
          <fieldset key={i} className="space-y-3 rounded-lg border border-line p-4">
            <legend className="px-1 text-sm font-medium">{field.label}</legend>
            <SelectField
              label="Condition"
              options={kindsFor(field).map((kind) => [kind, CONDITION_LABELS[kind]] as const)}
              value={condition.kind}
              onChange={(event) => set(i, { kind: event.target.value as ConditionKind })}
            />
            {needsValue(condition.kind) &&
              (field.choices ? (
                <SelectField {...input} none="Choose one" options={field.choices.map((c) => [c, c] as const)} onChange={(event) => set(i, { value: event.target.value })} />
              ) : (
                <Field
                  {...input}
                  type={isDate(field) ? 'date' : 'text'}
                  inputMode={field.type === 'text' || isDate(field) ? undefined : 'decimal'}
                  onChange={(event) => set(i, { value: event.target.value })}
                />
              ))}
            <Button look="quiet" onClick={() => onChange(value.filter((_, n) => n !== i))}>
              Remove<span className="sr-only"> the condition on {field.label}</span>
            </Button>
          </fieldset>
        );
      })}
      <SelectField
        label="Add a condition"
        none="Choose what it is about"
        options={fieldOptions(fields)}
        value=""
        onChange={(event) => {
          const field = fields.find((f) => f.key === event.target.value);
          if (field) onChange([...value, { field: field.key, kind: kindsFor(field)[0]!, value: '' }]);
        }}
      />
    </div>
  );
}
