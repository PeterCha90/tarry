import type { CSSProperties, ReactNode } from 'react';
import { dogMetaById } from '@tarry/shared';

/** What a dog is seen doing. The same five as the apps' floating avatar (apps/mobile/src/ui/agentProps). */
export type WorkKind = 'think' | 'search' | 'read' | 'code' | 'write';

const INK = '#4A3B2E';
const PAPER = '#FFF9EF';
const PAPER_EDGE = '#E2D9C8';
const WOOD = '#8A5A3B';

/*
 * The props below are the apps' drawings, redrawn as plain SVG. Each one fills the picture in a
 * 100 x 100 viewBox: the dog's eyes sit around y = 34..43 and its chest fills y > 60, where held props go.
 * Every movement is a CSS animation (globals.css, "working dogs"), so this component ships no script.
 */

function SearchProp() {
  return (
    <g className="wd-search-arc">
      <g className="wd-search-sweep">
        <circle cx={50} cy={62} r={17} stroke={PAPER} strokeWidth={9} fill="none" />
        <line x1={62.5} y1={74.5} x2={76} y2={88} stroke={PAPER} strokeWidth={11} strokeLinecap="round" />
        <circle cx={50} cy={62} r={17} fill="#FFFFFF" fillOpacity={0.28} />
        <circle cx={50} cy={62} r={17} stroke={INK} strokeWidth={5} fill="none" />
        <line x1={62.5} y1={74.5} x2={76} y2={88} stroke={WOOD} strokeWidth={7} strokeLinecap="round" />
        <path d="M40 55 A 12 12 0 0 1 47 49" stroke="#FFFFFF" strokeWidth={2.5} strokeOpacity={0.9} strokeLinecap="round" fill="none" />
      </g>
    </g>
  );
}

function ReadProp() {
  return (
    <g className="wd-book">
      <path d="M10 66 L50 73 L50 104 L6 100 Z" className="fill-primary" stroke={PAPER} strokeWidth={2.5} strokeLinejoin="round" />
      <path d="M90 66 L50 73 L50 104 L94 100 Z" className="fill-primary" stroke={PAPER} strokeWidth={2.5} strokeLinejoin="round" />
      <path d="M90 66 L50 73 L50 104 L94 100 Z" fill="#000000" fillOpacity={0.12} />
      <path d="M11 63 L50 70 L89 63" stroke={PAPER} strokeWidth={4} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <line x1={50} y1={73} x2={50} y2={104} stroke="#000000" strokeOpacity={0.25} strokeWidth={1.5} />
      <circle cx={70} cy={86} r={4} fill={PAPER} fillOpacity={0.85} />
      <path className="wd-page" d="M50 70 Q62 58 74 64" stroke={PAPER} strokeWidth={3} fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </g>
  );
}

function WriteProp() {
  return (
    <>
      <rect x={18} y={64} width={46} height={42} rx={4} fill={PAPER} stroke={PAPER_EDGE} strokeWidth={1.5} />
      {[26, 34, 42, 50, 58].map((cx) => (
        <circle key={cx} cx={cx} cy={69} r={1.6} fill={PAPER_EDGE} />
      ))}
      <line x1={25} y1={77} x2={52} y2={77} stroke="#B9AD99" strokeWidth={2.2} strokeLinecap="round" />
      <line x1={25} y1={93} x2={57} y2={93} stroke={PAPER_EDGE} strokeWidth={2} strokeLinecap="round" />
      <line className="wd-ink" x1={25} y1={85} x2={55} y2={85} stroke={INK} strokeWidth={2.2} strokeLinecap="round" />
      <g className="wd-pencil">
        <g className="wd-pencil-jitter">
          <g transform="translate(25 85) rotate(35)">
            <path d="M0 0 L-3.5 -7 L-3.5 -37 L3.5 -37 L3.5 -7 Z" fill={PAPER} stroke={PAPER} strokeWidth={2} strokeLinejoin="round" />
            <path d="M0 0 L-3.5 -7 L3.5 -7 Z" fill="#F2D0A0" />
            <path d="M0 0 L-1.4 -2.8 L1.4 -2.8 Z" fill={INK} />
            <rect x={-3.5} y={-30} width={7} height={23} fill="#F5B93B" />
            <rect x={-3.5} y={-33} width={7} height={3} fill="#C9C4BC" />
            <rect x={-3.5} y={-37} width={7} height={4} rx={1.5} fill="#F08A8A" />
          </g>
        </g>
      </g>
    </>
  );
}

