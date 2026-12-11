import { act as flush, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_DOG_ID } from '../assets/dogs';
import type { AgentActivity } from '../lib/agentActivity';
import { FloatingAgent } from './FloatingAgent';

const act = (kind: AgentActivity['kind'], label = '검색 중이에요'): AgentActivity => ({ kind, label, key: `m:${kind}` });

describe('FloatingAgent', () => {
  it('draws no prop and no status text while idle', () => {
    render(<FloatingAgent name="초코" presetId={DEFAULT_DOG_ID} />);
    expect(screen.queryByTestId('agent-prop')).toBeNull();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    expect(screen.getByRole('img', { name: '초코' })).toBeInTheDocument();
  });

  it('shows the prop for the activity and announces its label', () => {
    const { rerender } = render(<FloatingAgent name="초코" presetId={DEFAULT_DOG_ID} activity={act('search')} />);
    expect(screen.getByTestId('agent-prop')).toHaveAttribute('data-kind', 'search');
    expect(screen.getByRole('status')).toHaveTextContent('검색 중이에요');
    expect(screen.getByRole('status')).toHaveAttribute('aria-live', 'polite');
    rerender(<FloatingAgent name="초코" presetId={DEFAULT_DOG_ID} activity={act('code', '코드를 만지고 있어요')} />);
    expect(screen.getByTestId('agent-prop')).toHaveAttribute('data-kind', 'code');
    expect(screen.getByRole('status')).toHaveTextContent('코드를 만지고 있어요');
    rerender(<FloatingAgent name="초코" presetId={DEFAULT_DOG_ID} activity={null} />);
    expect(screen.queryByTestId('agent-prop')).toBeNull();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('spins a small spinner at the front of the status text, hidden from screen readers', () => {
    const { container } = render(<FloatingAgent name="초코" presetId={DEFAULT_DOG_ID} activity={act('code', '코드를 만지고 있어요')} />);
    const pill = container.querySelector('.fa-status')!;
    expect(pill.firstElementChild).toHaveClass('spinner');
    expect(pill.firstElementChild).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByRole('status')).toHaveTextContent('코드를 만지고 있어요');
  });

  it('puts the scripted gaze on the eyes only while working', () => {
    const { container, rerender } = render(<FloatingAgent name="초코" presetId={DEFAULT_DOG_ID} activity={act('read')} />);
    const eyes = container.querySelectorAll('.fa-eye');
    expect(eyes.length).toBeGreaterThan(0);
    eyes.forEach((e) => expect(e).toHaveClass('fa-gaze-read'));
    rerender(<FloatingAgent name="초코" presetId={DEFAULT_DOG_ID} />);
    container.querySelectorAll('.fa-eye').forEach((e) => expect(e.className).not.toMatch(/fa-gaze/));
  });

  it('a photo avatar still gets the prop and the pill, but no scripted pupils', () => {
    const { container } = render(<FloatingAgent name="초코" imageUrl="data:image/gif;base64,R0lGODlhAQABAAAAACw=" activity={act('think', '생각 중이에요')} />);
    expect(container.querySelector('.fa-eye')).toBeNull();
    expect(screen.getByTestId('agent-prop')).toHaveAttribute('data-kind', 'think');
    expect(screen.getByRole('status')).toHaveTextContent('생각 중이에요');
  });

  describe('following the pointer', () => {
    afterEach(() => vi.useRealTimers());

    /** Moves the pointer far to the right of the face and lets the animation settle. */
    const lookRight = async () => {
      await flush(async () => {
        window.dispatchEvent(new MouseEvent('pointermove', { clientX: 900, clientY: 0 }));
        await vi.advanceTimersByTimeAsync(3000);
      });
    };
    const face = (container: HTMLElement) => container.querySelector<HTMLElement>('.fa-photo')!;
    const turn = (el: HTMLElement) => Number(/rotateY\((-?[\d.]+)deg\)/.exec(el.style.transform)?.[1] ?? 0);

    it('the face turns a little toward the pointer as well as the pupils', async () => {
      vi.useFakeTimers();
      const { container } = render(<FloatingAgent name="초코" presetId={DEFAULT_DOG_ID} />);
      await lookRight();
      expect(container.querySelector<HTMLElement>('.fa-pupil')!.style.transform).toMatch(/translate3d\((?!0\.00px)/);
      expect(turn(face(container))).toBeGreaterThan(0);
      expect(turn(face(container))).toBeLessThanOrEqual(6);
    });

    it('the face looks straight ahead while Tarry is working', async () => {
      vi.useFakeTimers();
      const { container } = render(<FloatingAgent name="초코" presetId={DEFAULT_DOG_ID} activity={act('search')} />);
      await lookRight();
      expect(turn(face(container))).toBe(0);
    });
  });
});
