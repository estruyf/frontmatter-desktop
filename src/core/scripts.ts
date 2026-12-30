// What a script printed, read the way the extension reads it (CustomScript.ts).

import { readJsonc } from './jsonc';
import type { ContentType, FrontMatterData, Script } from './types';

export interface Question {
  name: string;
  message: string;
  default?: string;
  options?: string[];
}

export type ScriptOutput =
  | { kind: 'text'; text: string }
  | { kind: 'questions'; questions: Question[] }
  | { kind: 'fields'; fields: FrontMatterData }
  /** For the field whose button started it. */
  | { kind: 'value'; value: unknown }
  | { kind: 'open'; url?: string; path?: string }
  | { kind: 'delete'; path: string; replacedBy?: string }
  | { kind: 'copy'; path: string; to: string }
  | { kind: 'unsupported'; action: string };

export function readOutput(stdout: string, folder: string): ScriptOutput {
  const data = readJsonc(stdout) as Record<string, unknown>;
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { kind: 'text', text: stdout.trim() };
  }
  const local = (p: unknown) => (typeof p === 'string' ? (p.startsWith(`${folder}/`) ? p.slice(folder.length + 1) : p) : '');
  if (Array.isArray(data.questions)) {
    return { kind: 'questions', questions: (data.questions as Question[]).filter((q) => q?.name && q.message) };
  }
  if (data.frontmatter && typeof data.frontmatter === 'object') {
    return { kind: 'fields', fields: data.frontmatter as FrontMatterData };
  }
  switch (data.fmAction) {
    case undefined:
      return { kind: 'text', text: stdout.trim() };
    case 'open':
      return /^https?:\/\//i.test(String(data.fmPath)) ? { kind: 'open', url: String(data.fmPath) } : { kind: 'open', path: local(data.fmPath) };
    case 'fieldAction':
      return { kind: 'value', value: data.fmFieldValue };
    case 'deleteMedia':
      return { kind: 'delete', path: local(data.fmPath) };
    case 'copyMediaMetadataAndDelete':
      return { kind: 'delete', path: local(data.fmSourcePath), replacedBy: local(data.fmDestinationPath) };
    case 'copyMediaMetadata':
      return { kind: 'copy', path: local(data.fmSourcePath), to: local(data.fmDestinationPath) };
    default:
      return { kind: 'unsupported', action: String(data.fmAction) };
  }
}

export const scriptsFor = (scripts: Script[], type: ContentType) =>
  scripts.filter((s) => s.type === 'content' && !s.bulk && (!s.contentTypes?.length || s.contentTypes.includes(type.name)));
