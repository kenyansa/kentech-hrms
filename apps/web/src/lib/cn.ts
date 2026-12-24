import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

/** Joins class names; a later one replaces an earlier one that sets the same thing. */
export const cn = (...classes: ClassValue[]) => twMerge(clsx(classes));
