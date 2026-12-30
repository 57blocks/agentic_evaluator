/**
 * What the reviewer is here to do: the task author's instructions, how the
 * page works, and the full rules. The instructions never fold; the how-to is
 * open until the first verdict, then gets out of the way.
 */

import type { ReviewCopy } from "./copy";

interface Props {
  copy: ReviewCopy;
  instructions: string | null;
  rules: string;
  /** True until this reviewer has given a verdict. */
  firstTime: boolean;
}

export function ReviewGuide({ copy, instructions, rules, firstTime }: Props) {
  return (
    <section className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <p className="whitespace-pre-line text-base font-medium leading-relaxed">{instructions ?? copy.defaultInstructions}</p>
      <details open={firstTime}>
        <summary className="cursor-pointer text-sm font-semibold">{copy.howTitle}</summary>
        <ol className="mt-2 flex list-decimal flex-col gap-1 pl-5 text-sm text-muted-foreground">
          {copy.how.map((step) => <li key={step}>{step}</li>)}
        </ol>
      </details>
      <details>
        <summary className="cursor-pointer text-sm font-semibold">{copy.fullRules}</summary>
        <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap font-sans text-sm">{rules}</pre>
      </details>
    </section>
  );
}
