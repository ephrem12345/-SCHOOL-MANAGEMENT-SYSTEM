'use client';

import React, { useState } from 'react';
import { useTranslation } from '@/lib/i18n';

export interface TrendPoint {
  label: string;
  primary: number;
  secondary: number;
}

interface OverviewSplineChartProps {
  title: string;
  primaryLabel: string;
  secondaryLabel: string;
  data: TrendPoint[];
}

function buildSmoothPath(points: Array<{ x: number; y: number }>): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0]!.x} ${points[0]!.y}`;
  let d = `M ${points[0]!.x} ${points[0]!.y}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i]!;
    const p1 = points[i + 1]!;
    const cx = (p0.x + p1.x) / 2;
    d += ` C ${cx} ${p0.y}, ${cx} ${p1.y}, ${p1.x} ${p1.y}`;
  }
  return d;
}

export function OverviewSplineChart({
  title,
  primaryLabel,
  secondaryLabel,
  data,
}: OverviewSplineChartProps) {
  const { t } = useTranslation('operations');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const width = 640;
  const height = 220;
  const padLeft = 40;
  const padRight = 20;
  const padTop = 26;
  const padBottom = 30;

  const minY = 60;
  const maxY = 100;

  const mapX = (idx: number) =>
    data.length <= 1
      ? padLeft
      : padLeft + (idx / (data.length - 1)) * (width - padLeft - padRight);
  const mapY = (val: number) => {
    const clamped = Math.max(minY, Math.min(maxY, val));
    return (
      height -
      padBottom -
      ((clamped - minY) / (maxY - minY)) * (height - padTop - padBottom)
    );
  };

  const primaryPts = data.map((d, i) => ({ x: mapX(i), y: mapY(d.primary) }));
  const secondaryPts = data.map((d, i) => ({ x: mapX(i), y: mapY(d.secondary) }));

  const primaryLine = buildSmoothPath(primaryPts);
  const secondaryLine = buildSmoothPath(secondaryPts);
  const areaPath =
    primaryPts.length > 1
      ? `${primaryLine} L ${primaryPts[primaryPts.length - 1]!.x} ${
          height - padBottom
        } L ${primaryPts[0]!.x} ${height - padBottom} Z`
      : '';

  const activeIdx = hoverIdx ?? (data.length > 0 ? data.length - 1 : null);
  const activePoint = activeIdx !== null ? data[activeIdx] : null;
  const activeCoord = activeIdx !== null ? primaryPts[activeIdx] : null;

  return (
    <div className="executive-card p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <h3 className="text-base font-bold text-slate-900">{title}</h3>
        <div className="flex items-center gap-4 text-xs font-medium text-slate-600">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-indigo-600" />
            {primaryLabel}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-violet-300" />
            {secondaryLabel}
          </span>
        </div>
      </div>

      {data.length === 0 ? (
        <div className="h-52 flex items-center justify-center text-sm text-slate-400">
          {t('chartNoTrendData')}
        </div>
      ) : (
        <div className="relative w-full overflow-x-auto">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-full h-56 overflow-visible"
          >
            <defs>
              <linearGradient id="amhsmsAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#4f46e5" stopOpacity="0.18" />
                <stop offset="100%" stopColor="#4f46e5" stopOpacity="0.0" />
              </linearGradient>
            </defs>

            {[60, 70, 80, 90, 100].map((tick) => {
              const y = mapY(tick);
              return (
                <g key={tick}>
                  <line
                    x1={padLeft}
                    y1={y}
                    x2={width - padRight}
                    y2={y}
                    stroke="#e2e8f0"
                    strokeDasharray="4 4"
                  />
                  <text
                    x={padLeft - 8}
                    y={y + 4}
                    textAnchor="end"
                    className="fill-slate-400 text-[10px]"
                  >
                    {tick}%
                  </text>
                </g>
              );
            })}

            {areaPath && <path d={areaPath} fill="url(#amhsmsAreaGrad)" />}
            {secondaryLine && (
              <path
                d={secondaryLine}
                fill="none"
                stroke="#c4b5fd"
                strokeWidth="2.5"
                strokeLinecap="round"
              />
            )}
            {primaryLine && (
              <path
                d={primaryLine}
                fill="none"
                stroke="#4338ca"
                strokeWidth="3"
                strokeLinecap="round"
              />
            )}

            {data.map((d, idx) => {
              const pt = primaryPts[idx]!;
              const showLabel =
                idx === 0 ||
                idx === data.length - 1 ||
                idx % Math.max(1, Math.floor(data.length / 5)) === 0;
              return (
                <g key={d.label}>
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={activeIdx === idx ? 5 : 3}
                    fill={activeIdx === idx ? '#312e81' : '#ffffff'}
                    stroke="#4338ca"
                    strokeWidth="2"
                    className="cursor-pointer"
                    onMouseEnter={() => setHoverIdx(idx)}
                  />
                  <rect
                    x={pt.x - 14}
                    y={padTop}
                    width={28}
                    height={height - padTop - padBottom}
                    fill="transparent"
                    className="cursor-pointer"
                    onMouseEnter={() => setHoverIdx(idx)}
                  />
                  {showLabel && (
                    <text
                      x={pt.x}
                      y={height - 8}
                      textAnchor="middle"
                      className="fill-slate-500 text-[10px]"
                    >
                      {d.label}
                    </text>
                  )}
                </g>
              );
            })}

            {activePoint && activeCoord && (
              <g transform={`translate(${Math.min(width - 96, Math.max(40, activeCoord.x - 42))}, ${Math.max(4, activeCoord.y - 34)})`}>
                <rect width="84" height="24" rx="8" fill="#0f172a" />
                <text
                  x="42"
                  y="16"
                  textAnchor="middle"
                  className="fill-white text-[11px] font-semibold"
                >
                  {activePoint.primary}% / {activePoint.secondary}%
                </text>
              </g>
            )}
          </svg>
        </div>
      )}
    </div>
  );
}
