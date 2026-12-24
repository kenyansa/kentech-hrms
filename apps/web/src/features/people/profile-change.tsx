import { type EmployeeView, type ProfileChanges, profileChangeInput } from '@hrms/shared';
import { finish, FormDialog } from '../../components/form-dialog.tsx';
import { api } from '../../lib/api.ts';
import { useGet } from '../../lib/options.ts';
import { useApiForm } from '../../lib/use-api-form.ts';
import { personalDefaults, PersonalFields, SensitiveFields } from './details-dialogs.tsx';

interface MyRequest {
  id: string;
  state: 'pending' | 'returned';
  comment: string | null;
  changes: ProfileChanges;
}

/** My open request to change my details, if there is one. */
export const useMyRequest = (isMe: boolean) =>
  useGet<{ request: MyRequest | null }>('/me/profile-change', isMe).data?.request ?? undefined;

interface Props {
  employee: EmployeeView;
  request?: MyRequest;
  onClose: () => void;
}

export function ProfileChangeDialog({ employee, request, onClose }: Props) {
  const asked = request?.changes ?? {};
  const form = useApiForm(profileChangeInput, { ...personalDefaults(employee), ...asked }, async (_, changed) => {
    // A corrected request sends again what it asked for, with the corrections on top.
    await api.put('/me/profile-change', { ...asked, ...changed });
    finish(onClose, 'Your request is sent.');
  });
  return (
    <FormDialog
      title="Ask for a change"
      description={request?.comment ?? 'Your record changes once this is approved. You get an email if your payment details change.'}
      form={form}
      submit="Send request"
      onClose={onClose}
    >
      <PersonalFields form={form} />
      <SensitiveFields employee={employee} form={form} />
    </FormDialog>
  );
}
