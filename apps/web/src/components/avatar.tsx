import type { PersonRef } from '@hrms/shared';

/** A photo, or initials. The name is always beside it, so screen readers skip both. */
export function Avatar({ person, large }: { person: PersonRef & { hasPhoto: boolean }; large?: boolean }) {
  const size = large ? 'size-20 text-xl' : 'size-11 text-sm';
  if (person.hasPhoto) {
    return (
      <img
        src={`/api/v1/employees/${person.id}/photo`}
        alt=""
        loading="lazy"
        className={`${size} shrink-0 rounded-full object-cover`}
      />
    );
  }
  const names = person.name.split(' ');
  return (
    <span
      aria-hidden
      className={`${size} grid shrink-0 place-items-center rounded-full bg-accent-soft font-semibold text-accent-deep`}
    >
      {(names[0]?.[0] ?? '') + (names.length > 1 ? (names.at(-1)?.[0] ?? '') : '')}
    </span>
  );
}
