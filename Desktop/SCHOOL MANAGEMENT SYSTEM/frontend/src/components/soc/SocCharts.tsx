'use client';

import React from 'react';
import { useTranslation } from '@/lib/i18n';

export function SocTrendChart({
  data,
}: {
  data: Array<{ day: string; totalEvents: number; highSeverityEvents: number }>;
}) {
  const { t } = useTranslation('operations');
  if (data.length === 0) {
    return (
      <div className="h-52 flex flex-col items-center justify-center text-xs text-slate-400 border border-dashed border-slate-800 rounded-xl">
        <span>{t('socNoEvents7d')}</span>
        <span className="text-[11px] text-slate-500 mt-1">
          {t('socPgTelemetryHint')}
        </span>
      </div>
    );
  }

  const width = 620;
  const height = 210;
  const padL = 36;
  const padR = 16;
  const padT = 18;
  const padB = 28;
  const maxVal = Math.max(4, ...data.map((d) => Math.max(d.totalEvents, d.highSeverityEvents)));

  const mapX = (i: number) =>
    data.length <= 1 ? padL + (width - padL - padR) / 2 : padL + (i / (data.length - 1)) * (width - padL - padR);
  const mapY = (v: number) =>
    height - padB - (v / maxVal) * (height - padT - padB);

  const totalPts = data.map((d, i) => `${mapX(i)},${mapY(d.totalEvents)}`).join(' ');
  const highPts = data.map((d, i) => `${mapX(i)},${mapY(d.highSeverityEvents)}`).join(' ');

  return (
    <div className="w-full overflow-x-auto">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-52">
        {[0, 0.5, 1].map((f) => {
          const val = Math.round(maxVal * f);
          const y = mapY(val);
          return (
            <g key={f}>
              <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="#1e293b" strokeDasharray="4 4" />
              <text x={padL - 8} y={y + 4} textAnchor="end" className="fill-slate-500 text-[10px]">
                {val}
              </text>
            </g>
          );
        })}

        {data.length > 1 && (
          <>
            <polyline fill="none" stroke="#38bdf8" strokeWidth="2.5" points={totalPts} />
            <polyline fill="none" stroke="#f97316" strokeWidth="2.5" points={highPts} />
          </>
        )}

        {data.map((d, i) => (
          <g key={d.day}>
            <circle cx={mapX(i)} cy={mapY(d.totalEvents)} r="4" fill="#38bdf8" />
            <circle cx={mapX(i)} cy={mapY(d.highSeverityEvents)} r="4" fill="#f97316" />
            <text x={mapX(i)} y={height - 8} textAnchor="middle" className="fill-slate-400 text-[10px]">
              {d.day.slice(5)}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}

const SEV_COLORS: Record<string, string> = {
  CRITICAL: '#f43f5e',
  HIGH: '#f97316',
  MEDIUM: '#eab308',
  LOW: '#38bdf8',
  INFORMATIONAL: '#64748b',
};

export function SocAlertDonut({
  distribution,
}: {
  distribution: Array<{ severity: string; count: number }>;
}) {
  const { t } = useTranslation('operations');
  const total = distribution.reduce((acc, item) => acc + item.count, 0);

  if (total === 0) {
    return (
      <div className="h-44 flex flex-col items-center justify-center text-xs text-slate-400 border border-dashed border-slate-800 rounded-xl">
        <span>{t('socZeroAlerts')}</span>
        <span className="text-[11px] text-slate-500 mt-1">{t('socAllControlsNormal')}</span>
      </div>
    );
  }

  const ordered = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFORMATIONAL'].map((sev) => ({
    severity: sev,
    count: distribution.find((d) => d.severity === sev)?.count ?? 0,
  }));

  const radius = 52;
  const circ = 2 * Math.PI * radius;
  let offset = 0;

  return (
    <div className="flex items-center gap-6">
      <div className="relative w-36 h-36 shrink-0">
        <svg viewBox="0 0 140 140" className="w-full h-full -rotate-90">
          <circle cx="70" cy="70" r={radius} fill="none" stroke="#1e293b" strokeWidth="14" />
          {ordered.map((item) => {
            if (item.count === 0) return null;
            const seg = (item.count / total) * circ;
            const dashOffset = -offset;
            offset += seg;
            return (
              <circle
                key={item.severity}
                cx="70"
                cy="70"
                r={radius}
                fill="none"
                stroke={SEV_COLORS[item.severity] || '#38bdf8'}
                strokeWidth="14"
                strokeDasharray={`${seg} ${circ - seg}`}
                strokeDashoffset={dashOffset}
              />
            );
          })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-2xl font-bold text-white">{total}</span>
          <span className="text-[10px] uppercase tracking-wider text-slate-400">{t('common:total')}</span>
        </div>
      </div>

      <div className="flex-1 space-y-2 text-xs">
        {ordered.map((item) => (
          <div key={item.severity} className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span
                className="h-2.5 w-2.5 rounded-full"
                style={{ backgroundColor: SEV_COLORS[item.severity] }}
              />
              <span className="text-slate-300 capitalize">{item.severity.toLowerCase()}</span>
            </div>
            <span className="font-semibold text-white">
              {item.count} ({Math.round((item.count / total) * 100)}%)
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