function ThinkProp() {
  return (
    <g className="wd-bubble">
      <circle cx={63} cy={36} r={2.6} fill={PAPER} stroke={PAPER_EDGE} strokeWidth={0.8} />
      <circle cx={69} cy={29} r={3.8} fill={PAPER} stroke={PAPER_EDGE} strokeWidth={0.8} />
      <rect x={56} y={10} width={28} height={17} rx={8.5} fill={PAPER} stroke={PAPER_EDGE} strokeWidth={1} />
      {[63, 70, 77].map((cx, i) => (
        <circle key={cx} className="wd-dot" cx={cx} cy={18.5} r={2.1} fill={INK} style={{ animationDelay: `calc(var(--wd-delay) + ${i * 220}ms)` }} />
      ))}
    </g>
  );
}

function CodeProp() {
  return (
    <>
      <rect x={18.5} y={58.5} width={63} height={43} rx={6.5} fill={PAPER} />
      <rect x={20} y={60} width={60} height={40} rx={5} fill="#3B3A40" />
      <rect x={12} y={96} width={76} height={8} rx={3} fill="#55535B" stroke={PAPER} strokeWidth={1.5} />
      <circle className="wd-logo fill-primary" cx={50} cy={79} r={4.5} />
      {[
        { d: 'M27 50 L21 55 L27 60', late: false },
        { d: 'M73 50 L79 55 L73 60', late: true },
      ].map(({ d, late }) => (
        <g key={d} className="wd-bracket" style={late ? { animationDelay: 'calc(var(--wd-delay) + 700ms)' } : undefined}>
          <path d={d} stroke={INK} strokeOpacity={0.35} strokeWidth={5.5} fill="none" strokeLinecap="round" strokeLinejoin="round" />
          <path d={d} stroke="#FFFFFF" strokeWidth={3} fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      ))}
    </>
  );
}

const PROPS: Record<WorkKind, () => ReactNode> = { think: ThinkProp, search: SearchProp, read: ReadProp, code: CodeProp, write: WriteProp };

/**
 * One dog at work, as in the apps' chat screen: the picture with its eyes painted out, pupils that follow the
 * task (along a line of text, after the magnifier, up at the thought), and the prop for that task.
 * `order` only spreads the timing, so a row of dogs does not move in step.
 */
export function WorkingDog({ id, kind, alt, order = 0, className = '' }: { id: string; kind: WorkKind; alt: string; order?: number; className?: string }) {
  const meta = dogMetaById(id);
  const eyes = meta?.eyes ?? null;
  const Prop = PROPS[kind];
  const timing = { '--wd-delay': `${-(order * 370)}ms`, '--wd-blink': `${3400 + ((order * 7) % 5) * 520}ms`, background: meta?.bg } as CSSProperties;

  return (
    <div className={`wd relative aspect-square overflow-hidden rounded-3xl ${className}`} style={timing}>
      {/* without eye positions there is nothing to draw pupils on: show the finished portrait instead */}
      <img src={`/dogs/${id}${eyes ? '-base' : ''}.webp`} alt={alt} width={512} height={512} loading="lazy" decoding="async" className="size-full" />
      {eyes?.map((eye, i) => (
        <span
          key={i}
          aria-hidden="true"
          className={`wd-pupil wd-gaze-${kind}`}
          style={{ left: `${(eye.cx - eye.r) * 100}%`, top: `${(eye.cy - eye.r) * 100}%`, width: `${eye.r * 200}%` }}
        >
          <i style={{ background: meta?.eyeColor }} />
        </span>
      ))}
      <svg viewBox="0 0 100 100" className="wd-prop absolute inset-0 size-full" aria-hidden="true">
        <Prop />
      </svg>
    </div>
  );
}
