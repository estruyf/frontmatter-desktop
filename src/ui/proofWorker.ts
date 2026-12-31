// Harper, the checker behind the corrections. It works next to the page, so that typing never waits
// for it, and it is all on this computer: no text goes anywhere.

import { Dialect, LocalLinter, SuggestionKind } from 'harper.js';
import { slimBinary } from 'harper.js/slimBinary';
import { type English, type Issue, levelOf, likelyWords, type Suggestion } from '../core/proof';

export interface ProofQuestion {
  id: number;
  text: string;
  english: English;
  words: string[];
}
export type ProofAnswer = { id: number; issues: Issue[] } | { id: number; error: string };

const DIALECT: Record<English, Dialect> = { american: Dialect.American, british: Dialect.British, australian: Dialect.Australian, canadian: Dialect.Canadian, indian: Dialect.Indian };
const HOW = { [SuggestionKind.Replace]: 'replace', [SuggestionKind.Remove]: 'remove', [SuggestionKind.InsertAfter]: 'after' } as const;

let linter: LocalLinter | undefined;
let made = '';
/** A checker for this kind of English, that knows these words. */
async function linterFor({ english, words }: ProofQuestion): Promise<LocalLinter> {
  const wanted = JSON.stringify([english, words]);
  if (linter && made === wanted) {
    return linter;
  }
  linter ??= new LocalLinter({ binary: slimBinary, dialect: DIALECT[english] });
  await linter.setDialect(DIALECT[english]);
  await linter.clearWords();
  await linter.importWords(words);
  // How a heading is written is up to the site.
  await linter.setLintConfig({ ...(await linter.getDefaultLintConfig()), UseTitleCase: false });
  made = wanted;
  return linter;
}

async function check(question: ProofQuestion): Promise<Issue[]> {
  const found = await (await linterFor(question)).lint(question.text, { language: 'markdown' });
  return found.map((lint) => {
    const { start, end } = lint.span();
    const kind = lint.lint_kind();
    const word = kind === 'Spelling' && !/\s/.test(lint.get_problem_text());
    const given = lint.suggestions().map((s): Suggestion => ({ how: HOW[s.kind()], text: s.get_replacement_text() }));
    const issue: Issue = {
      from: start,
      to: end,
      level: levelOf(kind),
      word,
      message: lint.message().replace(/`([^`]*)`/g, '“$1”'),
      suggestions: word && given.every((s) => s.how === 'replace') ? likelyWords(lint.get_problem_text(), given.map((s) => s.text)).map((text) => ({ how: 'replace', text })) : given,
    };
    // It is in the memory of Harper, which does not clean up by itself.
    lint.free();
    return issue;
  });
}

// One at a time: the settings of the checker belong to a question.
let last: Promise<unknown> = Promise.resolve();
addEventListener('message', ({ data }: MessageEvent<ProofQuestion>) => {
  last = last.then(async () => {
    let answer: ProofAnswer;
    try {
      answer = { id: data.id, issues: await check(data) };
    } catch (e) {
      linter = undefined;
      answer = { id: data.id, error: String((e as Error)?.message ?? e) };
    }
    postMessage(answer);
  });
});
