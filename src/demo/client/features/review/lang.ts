/**
 * The review page's language: the one the task author wrote to the reviewer
 * in, so the page never says one half in English and the other in Chinese.
 */

import type { Lang } from "./copy";

/** Chinese when it has at least as many Chinese characters as Latin words; "PR" or "JSON" in it changes nothing. */
export function langOf(text: string): Lang {
  const chinese = text.match(/[\u3400-\u9fff]/g)?.length ?? 0;
  const latin = text.match(/[A-Za-z]+/g)?.length ?? 0;
  return chinese > 0 && chinese >= latin ? "zh" : "en";
}

/** Before a session is loaded there is no task text yet: the browser's language. */
export function browserLang(tag: string): Lang {
  return tag.toLowerCase().startsWith("zh") ? "zh" : "en";
}
