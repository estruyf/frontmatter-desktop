import { describe, expect, it } from 'vitest';
import { addColumn, addRow, alignColumn, moveColumn, moveRow, readTable, removeColumn, removeRow, sideOf, sortRows, writeTable } from '../src/core/table';

const table = readTable(['| Name | Price |', '| --- | ---: |', '| Rye | € 4 |', '| Baguette | € 12 |', '| Bun |  |']);
const names = (t: typeof table) => t.rows.slice(1).map((r) => r[0]);

describe('tables', () => {
  it('stay as they are when nothing is changed', () => {
    const lines = ['| Name | Price |', '| --- | ---: |', '| A \\| B |  |'];
    expect(writeTable(readTable(lines))).toEqual(lines);
  });
  it('get rows and columns where you want them', () => {
    expect(names(addRow(table, 2))).toEqual(['Rye', '', 'Baguette', 'Bun']);
    expect(names(addRow(table, 0))[0]).toBe('');
    expect(writeTable(addColumn(table, 1)).slice(0, 2)).toEqual(['| Name |  | Price |', '| --- | --- | ---: |']);
    expect(names(removeRow(table, 1))).toEqual(['Baguette', 'Bun']);
    expect(removeRow(table, 0)).toBe(table);
    expect(removeColumn(removeColumn(table, 0), 0).rules).toEqual(['---:']);
  });
  it('move, and the way a column is aligned goes along', () => {
    expect(names(moveRow(table, 1, 3))).toEqual(['Baguette', 'Bun', 'Rye']);
    expect(moveRow(table, 1, 0)).toBe(table);
    expect(writeTable(moveColumn(table, 1, 0)).slice(0, 2)).toEqual(['| Price | Name |', '| ---: | --- |']);
    expect(sideOf(alignColumn(table, 0, 'center').rules[0])).toBe('center');
  });
  it('sort numbers as numbers, words as words, and empty cells last', () => {
    expect(names(sortRows(table, 1))).toEqual(['Rye', 'Baguette', 'Bun']);
    expect(names(sortRows(table, 1, true))).toEqual(['Baguette', 'Rye', 'Bun']);
    expect(names(sortRows(table, 0))).toEqual(['Baguette', 'Bun', 'Rye']);
  });
  it('keep a cell too many', () => {
    expect(readTable(['| a |', '| - |', '| b | c |']).rows).toEqual([['a', ''], ['b', 'c']]);
  });
});
