import {
  contactInput,
  employeeDetailsInput,
  type EmployeeView,
  profileChangeInput,
  SENSITIVE_FIELDS,
  sensitiveInput,
} from '@hrms/shared';
import type { z } from 'zod';
import { Field, SelectField, TextArea } from '../../components/field.tsx';
import { finish, FormDialog } from '../../components/form-dialog.tsx';
import { api } from '../../lib/api.ts';
import { EMPLOYMENT, SENSITIVE } from '../../lib/labels.ts';
import { optionsOf, toOptions, useOrganisation } from '../../lib/options.ts';
import { useApiForm } from '../../lib/use-api-form.ts';

interface Props {
  employee: EmployeeView;
  onClose: () => void;
}

/** Sends only what changed, so two people editing different details do not undo each other. */
function useDetailsForm(
  { employee, onClose }: Props,
  defaults: z.input<typeof employeeDetailsInput>,
) {
  return useApiForm(employeeDetailsInput, defaults, async (_, changed) => {
    await api.put(`/employees/${employee.id}`, changed);
    finish(onClose, 'Saved.');
  });
}

export const personalDefaults = ({ legalName, preferredName, dateOfBirth, sex, nationality }: EmployeeView) => ({
  legalName,
  preferredName,
  dateOfBirth,
  sex,
  nationality,
});

/** Shared by HR's own form and the employee's request. */
export function PersonalFields({
  form: { register, errors },
}: {
  form: Pick<ReturnType<typeof useApiForm<z.input<typeof profileChangeInput>, object>>, 'register' | 'errors'>;
}) {
  return (
    <>
      <Field label="Legal name" autoComplete="off" error={errors.legalName?.message} {...register('legalName')} />
      <Field
        label="Preferred name"
        autoComplete="off"
        hint="Shown everywhere instead of the legal name, except on official papers."
        error={errors.preferredName?.message}
        {...register('preferredName')}
      />
      <Field label="Date of birth" type="date" error={errors.dateOfBirth?.message} {...register('dateOfBirth')} />
      <SelectField
        label="Sex"
        none="Not given"
        options={[
          ['female', 'Female'],
          ['male', 'Male'],
        ]}
        {...register('sex')}
      />
      <Field label="Nationality" autoComplete="off" error={errors.nationality?.message} {...register('nationality')} />
    </>
  );
}

export function SensitiveFields({
  employee,
  form: { register, errors },
}: {
  employee: EmployeeView;
  form: Pick<ReturnType<typeof useApiForm<z.input<typeof profileChangeInput>, object>>, 'register' | 'errors'>;
}) {
  return SENSITIVE_FIELDS.map((field) => {
    const now = employee.sensitive?.[field];
    return (
      <Field
        key={field}
        label={SENSITIVE[field]}
        autoComplete="off"
        hint={now ? `Now ${now}. Leave empty to keep it.` : 'Not given yet.'}
        error={errors[field]?.message}
        {...register(field)}
      />
    );
  });
}

export function PersonalDialog(props: Props) {
  const defaults = personalDefaults(props.employee);
  const form = useApiForm(profileChangeInput, defaults, async (_, changed) => {
    await api.put(`/employees/${props.employee.id}`, changed);
    finish(props.onClose, 'Saved.');
  });
  return (
    <FormDialog title="Personal details" form={form} submit="Save" onClose={props.onClose}>
      <PersonalFields form={form} />
    </FormDialog>
  );
}

export function SensitiveDialog({ employee, onClose }: Props) {
  const form = useApiForm(sensitiveInput, {}, async (_, changed) => {
    await api.put(`/employees/${employee.id}/sensitive`, changed);
    finish(onClose, 'Saved.');
  });
  return (
    <FormDialog
      title="Identity and payment"
      description="These are encrypted. The employee gets an email if their payment details change."
      form={form}
      submit="Save"
      onClose={onClose}
    >
      <SensitiveFields employee={employee} form={form} />
    </FormDialog>
  );
}

export function ContactDialog({ employee, onClose }: Props) {
  const { personalEmail, phone, address } = employee;
  const form = useApiForm(contactInput, { personalEmail, phone, address }, async (values, changed) => {
    await (employee.isMe ? api.put('/me/contact', values) : api.put(`/employees/${employee.id}`, changed));
    finish(onClose, 'Saved.');
  });
  const { register, errors } = form;
  return (
    <FormDialog title="Contact details" form={form} submit="Save" onClose={onClose}>
      <Field
        label="Personal email"
        type="email"
        autoComplete={employee.isMe ? 'email' : 'off'}
        error={errors.personalEmail?.message}
        {...register('personalEmail')}
      />
      <Field
        label="Phone"
        type="tel"
        autoComplete={employee.isMe ? 'tel' : 'off'}
        error={errors.phone?.message}
        {...register('phone')}
      />
      <TextArea label="Address" error={errors.address?.message} {...register('address')} />
    </FormDialog>
  );
}

export function WorkDialog(props: Props) {
  const { staffNumber, workEmail, workPhone, employmentType, workScheduleId, probationEnd, contractEnd } = props.employee;
  const org = useOrganisation();
  const form = useDetailsForm(props, {
    staffNumber,
    workEmail,
    workPhone,
    employmentType,
    workScheduleId,
    probationEnd,
    contractEnd,
  });
  const { register, errors } = form;
  return (
    <FormDialog
      title="Work details"
      description="Use “Change job” for the branch, department, job title and manager."
      form={form}
      submit="Save"
      onClose={props.onClose}
    >
      <Field label="Staff number" autoComplete="off" error={errors.staffNumber?.message} {...register('staffNumber')} />
      <Field label="Work email" type="email" autoComplete="off" error={errors.workEmail?.message} {...register('workEmail')} />
      <Field label="Work phone" type="tel" autoComplete="off" error={errors.workPhone?.message} {...register('workPhone')} />
      <SelectField label="Contract" options={optionsOf(EMPLOYMENT)} {...register('employmentType')} />
      <div className="grid grid-cols-2 gap-4">
        <Field label="Probation ends" type="date" error={errors.probationEnd?.message} {...register('probationEnd')} />
        <Field label="Contract ends" type="date" error={errors.contractEnd?.message} {...register('contractEnd')} />
      </div>
      <SelectField
        label="Working days"
        none="The company’s usual days"
        options={toOptions(org.data?.schedules.filter((s) => !s.isDefault))}
        {...register('workScheduleId')}
      />
    </FormDialog>
  );
}
