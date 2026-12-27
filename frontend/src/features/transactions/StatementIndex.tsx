import { useId, useRef, useState } from 'react';
import { type Entry, money } from './statementAnalysis';

// Keep the variable-height editor paged. This read-only index can scroll over
// the entire filtered statement without mounting thousands of form controls.
const rowHeight = 60;
const visible = 5;
const buffer = 3;

export function StatementIndex({
  rows,
  currency,
  inspect,
}: {
  rows: Entry[];
  currency: string;
  inspect: (index: number) => void;
}) {
  const [offset, setOffset] = useState(0);
  const first = Math.min(offset, rows.length - visible);
  const [cursor, setCursor] = useState(0);
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const start = Math.max(0, first - buffer);
  const end = Math.min(rows.length, first + visible + buffer + 1);
  const active = cursor >= first && cursor < first + visible ? cursor : first;
  function open(index: number) {
    setCursor(index);
    inspect(index);
  }
  return (
    <details className="statement-index">
      <summary>Quick scan · all {rows.length} matching rows</summary>
      <p className="muted" id={id}>
        Select a payment to review its source and category. Use the arrow keys and Enter to
        navigate.
      </p>
      <div
        ref={list}
        role="listbox"
        aria-label="Find a statement row"
        aria-describedby={id}
        tabIndex={0}
        aria-activedescendant={id + '-' + active}
        className="overflow-auto rounded-xl border border-gray-200"
        style={{ height: visible * rowHeight }}
        onScroll={(event) => setOffset(Math.floor(event.currentTarget.scrollTop / rowHeight))}
        onKeyDown={(event) => {
          const targets: Record<string, number> = {
            ArrowUp: active - 1,
            ArrowDown: active + 1,
            PageUp: active - visible,
            PageDown: active + visible,
            Home: 0,
            End: rows.length - 1,
          };
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            open(active);
            return;
          }
          const next = targets[event.key];
          if (typeof next !== 'number') return;
          event.preventDefault();
          const index = Math.min(rows.length - 1, Math.max(0, next));
          const node = list.current!;
          node.scrollTop = Math.max(
            (index + 1) * rowHeight - (node.clientHeight || visible * rowHeight),
            Math.min(index * rowHeight, node.scrollTop),
          );
          setOffset(Math.ceil(node.scrollTop / rowHeight));
          setCursor(index);
        }}
      >
        <div style={{ height: rows.length * rowHeight, paddingTop: start * rowHeight }}>
          {rows.slice(start, end).map((row, offset) => {
            const index = start + offset;
            const credit = row.direction === 'CREDIT';
            return (
              <div
                key={row.rowNumber}
                role="option"
                aria-posinset={index + 1}
                aria-setsize={rows.length}
                aria-selected={index === active}
                id={id + '-' + index}
                style={{ height: rowHeight }}
                onClick={() => open(index)}
              >
                <span className="min-w-0">
                  <strong className="block truncate">
                    {row.payee || row.description || 'Unreadable entry'}
                  </strong>
                  <span className="block truncate text-xs text-slate-600">
                    #{row.rowNumber} · {row.date} ·{' '}
                    {row.validationError ? 'Error' : !row.included ? 'Excluded' : row.group}
                  </span>
                </span>
                {row.amount !== null && row.direction ? (
                  <b className={credit ? 'text-emerald-700' : 'text-rose-700'}>
                    {credit ? '+' : '−'}
                    {money(row.amount, currency)}
                  </b>
                ) : (
                  '—'
                )}
              </div>
            );
          })}
        </div>
      </div>
    </details>
  );
}
