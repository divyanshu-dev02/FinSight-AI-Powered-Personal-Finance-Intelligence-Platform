import { useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef } from 'react';
import { createPortal } from 'react-dom';
import './chartArea.css';

import type { Values } from './chartHint';

function mark(target: EventTarget | null) {
  return target instanceof Element ? target.closest('[data-chart-hint]') : null;
}

// One delegated listener per chart. Moving within the same bar never updates chart state.
export function ChartArea(props: ComponentPropsWithoutRef<'div'>) {
  const [anchor, setAnchor] = useState<Element | null>(null);
  const tip = useRef<HTMLDivElement>(null);
  const heading = anchor?.getAttribute('data-chart-hint');
  const values = anchor?.getAttribute('data-chart-values');
  useLayoutEffect(() => {
    if (!anchor) return;
    const close = () => setAnchor(null);
    const node = tip.current;
    if (
      !node ||
      !anchor.isConnected ||
      anchor.closest('[inert]') ||
      anchor.getAttribute('data-chart-hint') !== heading ||
      anchor.getAttribute('data-chart-values') !== values
    ) {
      close();
      return;
    }
    const box = anchor.getBoundingClientRect();
    const gap = 10;
    const width = document.documentElement.clientWidth;
    const height = window.innerHeight;
    const left = (box.left + box.right - node.offsetWidth) / 2;
    const above = box.top - node.offsetHeight - gap;
    const top = above >= gap ? above : box.bottom + gap;
    node.style.left = Math.max(gap, Math.min(left, width - node.offsetWidth - gap)) + 'px';
    node.style.top = Math.max(gap, Math.min(top, height - node.offsetHeight - gap)) + 'px';
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', escape);
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('keydown', escape);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [anchor, heading, values, props.children]);

  return (
    <div
      {...props}
      onPointerOver={(e) => {
        if (e.pointerType !== 'touch' && mark(e.relatedTarget) !== mark(e.target))
          setAnchor(mark(e.target));
      }}
      onPointerOut={(e) => {
        if (!mark(e.relatedTarget)) setAnchor(null);
      }}
      onPointerLeave={() => setAnchor(null)}
      onFocus={(e) => {
        if (e.target.matches(':focus-visible')) setAnchor(mark(e.target));
      }}
      onBlur={() => setAnchor(null)}
      onPointerDown={() => setAnchor(null)}
    >
      {props.children}
      {heading &&
        values &&
        createPortal(
          <div ref={tip} className="chart-hint" aria-hidden="true">
            <div className="chart-hint-heading">{heading}</div>
            {Object.entries(JSON.parse(values) as Values).map(([label, value]) => (
              <div key={label} className="chart-hint-line">
                <span>{label}</span>
                <b>{value}</b>
              </div>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}
