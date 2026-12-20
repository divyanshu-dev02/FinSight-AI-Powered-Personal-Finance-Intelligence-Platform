import { describe, expect, it } from 'vitest';
import { checkGrid, readTable, splitTable, type Word } from './scanTable';

describe('browser statement recognition', () => {
  it('keeps the original cell boundaries even with empty cells and wrapped text', () => {
    const words: Word[] = [
      { x: 170, y: 73, text: '03/02/2026' },
      { x: 300, y: 73, text: 'Sample' },
      { x: 440, y: 73, text: 'DR' },
      { x: 300, y: 90, text: 'FAILED' },
      { x: 300, y: 98, text: 'PAYMENT' },
      { x: 490, y: 97, text: '7.00' },
    ];
    const result = readTable(2, [36, 66, 84, 108], words, [[{ x: 440, y: 73, text: 'CR' }]]);
    expect(result.rows).toMatchObject([
      { posted: '03/02/2026', description: 'Sample', side: '', amounts: ['', ''], balances: ['', ''] },
      { posted: '', description: 'FAILED PAYMENT', side: '', amounts: ['7.00', ''], balances: ['', ''] },
    ]);
  });

  it('rejects a missing divider, extra lines and the wrong header location', () => {
    expect(() => checkGrid([36, 66, 102], 2)).toThrow('page 2');
    expect(() => checkGrid([36, 66, 70, 84], 2)).toThrow('page 2');
    expect(() => checkGrid([36, 66, 84], 1)).toThrow('page 1');
    expect(() => checkGrid([423.5, 453.25, 477.5, 495.5, 528.25], 1)).not.toThrow();
  });
});

it('keeps blank and conflicting split amounts out of movement totals', () => {
  const column = (x:number, y:number, text:string) => ({x,y,text});
  const result = splitTable(2,[36,65,87,109,131], [
    column(40,74,'02-01-2024'), column(400,74,'Rs. 40.50'), column(530,74,'Rs. -10.50'),
    column(200,92,'FAILED'),column(400,117,'10.00'),column(465,117,'10.00')
  ],[],[]);
  expect(result.rows[0]).toMatchObject({posted:'02/01/2024',side:'DR',amounts:['40.50',''],balances:['-10.50','']});
  expect(result.rows[1]?.side).toBe('');
  expect(result.rows[2]?.amounts).toEqual([]);
});
