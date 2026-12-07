import { useEffect, useRef, type PointerEvent, type RefObject } from 'react';
import { scrollTopForDrag, thumbGeometry } from '../lib/scrollThumb';

const IDLE_HIDE_MS = 900;

/**
 * A slim thumb drawn over the right edge of a scroll container whose native scrollbar is hidden
 * (`.oscroll-host` hides it). Shows while scrolling or hovering, fades out when idle, and can be
 * dragged. Render it as a sibling of the scroller inside a positioned box with the same bounds.
 * The thumb is decorative for assistive tech: the scroller itself still scrolls with keys and wheel.
 */
export function OverlayScrollbar({ scrollRef }: { scrollRef: RefObject<HTMLElement | null> }) {
  const railRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; top: number } | null>(null);

  useEffect(() => {
    const el = scrollRef.current;
    const rail = railRef.current;
    const thumb = thumbRef.current;
    if (!el || !rail || !thumb) return;
    let hideTimer = 0;
    let raf = 0;

    const update = () => {
      raf = 0;
      const g = thumbGeometry(el.scrollHeight, el.clientHeight, el.scrollTop, rail.clientHeight);
      rail.toggleAttribute('data-scrollable', g.scrollable);
      if (!g.scrollable) return;
      thumb.style.height = `${g.height}px`;
      thumb.style.transform = `translateY(${g.top}px)`;
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    const wake = () => {
      rail.classList.add('is-awake');
      window.clearTimeout(hideTimer);
      hideTimer = window.setTimeout(() => {
        if (!drag.current) rail.classList.remove('is-awake');
      }, IDLE_HIDE_MS);
    };
    const onScroll = () => {
      schedule();
      wake();
    };
    const onEnter = () => {
      schedule();
      rail.classList.add('is-hover');
    };
    const onLeave = () => rail.classList.remove('is-hover');

    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('pointerenter', onEnter);
    el.addEventListener('pointerleave', onLeave);
    rail.addEventListener('pointerenter', onEnter);
    rail.addEventListener('pointerleave', onLeave);
    // content grows while messages stream in, and lists change: keep the thumb in step
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
    ro?.observe(el);
    if (el.firstElementChild) ro?.observe(el.firstElementChild);
    const mo = typeof MutationObserver !== 'undefined' ? new MutationObserver(schedule) : null;
    mo?.observe(el, { childList: true, subtree: true });
    schedule();

    return () => {
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('pointerenter', onEnter);
      el.removeEventListener('pointerleave', onLeave);
      rail.removeEventListener('pointerenter', onEnter);
      rail.removeEventListener('pointerleave', onLeave);
      ro?.disconnect();
      mo?.disconnect();
      window.clearTimeout(hideTimer);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [scrollRef]);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!el || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId); // absent in jsdom
    drag.current = { y: e.clientY, top: el.scrollTop };
    railRef.current?.classList.add('is-dragging');
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    const d = drag.current;
    if (!el || !d || !railRef.current || !thumbRef.current) return;
    el.scrollTop = scrollTopForDrag(d.top, e.clientY - d.y, el.scrollHeight, el.clientHeight, railRef.current.clientHeight, thumbRef.current.offsetHeight);
  };
  const endDrag = () => {
    drag.current = null;
    railRef.current?.classList.remove('is-dragging');
  };

  return (
    <div ref={railRef} className="oscroll" aria-hidden="true">
      <div
        ref={thumbRef}
        className="oscroll-thumb"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
      />
    </div>
  );
}
