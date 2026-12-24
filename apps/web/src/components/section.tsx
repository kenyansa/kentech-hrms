import type { ReactNode } from 'react';

/** A titled box. */
export function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-line bg-white p-5">
      <div className="mb-3 flex min-h-10 flex-wrap items-center justify-between gap-3">
        <h2 className="text-base">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Pairs of labels and values. Empty ones say so, so nobody wonders whether they failed to load. */
export function Details({ items }: { items: [label: string, value: ReactNode][] }) {
  return (
    <dl className="divide-y divide-line text-sm">
      {items.map(([label, value]) => (
        <div key={label} className="py-2.5 sm:grid sm:grid-cols-[12rem_1fr] sm:gap-4">
          <dt className="text-muted">{label}</dt>
          <dd className="break-words whitespace-pre-line">{value || <span className="text-muted">Not given</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

export const Empty = ({ children }: { children: ReactNode }) => <p className="py-2 text-sm text-muted">{children}</p>;
