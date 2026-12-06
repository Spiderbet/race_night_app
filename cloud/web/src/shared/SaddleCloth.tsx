// Trap / saddle-cloth colours. See docs/API.md.
import { useId } from 'react';

const RED = '#E10600';
type Cloth = { bg: string; fg: string; stroke?: string };
const CLOTHS: Record<number, Cloth> = {
  1: { bg: RED, fg: '#fff' },
  2: { bg: '#0050D0', fg: '#fff' },
  3: { bg: '#fff', fg: '#111' },
  4: { bg: '#111', fg: '#fff' },
  5: { bg: '#FF7A00', fg: '#111' },
  6: { bg: 'stripes', fg: RED, stroke: '#fff' },
  7: { bg: '#1E9E3A', fg: RED, stroke: '#fff' },
  8: { bg: 'halved', fg: '#fff' },
};

export function SaddleCloth({ n, size = 96, className }: { n: number; size?: number; className?: string }) {
  const clip = useId();
  const c = CLOTHS[n] ?? CLOTHS[4];
  const tx = n === 8 ? 75 : 50;
  return (
    <svg className={`cloth ${className ?? ''}`} width={size} height={size} viewBox="0 0 100 100" aria-label={`Trap ${n}`}>
      <defs>
        <clipPath id={clip}><rect x="3" y="3" width="94" height="94" rx="10" /></clipPath>
      </defs>
      <g clipPath={`url(#${clip})`}>
        {c.bg === 'stripes' ? (
          <>
            <rect width="100" height="100" fill="#fff" />
            {[0, 2, 4, 6, 8].map((i) => <rect key={i} x={i * 12.5 - 6} width="12.5" height="100" fill="#111" />)}
          </>
        ) : c.bg === 'halved' ? (
          <>
            <rect width="50" height="100" fill="#FFD400" />
            <rect x="50" width="50" height="100" fill="#111" />
          </>
        ) : (
          <rect width="100" height="100" fill={c.bg} />
        )}
      </g>
      <text
        x={tx} y="52" textAnchor="middle" dominantBaseline="central"
        fontSize={n === 8 ? 54 : 70} fill={c.fg}
        stroke={c.stroke} strokeWidth={c.stroke ? 5 : 0} paintOrder="stroke" strokeLinejoin="round"
        className="cloth-num"
      >{n}</text>
      <rect x="3" y="3" width="94" height="94" rx="10" fill="none" stroke="#111" strokeWidth="6" />
    </svg>
  );
}
