import { describe, expect, it } from 'vitest';
import { changePrompt, isBold, changeSoFar, readChange, readSuggestions, suggestPrompt } from '../../src/core/ai';

it('knows the modes in which a tool does not ask', () => {
  const copilot = (id: string, name: string) => ({ id: `https://agentclientprotocol.com/protocol/session-modes#${id}`, name });
  const bold = [copilot('autopilot', 'Autopilot'), { id: 'accept-edits', name: 'Accept edits' }, { id: 'yolo', name: 'YOLO' }, { id: 'auto', name: 'Auto' }, { id: 'autoEdit', name: 'Auto Edit' }];
  const calm = [copilot('agent', 'Agent'), copilot('plan', 'Plan'), { id: 'default', name: 'Default' }, { id: 'edit', name: 'Edit' }];
  expect(bold.filter((m) => !isBold(m))).toEqual([]);
  expect(calm.filter(isBold)).toEqual([]);
});

describe('readSuggestions', () => {
  it('reads a JSON array, also with words around it', () => {
    expect(readSuggestions('Here you go:\n```json\n["One", "Two ", "One"]\n```')).toEqual(['One', 'Two']);
  });
  it('reads a list written as lines', () => {
    expect(readSuggestions('1. "First title"\n2. Second title\n- Third')).toEqual(['First title', 'Second title', 'Third']);
  });
  it('gives nothing for an empty answer', () => {
    expect(readSuggestions('  ')).toEqual([]);
  });
});

describe('suggestPrompt', () => {
  it('asks for titles within the limit and tells the tool to leave files alone', () => {
    const prompt = suggestPrompt({ kind: 'title', title: 'Loaf', body: 'Bake it.', limit: 60 });
    expect(prompt).toContain('at most 60 characters');
    expect(prompt).toContain('do not read or change any files');
    expect(prompt).toContain('Bake it.');
  });
  it('names what the site has and what the page has for tags', () => {
    const prompt = suggestPrompt({ kind: 'tags', title: 'Loaf', body: '', known: ['rye', 'wheat'], current: ['rye'] });
    expect(prompt).toContain('rye, wheat');
    expect(prompt).toContain('The page already has: rye');
  });
  it('cuts a very long page', () => {
    expect(suggestPrompt({ kind: 'description', title: '', body: 'x'.repeat(50_000) }).length).toBeLessThan(14_000);
  });
});

describe('a change in the text', () => {
  it('sends the part in its place, and reads only the new text back', () => {
    const prompt = changePrompt({ title: 'Bread', before: `${'x'.repeat(5000)}Before `, part: 'the part', after: ' after.', instruction: 'Shorter' });
    expect(prompt).toContain('Before <change>the part</change> after.');
    expect(prompt).toContain('The wish: Shorter');
    expect(prompt.length).toBeLessThan(5200);
    expect(readChange('Sure!\n<new>\nA *b*\n\nc\n</new>\nDone.')).toBe('A *b*\n\nc');
    expect(readChange('<new></new>')).toBe('');
    expect(readChange('I can not do that.')).toBeNull();
  });
});

it('reads a change while it is being written', () => {
  expect(changeSoFar('Here it is <ne')).toBe('');
  expect(changeSoFar('<new>\nOne **two')).toBe('One **two');
  expect(changeSoFar('<new>One\n</ne')).toBe('One');
  expect(changeSoFar('<new>One 1 < 2</new> bye')).toBe('One 1 < 2');
});
