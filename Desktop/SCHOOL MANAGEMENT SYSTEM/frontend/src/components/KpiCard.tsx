import React from 'react';
import { TrendingUp, TrendingDown } from 'lucide-react';

interface KpiCardProps {
  title: string;
  value: string | number;
  subtitle?: string;
  trend?: string;
  positive?: boolean;
  tone?: 'indigo' | 'violet' | 'emerald' | 'sky' | 'amber';
  icon: React.ReactNode;
}

const TONE_MAP = {
  indigo: 'bg-indigo-50 text-indigo-600',
  violet: 'bg-violet-50 text-violet-600',
  emerald: 'bg-emerald-50 text-emerald-600',
  sky: 'bg-sky-50 text-sky-600',
  amber: 'bg-amber-50 text-amber-600',
};

export function KpiCard({
  title,
  value,
  subtitle,
  trend,
  positive = true,
  tone = 'indigo',
  icon,
}: KpiCardProps) {
  return (
    <div className="executive-card p-5 flex items-center gap-4 hover:shadow-md transition-shadow">
      <div
        className={`h-12 w-12 shrink-0 rounded-2xl flex items-center justify-center ${TONE_MAP[tone]}`}
      >
        {icon}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium text-slate-500 truncate">{title}</p>
        <p className="text-2xl font-bold text-slate-900 tracking-tight mt-0.5">
          {value}
        </p>
        <div className="flex items-center gap-2 mt-1">
          {trend && (
            <span
              className={`inline-flex items-center gap-0.5 text-xs font-semibold ${
                positive ? 'text-emerald-600' : 'text-rose-600'
              }`}
            >
              {positive ? (
                <TrendingUp className="w-3 h-3" />
              ) : (
                <TrendingDown className="w-3 h-3" />
              )}
              {trend}
            </span>
          )}
          {subtitle && (
            <span className="text-[11px] text-slate-400 truncate">
              {subtitle}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
