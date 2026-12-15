'use client';

import { useEffect, useRef, useState } from 'react';
import type { Copy } from '@/content/types';

/**
 * The demo film in a phone frame: a request in the chat, then the Calendar tab and the Todo tab holding what was saved.
 * The film is the mobile app's screens redrawn and rendered to video (apps/web/video); it has no sound.
 * It plays by itself only while it is on screen. People who asked for less motion, and browsers that refuse to
 * start a video by themselves, get a still picture with the player's own controls instead.
 */
export function DemoFilm({ locale, copy }: { locale: Copy['locale']; copy: Copy['demo'] }) {
  const video = useRef<HTMLVideoElement>(null);
  const [manual, setManual] = useState(false);

  useEffect(() => {
    const el = video.current;
    if (!el) return;
    // React does not write the `muted` attribute into the page, and a video that is not muted may not start by itself
    el.muted = true;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
    let onScreen = false;

    const sync = () => {
      if (calm.matches) {
        setManual(true);
        return;
      }
      if (onScreen) el.play().catch(() => setManual(true));
      else el.pause();
    };
    const observer = new IntersectionObserver(
      ([entry]) => {
        onScreen = Boolean(entry?.isIntersecting);
        if (!onScreen) el.pause();
        sync();
      },
      { threshold: 0.35 },
    );
    observer.observe(el);
    calm.addEventListener('change', sync);
    return () => {
      observer.disconnect();
      calm.removeEventListener('change', sync);
    };
  }, []);

  return (
    <figure className="mx-auto flex w-full flex-col items-center">
      {/* as wide as the screen height allows, so the whole phone fits under the header on a laptop */}
      <div className="lift w-[clamp(15rem,calc((100dvh-13rem)/2),21.5rem)] max-w-full rounded-[2.75rem] bg-ink p-2.5">
        <video
          ref={video}
          className="block aspect-[1/2] w-full rounded-[2.125rem] bg-bg"
          src={`/video/tarry-${locale}.mp4`}
          // the still for people who press play themselves is the finished chat; otherwise the film's first frame
          poster={`/video/tarry-${locale}-${manual ? 'done' : 'first'}.webp`}
          width={390}
          height={780}
          muted
          loop
          playsInline
          preload="metadata"
          controls={manual}
          aria-label={copy.label}
        />
      </div>
      <figcaption className="mt-5 max-w-sm text-center text-sm text-balance text-muted">{copy.caption}</figcaption>
    </figure>
  );
}
