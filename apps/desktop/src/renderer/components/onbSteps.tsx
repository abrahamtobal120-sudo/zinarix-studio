import { useEffect, useRef } from 'react';
import type { KeyboardEvent } from 'react';
import { ProgressBar } from '../ui/ProgressBar';

/**
 * The steps of the two first-run guides (Questionnaire and Onboarding): "Paso N de M" in words
 * and as a ProgressBar. `id` goes on the text, so the title of each step can point at it with
 * aria-describedby and a screen reader hears where it is when the focus lands on the title.
 */
export function StepProgress({
  id,
  step,
  total,
  text,
}: {
  id: string;
  /** 0-based. */
  step: number;
  total: number;
  /** Already filled in: "Paso 2 de 7". */
  text: string;
}) {
  return (
    <div className="onb-progress">
      <span className="onb-step-of" id={id}>
        {text}
      </span>
      <ProgressBar value={(step + 1) / total} label={text} size="sm" />
    </div>
  );
}

/**
 * Ref for the title of the current step. When the step changes (not when the guide opens: the
 * modal puts the focus on its first control then) the focus goes to that title, so the keyboard
 * and the screen reader start at the top of the new step instead of on a button that moved.
 */
export function useStepTitle<T extends HTMLElement = HTMLHeadingElement>(step: number) {
  const ref = useRef<T>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    ref.current?.focus();
  }, [step]);
  return ref;
}

/**
 * ←/→/↑/↓/Home/End inside a group of radio cards: move the focus and choose (as a native radio
 * group does). The cards are found in the DOM so the caller only marks them role="radio".
 */
export function radioKeyDown(e: KeyboardEvent<HTMLElement>, pick: (index: number) => void): void {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  const radios = [
    ...(e.currentTarget
      .closest('[role="radiogroup"]')
      ?.querySelectorAll<HTMLElement>('[role="radio"]:not(:disabled)') ?? []),
  ];
  const at = radios.indexOf(e.currentTarget);
  if (at < 0) return;
  let to: number;
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown') to = (at + 1) % radios.length;
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp')
    to = (at - 1 + radios.length) % radios.length;
  else if (e.key === 'Home') to = 0;
  else if (e.key === 'End') to = radios.length - 1;
  else return;
  e.preventDefault();
  radios[to]?.focus();
  pick(to);
}
