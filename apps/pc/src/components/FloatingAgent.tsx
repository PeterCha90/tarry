import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DEFAULT_DOG_ID, dogById } from '../assets/dogs';
import { blinkScale, easeToward, headerLift, nextBlinkDelay, pupilBox, pupilShiftPx, tiltToward, type Box, type Point } from '../lib/agentEyes';

/** Must match `.floating-agent.is-compact .fa-scale` in app.css. */
const COMPACT_SCALE = 0.62;

function textBox(el: Element): Box {
  // a block element spans the whole row; measure its text instead
  const range = document.createRange();
  range.selectNodeContents(el);
  return range.getBoundingClientRect();
}

interface Props {
  name: string;
  presetId?: string | null;
  /** Uploaded photo: no eye positions, so the whole picture tilts toward the pointer instead. */
  imageUrl?: string | null;
  /** Smaller and calmer while the message list is scrolled */
  compact?: boolean;
  /** Displayed diameter in px */
  size?: number;
}

const EASE_MS = 90;

/**
 * The agent's face, floating at the top centre of the chat pane. Pupils are drawn on top of the
 * eye-less portrait and follow the pointer (no React re-render per frame: the loop writes styles).
 */
export function FloatingAgent({ name, presetId, imageUrl, compact = false, size = 76 }: Props) {
  const dog = dogById(presetId) ?? dogById(DEFAULT_DOG_ID);
  const eyes = !imageUrl && dog?.baseSrc && dog.eyes ? dog.eyes : null;
  const src = imageUrl || (eyes ? dog!.baseSrc : dog?.src) || '';
  const bodyRef = useRef<HTMLDivElement>(null);
  const photoRef = useRef<HTMLDivElement>(null);
  const pupilRefs = useRef<(HTMLSpanElement | null)[]>([null, null]);
  const [bouncing, setBouncing] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // Scrolled: shrink into the empty middle of the chat header so it never sits on top of messages.
  useLayoutEffect(() => {
    const root = rootRef.current;
    const head = root?.closest('.chat-pane')?.querySelector<HTMLElement>('.chat-head');
    if (!root) return;
    const place = () => {
      const lift = compact && head
        ? headerLift(
            root.getBoundingClientRect(),
            size * COMPACT_SCALE,
            head.getBoundingClientRect(),
            [...head.querySelectorAll('h2, p')].map(textBox).concat([...head.querySelectorAll('.engine-picker')].map((e) => e.getBoundingClientRect())),
          )
        : 0;
      root.style.setProperty('--fa-lift', `${lift}px`);
      if (lift) root.dataset.lifted = '';
      else delete root.dataset.lifted;
    };
    place();
    if (!compact || !head || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(place);
    ro.observe(head);
    return () => ro.disconnect();
  }, [compact, size]);

  useEffect(() => {
    const body = bodyRef.current;
    if (!body || typeof window === 'undefined') return;
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const reduce = () => !!mq?.matches;

    let pointer: Point | null = null;
    let raf = 0;
    let last = 0;
    let blinkStart = -1e9;
    let blinkTimer = 0;
    const pupils = [{ x: 0, y: 0 }, { x: 0, y: 0 }];
    const tilt = { rotX: 0, rotY: 0, tx: 0, ty: 0 };

    const frame = (now: number) => {
      raf = 0;
      if (document.hidden) {
        last = 0;
        return;
      }
      const dt = last ? Math.min(now - last, 64) : 16;
      last = now;
      const tau = reduce() ? 0 : EASE_MS;
      const rect = body.getBoundingClientRect();
      const local = body.offsetWidth || size;
      let moving = false;

      if (eyes) {
        const blink = reduce() ? 1 : blinkScale(now - blinkStart);
        if (blink !== 1) moving = true;
        eyes.forEach((eye, i) => {
          const el = pupilRefs.current[i];
          if (!el) return;
          const centre = { x: rect.left + eye.cx * rect.width, y: rect.top + eye.cy * rect.height };
          const t = pupilShiftPx(centre, pointer, eye.r * local);
          const c = pupils[i]!;
          const nx = easeToward(c.x, t.x, dt, tau);
          const ny = easeToward(c.y, t.y, dt, tau);
          if (nx !== t.x || ny !== t.y) moving = true;
          c.x = nx;
          c.y = ny;
          el.style.transform = `translate3d(${nx.toFixed(2)}px, ${ny.toFixed(2)}px, 0) scaleY(${blink.toFixed(3)})`;
        });
      } else if (photoRef.current) {
        const t = reduce() ? tiltToward(rect, null) : tiltToward({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }, pointer);
        const tauTilt = tau ? tau * 2 : 0;
        tilt.rotX = easeToward(tilt.rotX, t.rotX, dt, tauTilt);
        tilt.rotY = easeToward(tilt.rotY, t.rotY, dt, tauTilt);
        tilt.tx = easeToward(tilt.tx, t.tx, dt, tauTilt);
        tilt.ty = easeToward(tilt.ty, t.ty, dt, tauTilt);
        if (tilt.rotX !== t.rotX || tilt.rotY !== t.rotY || tilt.tx !== t.tx || tilt.ty !== t.ty) moving = true;
        photoRef.current.style.transform = `perspective(300px) translate3d(${tilt.tx.toFixed(2)}px, ${tilt.ty.toFixed(2)}px, 0) rotateX(${tilt.rotX.toFixed(2)}deg) rotateY(${tilt.rotY.toFixed(2)}deg)`;
      }

      if (moving) raf = requestAnimationFrame(frame);
      else last = 0;
    };
    const kick = () => {
      if (!raf && !document.hidden) raf = requestAnimationFrame(frame);
    };

    const onMove = (e: PointerEvent) => {
      pointer = { x: e.clientX, y: e.clientY };
      kick();
    };
    const onLeave = () => {
      pointer = null;
      kick();
    };
    const onVisibility = () => {
      if (document.hidden) {
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
        last = 0;
      } else {
        kick();
      }
    };

    const scheduleBlink = () => {
      blinkTimer = window.setTimeout(() => {
        if (!document.hidden && !reduce()) {
          blinkStart = performance.now();
          kick();
        }
        scheduleBlink();
      }, nextBlinkDelay(Math.random()));
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    document.documentElement.addEventListener('mouseleave', onLeave);
    window.addEventListener('blur', onLeave);
    document.addEventListener('visibilitychange', onVisibility);
    if (eyes) scheduleBlink();
    return () => {
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('mouseleave', onLeave);
      window.removeEventListener('blur', onLeave);
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearTimeout(blinkTimer);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [eyes, size]);

  return (
    <div ref={rootRef} className={`floating-agent${compact ? ' is-compact' : ''}`} role="img" aria-label={name}>
      <div className="fa-scale">
        <div className="fa-bob">
          <div
            ref={bodyRef}
            className={`fa-body${bouncing ? ' is-bouncing' : ''}`}
            style={{ width: size, height: size, background: dog?.bg }}
            onClick={() => setBouncing(true)}
            onAnimationEnd={(e) => {
              if (e.animationName === 'fa-bounce') setBouncing(false);
            }}
          >
            <div ref={photoRef} className="fa-photo">
              <img src={src} alt="" aria-hidden="true" draggable={false} width={size} height={size} />
              {eyes?.map((eye, i) => {
                const b = pupilBox(eye);
                return (
                  <span
                    key={i}
                    ref={(el) => {
                      pupilRefs.current[i] = el;
                    }}
                    className="fa-pupil"
                    aria-hidden="true"
                    style={{ left: `${b.left}%`, top: `${b.top}%`, width: `${b.width}%`, background: dog!.eyeColor }}
                  />
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
