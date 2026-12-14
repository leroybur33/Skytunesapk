import React from 'react';
import { ChevronDown } from 'lucide-react';

interface SettingsSelectProps extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'className'> {
  id: string;
  label?: React.ReactNode;
  valueBadge?: React.ReactNode;
  hint?: React.ReactNode;
  containerClassName?: string;
  selectClassName?: string;
  trailingSlot?: React.ReactNode;
}

export const SettingsSelect: React.FC<SettingsSelectProps> = ({
  id,
  label,
  valueBadge,
  hint,
  containerClassName = '',
  selectClassName = '',
  trailingSlot,
  children,
  ...selectProps
}) => {
  return (
    <div className={`flex flex-col gap-1.5 ${containerClassName}`.trim()}>
      {(label || valueBadge) && (
        <div className="flex items-center justify-between gap-2">
          {label ? (
            <label
              htmlFor={id}
              className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-100"
            >
              {label}
            </label>
          ) : (
            <span />
          )}
          {valueBadge && (
            <span className="font-mono text-xs font-semibold neon-text tabular-nums shrink-0">
              {valueBadge}
            </span>
          )}
        </div>
      )}

      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <select
            id={id}
            {...selectProps}
            className={`skytunes-select skytunes-gpu-layer min-h-[44px] w-full appearance-none truncate rounded-xl border border-slate-300 bg-white py-2.5 pl-3.5 pr-10 text-sm font-medium text-slate-900 shadow-xs transition-colors hover:border-slate-400 focus:border-[rgb(var(--neon-rgb))] focus:outline-none focus:ring-2 focus:ring-[rgb(var(--neon-rgb)/0.25)] disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:border-slate-600 ${selectClassName}`.trim()}
          >
            {children}
          </select>
          <ChevronDown
            className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500 dark:text-slate-400"
            aria-hidden="true"
          />
        </div>
        {trailingSlot}
      </div>

      {hint && (
        <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">{hint}</p>
      )}
    </div>
  );
};
