import type { Organisation, PersonRef } from '@hrms/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from './api.ts';

/** One thing from the API. */
export const useGet = <T>(path: string, enabled = true) =>
  useQuery({ queryKey: [path], queryFn: () => api.get<T>(path), enabled });

export const useOrganisation = () => useGet<Organisation>('/organisation');
/** Colleagues with an employee record. */
export const usePeople = () => useGet<PersonRef[]>('/directory/names');
/** Colleagues who can sign in. */
export const useColleagues = () => useGet<PersonRef[]>('/colleagues');

export type Option = readonly [value: string, label: string];
export const toOptions = (items: PersonRef[] = []): Option[] => items.map(({ id, name }) => [id, name]);
export const optionsOf = (labels: Record<string, string>): Option[] => Object.entries(labels);
