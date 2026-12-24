import { z } from 'zod';
import { dateOnly } from './dates.ts';
import { EMPLOYMENT_TYPES } from './people.ts';

export const nameText = z.string().trim().min(1, 'This is required').max(120, 'Use at most 120 characters');
/** An ID chosen from a list, where an empty choice means none. */
export const optionalId = z.union([z.literal('').transform(() => null), z.uuid()]).nullable();

export const companyInput = z.object({
  name: nameText,
  timeZone: z.string().refine((zone) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: zone });
      return true;
    } catch {
      return false;
    }
  }, 'Choose a time zone'),
  requireTwoFactor: z.boolean(),
  suspendedCanSignIn: z.boolean(),
  suspendedEarnsLeave: z.boolean(),
});
export type CompanySettings = z.infer<typeof companyInput>;

export const namedInput = z.object({ name: nameText });

export const departmentInput = z.object({
  name: nameText,
  parentId: optionalId,
  approvedHeadcount: z.number('Enter a whole number').int('Enter a whole number').min(0).max(100_000).nullable(),
});

export const scheduleInput = z.object({
  name: nameText,
  workDays: z.array(z.number().int().min(1).max(7)).min(1, 'Choose at least one day').max(7),
});

export const holidayInput = z.object({ name: nameText, date: dateOnly, branchId: optionalId });
export const holidayYearInput = z.object({ year: z.number().int().min(2020).max(2100) });

export const DOCUMENT_VISIBILITY = ['employee_and_hr', 'hr_only'] as const;
export const documentTypeInput = z.object({
  name: nameText,
  requiredFor: z.array(z.enum(EMPLOYMENT_TYPES)),
  expires: z.boolean(),
  visibility: z.enum(DOCUMENT_VISIBILITY),
  aboutRelative: z.boolean(),
});
export type DocumentTypeInput = z.infer<typeof documentTypeInput>;

const EVERYONE = [...EMPLOYMENT_TYPES];
const STAFF = EVERYONE.filter((type) => type !== 'intern');
const type = (name: string, more: Partial<DocumentTypeInput> = {}): DocumentTypeInput => ({
  name,
  requiredFor: [],
  expires: false,
  visibility: 'employee_and_hr',
  aboutRelative: false,
  ...more,
});

/** Given to every new company, which can change them. */
export const STARTING_DOCUMENT_TYPES = [
  type('National ID or passport', { requiredFor: EVERYONE }),
  type('KRA PIN certificate', { requiredFor: EVERYONE }),
  type('NSSF', { requiredFor: STAFF }),
  type('SHA', { requiredFor: STAFF }),
  type('Signed contract', { requiredFor: EVERYONE }),
  type('Academic certificate'),
  type('Work permit', { expires: true }),
  type('Beneficiary ID', { aboutRelative: true }),
  type('Birth certificate', { aboutRelative: true }),
  type('Marriage certificate', { aboutRelative: true }),
];

export interface Named {
  id: string;
  name: string;
}
export interface DepartmentView extends Named {
  parentId: string | null;
  approvedHeadcount: number | null;
  /** People in this department and those below it. */
  headcount: number;
  /** Null when no headcount is approved. */
  vacancies: number | null;
}
export interface ScheduleView extends Named {
  workDays: number[];
  isDefault: boolean;
}
export interface HolidayView extends Named {
  date: string;
  branchId: string | null;
}
export interface DocumentTypeView extends DocumentTypeInput, Named {}

/** Everything needed to fill in choices. Archived items are left out. */
export interface Organisation {
  branches: Named[];
  departments: DepartmentView[];
  jobTitles: Named[];
  schedules: ScheduleView[];
}
