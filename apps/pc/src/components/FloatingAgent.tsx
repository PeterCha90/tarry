import { useEffect, useRef, useState } from 'react';
import { DEFAULT_DOG_ID, dogById } from '../assets/dogs';
import type { AgentActivity } from '../lib/agentActivity';
import { blinkScale, easeToward, nextBlinkDelay, pupilBox, pupilShiftPx, tiltToward, type Point } from '../lib/agentEyes';
import { FACE_MAX_SHIFT, FACE_RIGS, FACE_VERTICAL, headDirection, movedPoint, stepSpring } from '../lib/faceRig';
import { createFaceWarp, type FaceWarp } from '../lib/faceWarp';
import { AgentProp } from './AgentProps';

interface Props {
  name: string;
  presetId?: string | null;
  /** Uploaded photo: no eye positions, so the whole picture tilts toward the pointer instead. */
  imageUrl?: string | null;
  /** Displayed diameter in px */
  size?: number;
  /** What the agent is doing right now (already held steady). Set: a prop animates, the pupils follow a script, a status pill shows. */
  activity?: AgentActivity | null;
}

const EASE_MS = 90;

/**
 * The agent's face, floating at the top centre of the chat pane. Pupils are drawn on top of the
 * eye-less portrait and follow the pointer at once; the head turns after them, slower and less (see faceRig.ts).
 * No React re-render per frame: the loop writes styles and redraws one small canvas.
 */
