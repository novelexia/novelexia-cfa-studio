import { LOTS, type Lot } from '@/lib/scene';
import { planSVG, svgURL } from '@/lib/studies/figures';
import type { Sheet } from '@/lib/studies/model';

export function extents(s: Sheet) {
  const points = [
    ...s.walls.flat(),
    ...(s.paths ?? []).flatMap((p) => p.points),
    ...(s.image
      ? [
          [s.image.x, s.image.y],
          [s.image.x + s.image.width, s.image.y + s.image.height],
        ]
      : []),
    ...s.rooms.flatMap((r) => r.polygon),
    ...s.devices.map((d) => [d.x, d.y]),
  ];
  let x = Infinity,
    y = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const p of points) {
    x = Math.min(x, p[0]);
    y = Math.min(y, p[1]);
    right = Math.max(right, p[0]);
    bottom = Math.max(bottom, p[1]);
  }
  return points.length
    ? { x, y, w: Math.max(1, right - x), h: Math.max(1, bottom - y) }
    : { x: 0, y: 0, w: 16, h: 10 };
}
export function FloorDrawing({ sheet, lots }: { sheet: Sheet; lots?: Lot[] }) {
  return (
    <img
      className="st-floor"
      src={svgURL(planSVG(sheet, lots ?? Object.keys(LOTS) as Lot[]))}
      alt={'Plan d’implantation CFA Studio · ' + sheet.id}
      style={{ height: 'auto', maxHeight: 'none' }}
    />
  );
}
export function CoverDrawing({ sheets }: { sheets: Sheet[] }) {
  const subset = sheets.slice(0, 3);
  if (!subset.length) return null;
  return (
    <svg className="st-axon" role="img" aria-label="Axonométrie des niveaux du projet" viewBox="0 0 310 166">
      {subset.map((s, i) => {
        const bounds = extents(s);
        const scale = 135 / Math.max(bounds.w, bounds.h);
        const xy = (x: number, y: number, z = 0) => [
          147 + (x - bounds.x - (y - bounds.y)) * scale,
          61 + (x - bounds.x + y - bounds.y) * scale * 0.345 - i * 32 - z,
        ];
        const points = (p: number[][], z = 0) => p.map((a) => xy(a[0], a[1], z).join(',')).join(' ');
        const { x, y, w, h } = bounds;
        return (
          <g key={s.id}>
            <polygon
              points={points([
                [x, y],
                [x + w, y],
                [x + w, y + h],
                [x, y + h],
              ])}
              fill="#132e48"
              fillOpacity=".96"
              stroke="#c6d6d8"
              strokeWidth=".9"
            />
            {s.rooms.map((r, j) => (
              <polygon
                key={j}
                points={points(r.polygon)}
                fill={j % 2 ? '#1d4560' : '#193750'}
                stroke="#648195"
                strokeWidth=".5"
              />
            ))}
            {s.walls.map(([a, b], j) => (
              <polygon
                key={j}
                points={[xy(a[0], a[1]), xy(b[0], b[1]), xy(b[0], b[1], 6), xy(a[0], a[1], 6)]
                  .map((v) => v.join(','))
                  .join(' ')}
                fill="#203b50"
                stroke="#c2d2d4"
                strokeWidth=".66"
              />
            ))}
            {s.devices
              .filter((d) => d.lot === 'VDI')
              .slice(0, 9)
              .map((d, j) => {
                const [cx, cy] = xy(d.x, d.y, 1);
                return <circle key={j} cx={cx} cy={cy} r="1.64" fill="#ff9045" />;
              })}
          </g>
        );
      })}
    </svg>
  );
}
