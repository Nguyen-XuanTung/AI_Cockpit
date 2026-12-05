import type { QuotaSnapshotPoint } from '@shared/domain/types';
import { formatVietnamTimeShort } from '@shared/domain/quotaTime';

const SERIES_COLORS = ['#315c49', '#3b5768', '#8e4b3a', '#6e5a3e', '#1d4ed8'];

export function QuotaHistoryChart({
  snapshots,
  timezone = 'Asia/Ho_Chi_Minh',
}: {
  snapshots: QuotaSnapshotPoint[];
  timezone?: string;
}) {
  const valid = snapshots
    .filter((s) => s.remainingPercent !== null)
    .sort((a, b) => Date.parse(a.capturedAt) - Date.parse(b.capturedAt));

  if (valid.length === 0) {
    return (
      <div className="ac-subtle px-4 py-8 text-center text-sm text-[var(--muted)]">
        Chưa có dữ liệu snapshot lịch sử trong khoảng thời gian đã chọn.
      </div>
    );
  }

  const seriesMap = new Map<string, { label: string; points: QuotaSnapshotPoint[] }>();
  for (const pt of valid) {
    const key = `${pt.groupName} (${pt.windowType})`;
    const entry = seriesMap.get(key) ?? { label: key, points: [] };
    entry.points.push(pt);
    seriesMap.set(key, entry);
  }
  const series = [...seriesMap.values()].slice(0, 5);

  const width = 680;
  const height = 220;
  const padL = 38;
  const padR = 16;
  const padT = 14;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const times = valid.map((p) => Date.parse(p.capturedAt));
  const minT = Math.min(...times);
  const maxT = Math.max(...times);
  const spanT = Math.max(1, maxT - minT);

  const toX = (iso: string) => padL + ((Date.parse(iso) - minT) / spanT) * plotW;
  const toY = (pct: number) => padT + ((100 - Math.max(0, Math.min(100, pct))) / 100) * plotH;

  const resetMarkers = valid.filter((p) => p.resetObserved);

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-56 w-full min-w-[460px]"
          role="img"
          aria-label="Biểu đồ lịch sử phần trăm hạn mức còn lại"
        >
          {[0, 25, 50, 75, 100].map((tick) => {
            const y = toY(tick);
            return (
              <g key={tick}>
                <line
                  x1={padL}
                  y1={y}
                  x2={width - padR}
                  y2={y}
                  stroke="var(--border)"
                  strokeDasharray={tick === 0 ? undefined : '3 3'}
                />
                <text
                  x={padL - 6}
                  y={y + 4}
                  textAnchor="end"
                  fontSize="10"
                  fill="var(--muted)"
                >
                  {tick}%
                </text>
              </g>
            );
          })}

          {resetMarkers.map((rm) => {
            const x = toX(rm.capturedAt);
            return (
              <line
                key={`reset-${rm.id}`}
                x1={x}
                y1={padT}
                x2={x}
                y2={height - padB}
                stroke="var(--success)"
                strokeWidth="1.5"
                strokeDasharray="4 2"
              />
            );
          })}

          {series.map((s, idx) => {
            const color = SERIES_COLORS[idx % SERIES_COLORS.length]!;
            const pathData = s.points
              .map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(p.capturedAt).toFixed(1)} ${toY(p.remainingPercent ?? 0).toFixed(1)}`)
              .join(' ');
            return (
              <g key={s.label}>
                <path d={pathData} fill="none" stroke={color} strokeWidth="2.2" />
                {s.points.map((p) => (
                  <circle
                    key={p.id}
                    cx={toX(p.capturedAt)}
                    cy={toY(p.remainingPercent ?? 0)}
                    r="3"
                    fill={color}
                  >
                    <title>
                      {`${s.label}: ${p.remainingPercent}% lúc ${formatVietnamTimeShort(p.capturedAt, timezone)}`}
                    </title>
                  </circle>
                ))}
              </g>
            );
          })}

          <text x={padL} y={height - 6} fontSize="10" fill="var(--muted)">
            {formatVietnamTimeShort(new Date(minT).toISOString(), timezone)}
          </text>
          <text x={width - padR} y={height - 6} textAnchor="end" fontSize="10" fill="var(--muted)">
            {formatVietnamTimeShort(new Date(maxT).toISOString(), timezone)}
          </text>
        </svg>
      </div>

      <div className="flex flex-wrap items-center gap-4 text-xs text-[var(--muted)]">
        {series.map((s, idx) => (
          <span key={s.label} className="inline-flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 rounded-full"
              style={{ backgroundColor: SERIES_COLORS[idx % SERIES_COLORS.length] }}
            />
            <span>{s.label}</span>
          </span>
        ))}
        {resetMarkers.length > 0 ? (
          <span className="inline-flex items-center gap-1.5 text-[var(--success)]">
            <span className="h-2.5 w-0.5 bg-[var(--success)]" />
            <span>Thời điểm quan sát được reset ({resetMarkers.length})</span>
          </span>
        ) : null}
      </div>
    </div>
  );
}
