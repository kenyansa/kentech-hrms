import { companyInput, type CompanySettings } from '@hrms/shared';
import { PageTitle } from '../../components/app-layout.tsx';
import { Button } from '../../components/button.tsx';
import { CheckField, Field, SelectField } from '../../components/field.tsx';
import { Loading, Notice } from '../../components/notice.tsx';
import { announce } from '../../lib/announce.ts';
import { api, messageOf } from '../../lib/api.ts';
import { type Option, useGet } from '../../lib/options.ts';
import { refresh } from '../../lib/session.ts';
import { useApiForm } from '../../lib/use-api-form.ts';

const ZONES = Intl.supportedValuesOf('timeZone').map((zone): Option => [zone, zone.replaceAll('_', ' ')]);

export function CompanyPage() {
  const company = useGet<CompanySettings>('/company');
  return (
    <>
      <PageTitle title="Company" intro="Changes apply at once." />
      {company.error && <Notice kind="error">{messageOf(company.error)}</Notice>}
      {company.isPending && <Loading />}
      {company.data && <CompanyForm company={company.data} />}
    </>
  );
}

function CompanyForm({ company }: { company: CompanySettings }) {
  const { register, onSubmit, errors, error, busy } = useApiForm(companyInput, company, async (values) => {
    await api.put('/company', values);
    announce('Saved.');
    void refresh();
  });
  return (
    <form
      noValidate
      onSubmit={(event) => void onSubmit(event)}
      className="max-w-xl space-y-5 rounded-xl border border-line bg-white p-5"
    >
      <Field label="Company name" error={errors.name?.message} {...register('name')} />
      <SelectField
        label="Time zone"
        hint="Decides when a day starts and ends."
        options={ZONES}
        error={errors.timeZone?.message}
        {...register('timeZone')}
      />
      <div>
        <CheckField
          label="Everyone must use two-factor login"
          hint="Owners, HR and finance always must."
          {...register('requireTwoFactor')}
        />
        <CheckField label="Suspended people can still sign in" {...register('suspendedCanSignIn')} />
        <CheckField label="Suspended people still earn leave" {...register('suspendedEarnsLeave')} />
      </div>
      {error && <Notice kind="error">{messageOf(error)}</Notice>}
      <Button type="submit" busy={busy}>
        Save
      </Button>
    </form>
  );
}
