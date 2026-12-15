import { useMemo } from 'react';
import type { SparklinePoint } from '../types/market';

interface SparklineChartProps {
  data: SparklinePoint[];
  positive: boolean;
  id: string;
  widthClass?: string;
}

export function SparklineChart({
  data,
  positive,
  id,
  widthClass = 'w-14 xl:w-16',
}: SparklineChartProps) {
  const strokeColor = positive ? '#8DC63F' : '#F16D75';
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '_');
  const gradientId = `spark-${safeId}`;

  const { linePath, areaPath } = useMemo(() => {
    if (!data || data.length < 2) return { linePath: '', areaPath: '' };
    const prices = data.map((d) => d.price).filter((p) => Number.isFinite(p));
    if (prices.length < 2) return { linePath: '', areaPath: '' };

    const min = Math.min(...prices);
    const max = Math.max(...prices);
    const range = max - min || max * 0.01 || 1;
    const w = 64;
    const h = 28;
    const padY = 3;

    const coords = prices.map((p, idx) => {
      const x = (idx / (prices.length - 1)) * w;
      const y = padY + ((max - p) / range) * (h - padY * 2);
      return { x, y };
    });

    const line = coords
      .map((c, idx) => `${idx === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
      .join(' ');
    const area = `${line} L${w},${h} L0,${h} Z`;
    return { linePath: line, areaPath: area };
  }, [data]);

  if (!linePath) {
    return (
      <div
        className={`flex h-8 ${widthClass} shrink-0 items-center justify-center rounded bg-white/[0.03] text-[10px] text-[#A5B2C7]/55`}
        aria-label="Sparkline unavailable"
      >
        —
      </div>
    );
  }

  return (
    <svg
      viewBox="0 0 64 28"
      className={`h-8 ${widthClass} shrink-0 overflow-visible`}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={strokeColor} stopOpacity="0.30" />
          <stop offset="100%" stopColor={strokeColor} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#${gradientId})`} />
      <path
        d={linePath}
        fill="none"
        stroke={strokeColor}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
