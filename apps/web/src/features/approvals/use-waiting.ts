import type { ApprovalRow, Page } from '@hrms/shared';
import { useGet } from '../../lib/options.ts';

/** How many requests wait for this person. */
export const useWaiting = () => useGet<Page<ApprovalRow>>('/approvals?view=inbox').data?.total ?? 0;