export function FloatingAgent({ name, presetId, imageUrl, size = 76, activity = null }: Props) {
  const dog = dogById(presetId) ?? dogById(DEFAULT_DOG_ID);
  const eyes = !imageUrl && dog?.baseSrc && dog.eyes ? dog.eyes : null;
  const src = imageUrl || (eyes ? dog!.baseSrc : dog?.src) || '';
  const rig = (eyes && dog && FACE_RIGS[dog.id]) || null;
  const bodyRef = useRef<HTMLDivElement>(null);
  const photoRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pupilRefs = useRef<(HTMLSpanElement | null)[]>([null, null]);
  const [bouncing, setBouncing] = useState(false);
  // while a script owns the pupils the pointer is ignored; the loop reads this and is nudged when it flips
  const working = activity !== null;
  const workingRef = useRef(working);
  const kickRef = useRef<() => void>(() => {});
  useEffect(() => {
    workingRef.current = working;
    kickRef.current();
  }, [working]);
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
    // the turned face: drawn on a canvas over the picture; without it (no WebGL) the picture simply stays as it is
    const canvas = canvasRef.current;
    const img = imgRef.current;
    let warp: FaceWarp | null = null;
    const headX = { x: 0, v: 0 };
    const headY = { x: 0, v: 0 };
    const drawn = { x: 0, y: 0 };
    const pixels = () => (body.offsetWidth || size) * (window.devicePixelRatio || 1);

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
      const target = workingRef.current ? null : pointer;
      let moving = false;

      if (eyes) {
        const blink = reduce() ? 1 : blinkScale(now - blinkStart);
        if (blink !== 1) moving = true;
        // how far the muzzle is pushed, in picture widths
        let sx = 0;
        let sy = 0;
        if (warp && rig) {
          const [mx, top, bottom] = rig.muzzle;
          const dir = headDirection({ x: rect.left + mx * rect.width, y: rect.top + ((top + bottom) / 2) * rect.height }, reduce() ? null : target);
          if (reduce()) {
            headX.x = headX.v = headY.x = headY.v = 0;
          } else {
            const restX = stepSpring(headX, dir.x, dt);
            const restY = stepSpring(headY, dir.y, dt);
            if (!restX || !restY) moving = true;
          }
          sx = headX.x * FACE_MAX_SHIFT;
          sy = headY.x * FACE_MAX_SHIFT * FACE_VERTICAL;
          if (sx !== drawn.x || sy !== drawn.y) {
            warp.draw(sx, sy);
            drawn.x = sx;
            drawn.y = sy;
          }
        }
        eyes.forEach((eye, i) => {
          const el = pupilRefs.current[i];
          if (!el) return;
          const centre = { x: rect.left + eye.cx * rect.width, y: rect.top + eye.cy * rect.height };
          const t = pupilShiftPx(centre, target, eye.r * local);
          const c = pupils[i]!;
          const nx = easeToward(c.x, t.x, dt, tau);
          const ny = easeToward(c.y, t.y, dt, tau);
          if (nx !== t.x || ny !== t.y) moving = true;
          c.x = nx;
          c.y = ny;
          // the pupil rides on the face: it goes where the picture under it went, plus its own glance
          const at = warp && rig ? movedPoint(eye.cx, eye.cy, sx, sy, rig) : { x: eye.cx, y: eye.cy };
          const px = nx + (at.x - eye.cx) * local;
          const py = ny + (at.y - eye.cy) * local;
          el.style.transform = `translate3d(${px.toFixed(2)}px, ${py.toFixed(2)}px, 0) scaleY(${blink.toFixed(3)})`;
        });
      } else if (photoRef.current) {
        const t = reduce() ? tiltToward(rect, null) : tiltToward({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }, target);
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

    kickRef.current = kick;

    const stopWarp = () => {
      warp?.dispose();
      warp = null;
      if (canvas) canvas.hidden = true;
      kick();
    };
    const startWarp = () => {
      if (warp || !rig || !canvas || !img?.naturalWidth) return;
      warp = createFaceWarp(canvas, img, rig, pixels());
      if (!warp) return;
      warp.draw(drawn.x, drawn.y);
      canvas.hidden = false;
      kick();
    };
    // a zoomed window or a move to another screen changes how many pixels the picture covers
    const onResize = () => {
      if (!warp) return;
      try {
        warp.resize(pixels());
        warp.draw(drawn.x, drawn.y);
      } catch {
        stopWarp();
      }
    };
    if (rig && canvas && img) {
      img.addEventListener('load', startWarp);
      canvas.addEventListener('webglcontextlost', stopWarp);
      window.addEventListener('resize', onResize);
      startWarp();
    }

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
      kickRef.current = () => {};
      img?.removeEventListener('load', startWarp);
      canvas?.removeEventListener('webglcontextlost', stopWarp);
      window.removeEventListener('resize', onResize);
      warp?.dispose();
      warp = null;
      if (canvas) canvas.hidden = true;
      window.clearTimeout(blinkTimer);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [eyes, rig, size]);

  return (
    <div className="floating-agent">
      <div className="fa-bob" role="img" aria-label={name}>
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
            <img ref={imgRef} src={src} alt="" aria-hidden="true" draggable={false} width={size} height={size} />
            {rig ? <canvas ref={canvasRef} className="fa-warp" aria-hidden="true" hidden /> : null}
            {eyes?.map((eye, i) => {
              const b = pupilBox(eye);
              // outer: where the eye is, plus the scripted gaze (CSS); inner: pointer following and blinking (rAF)
              return (
                <span
                  key={i}
                  className={`fa-eye${activity ? ` fa-gaze-${activity.kind}` : ''}`}
                  aria-hidden="true"
                  style={{ left: `${b.left}%`, top: `${b.top}%`, width: `${b.width}%` }}
                >
                  <span
                    ref={(el) => {
                      pupilRefs.current[i] = el;
                    }}
                    className="fa-pupil"
                    style={{ background: dog!.eyeColor }}
                  />
                </span>
              );
            })}
          </div>
          {activity ? <AgentProp key={activity.kind} kind={activity.kind} /> : null}
        </div>
      </div>
      {/* the live region stays mounted so screen readers announce each change of label */}
      <div className="fa-status-region" role="status" aria-live="polite">
        {activity ? (
          <span className="fa-status">
            <span className="spinner fa-status-spinner" aria-hidden="true" />
            <span className="fa-status-text">{activity.label}</span>
          </span>
        ) : null}
      </div>
    </div>
  );
}
