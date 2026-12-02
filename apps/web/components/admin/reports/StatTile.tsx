interface Props {
  label: string;
  value: string;
  hint?: string;
  variant?: 'standalone' | 'grouped' | 'featured';
}

/** Contrat "stat tile" du skill dataviz : label (sans deux-points) + valeur (sans semibold) + hint optionnel. */
export function StatTile({ label, value, hint, variant = 'standalone' }: Props) {
  const featured = variant === 'featured';
  const surface = variant === 'standalone' ? 'rounded-xl border border-neutral-200' : '';

  return (
    <div className={`min-w-0 p-4 sm:p-5 ${surface} ${featured ? 'col-span-full bg-brand-950 text-white xl:col-span-1' : 'bg-white text-neutral-900'}`}>
      <p className={`text-sm font-medium ${featured ? 'text-signal-300' : 'text-neutral-600'}`}>{label}</p>
      <p className={`mt-2 font-display font-bold tabular-nums [overflow-wrap:anywhere] ${featured ? 'text-3xl' : 'text-xl text-brand-900 sm:text-2xl'}`}>{value}</p>
      {hint && <p className={`mt-1 text-xs ${featured ? 'text-white/80' : 'text-neutral-600'}`}>{hint}</p>}
    </div>
  );
}
