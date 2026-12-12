import katex from "katex";
export function renderFormula(latex: string, display = false): string | null {
  if (latex.length > 10000) return null;
  try {
    return katex.renderToString(latex, {
      output: "mathml",
      displayMode: display,
      throwOnError: true,
      trust: false,
      strict: "error",
      maxExpand: 500,
    });
  } catch {
    return null;
  }
}
export function splitMath(
  text: string,
): { text: string; math: boolean; display: boolean }[] {
  const result: { text: string; math: boolean; display: boolean }[] = [];
  const pattern = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;
  let offset = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index! > offset)
      result.push({
        text: text.slice(offset, match.index),
        math: false,
        display: false,
      });
    result.push({
      text: match[1] ?? match[2],
      math: true,
      display: match[1] !== undefined,
    });
    offset = match.index! + match[0].length;
  }
  if (offset < text.length)
    result.push({ text: text.slice(offset), math: false, display: false });
  return result;
}
