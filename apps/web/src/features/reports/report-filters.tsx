import { type Period, PERIOD_LABELS, PERIODS, type PeriodName, type ReportFilters } from '@hrms/shared';
import { EMPLOYMENT, STATUS } from '@hrms/shared/labels';
import { Field, SelectField } from '../../components/field.tsx';
import { type Option, optionsOf, toOptions, useOrganisation, usePeople } from '../../lib/options.ts';

export function PeriodFields({ period, today, onChange }: { period: Period; today: string; onChange: (period: Period) => void }) {
  return (
    <>
      <SelectField
        label="Period"
        options={PERIODS.map((name) => [name, PERIOD_LABELS[name]] as const)}
        value={period.name}
        onChange={(event) => {
          const name = event.target.value as PeriodName;
          onChange(name === 'custom' ? { name, from: `${today.slice(0, 7)}-01`, to: today } : { name });
        }}
      />
      {period.name === 'custom' && (
        <>
          <Field label="From" type="date" value={period.from} max={period.to} onChange={(event) => event.target.value && onChange({ ...period, from: event.target.value })} />
          <Field label="To" type="date" value={period.to} min={period.from} onChange={(event) => event.target.value && onChange({ ...period, to: event.target.value })} />
        </>
      )}
    </>
  );
}

const STATUSES: Option[] = [...optionsOf(STATUS), ['on_leave', 'On leave']];
const CURRENT = Object.keys(STATUS).filter((status) => status !== 'exited') as ReportFilters['statuses'];
const isCurrent = (statuses: string[]) => statuses.length === CURRENT.length && CURRENT.every((s) => statuses.includes(s));

/** One choice for each filter. The API takes several, but one is what people nearly always want. */
export function PeopleFields({ filters, onChange }: { filters: ReportFilters; onChange: (change: Partial<ReportFilters>) => void }) {
  const places = useOrganisation().data;
  const people = usePeople().data;
  const one = (label: string, none: string, name: 'departmentIds' | 'branchIds' | 'jobTitleIds' | 'managerIds', options: Option[]) => (
    <SelectField label={label} none={none} options={options} value={filters[name][0] ?? ''} onChange={(event) => onChange({ [name]: event.target.value ? [event.target.value] : [] })} />
  );
  const { statuses } = filters;
  return (
    <>
      {one('Department', 'Every department', 'departmentIds', toOptions(places?.departments))}
      {one('Branch', 'Every branch', 'branchIds', toOptions(places?.branches))}
      {one('Job title', 'Every job title', 'jobTitleIds', toOptions(places?.jobTitles))}
      {one('Manager', 'Every manager', 'managerIds', toOptions(people))}
      <SelectField
        label="Status"
        none="Everyone, with leavers"
        options={[['current', 'Everyone who works here'], ...STATUSES]}
        value={isCurrent(statuses) ? 'current' : (statuses[0] ?? '')}
        onChange={({ target: { value } }) =>
          onChange({ statuses: value === '' ? [] : value === 'current' ? CURRENT : [value as ReportFilters['statuses'][number]] })
        }
      />
      <SelectField
        label="Employment type"
        none="Every type"
        options={optionsOf(EMPLOYMENT)}
        value={filters.employmentTypes[0] ?? ''}
        onChange={({ target: { value } }) => onChange({ employmentTypes: value ? [value as ReportFilters['employmentTypes'][number]] : [] })}
      />
    </>
  );
}
