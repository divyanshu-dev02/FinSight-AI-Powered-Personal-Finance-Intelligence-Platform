import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { chartHint } from './chartHint';
import { ChartArea } from './ChartArea';

function chart(amount: string) {
  return (
    <ChartArea className="chart-scroll">
      <button {...chartHint('April', { Income: amount, Expenses: '₹0.00' })}>
        <span>Bar</span>
      </button>
    </ChartArea>
  );
}

it('keeps hover text outside the clipping container and dismisses on Escape and scroll', () => {
  const { container } = render(chart('₹1,23,456.78'));
  const bar = screen.getByText('Bar');
  fireEvent.pointerOver(bar);
  expect(screen.getByText('₹1,23,456.78')).toBeVisible();
  expect(container.querySelector('.chart-hint')).toBeNull();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByText('April')).toBeNull();
  fireEvent.pointerOver(bar);
  expect(screen.getByText('₹0.00')).toBeVisible();
  fireEvent.scroll(container.firstElementChild!);
  expect(screen.queryByText('April')).toBeNull();
});

it('clears stale hints when data changes or the chart unmounts', () => {
  const { rerender, unmount } = render(chart('₹123.00'));
  fireEvent.pointerOver(screen.getByText('Bar'));
  rerender(chart('₹456.00'));
  expect(screen.queryByText('₹123.00')).toBeNull();
  fireEvent.pointerOver(screen.getByText('Bar'));
  expect(screen.getByText('₹456.00')).toBeVisible();
  unmount();
  expect(screen.queryByText('April')).toBeNull();
});
