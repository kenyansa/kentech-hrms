/** The mark beside the name. `dark` is for dark backgrounds. */
export function Logo({ dark = false }: { dark?: boolean }) {
  return (
    <span className="inline-flex items-center gap-3">
      <img src="/logo-mark.svg" alt="" width={40} height={40} className="size-10" />
      <span className="font-display leading-none">
        <span className={`block text-lg font-bold tracking-tight ${dark ? 'text-white' : 'text-ink'}`}>KenTech</span>
        <span className={`mt-1 block text-[11px] font-semibold tracking-[0.28em] ${dark ? 'text-mint' : 'text-accent'}`}>
          HRMS
        </span>
      </span>
    </span>
  );
}
