// `encodeEmoji` on a field: the file has `\u1F35E` where the writer sees 🍞. The same notation as
// the extension, for sites that can't handle the character itself.

const ONE = /\p{Extended_Pictographic}/u;

export const encodeEmoji = (text: string): string => text.replace(/\p{Extended_Pictographic}/gu, (c) => `\\u${c.codePointAt(0)!.toString(16).toUpperCase()}`);

/** Back to what a writer sees. The notation has no end, so the first code that is an emoji counts. */
export const decodeEmoji = (text: string): string => text.replace(/\\u([0-9A-F]{2,6})/g, (all, code: string) => {
  for (let i = 2; i <= code.length; i++) {
    const point = parseInt(code.slice(0, i), 16);
    if (point <= 0x10ffff && ONE.test(String.fromCodePoint(point))) {
      return String.fromCodePoint(point) + code.slice(i);
    }
  }
  return all;
});
