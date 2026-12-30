/**
 * What both answers were given. Long material is cut to a preview, and says
 * so: the question often comes last, after pages of policy, and a bare
 * scroll area hides that there is more.
 */

import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ReviewCopy } from "./copy";

/** Mount with `key={pair.id}`: each pair starts from the preview. */
export function Material({ copy, text }: { copy: ReviewCopy; text: string }) {
  const body = useRef<HTMLPreElement>(null);
  const [cut, setCut] = useState(false);
  const [all, setAll] = useState(false);
  useLayoutEffect(() => {
    const el = body.current;
    if (!el || all) return undefined; // shown in full: keep the button that folds it back
    const measure = () => setCut(el.scrollHeight > el.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure); // a narrower window wraps into more lines
    observer.observe(el);
    return () => observer.disconnect();
  }, [all]);

  return (
    <section className="flex flex-col gap-2 rounded-lg border bg-card px-4 py-3">
      <h3 className="text-sm font-semibold">{copy.material}</h3>
      <pre ref={body} className={cn("overflow-hidden whitespace-pre-wrap break-words font-sans text-sm leading-relaxed", !all && "max-h-96")}>{text}</pre>
      {cut && (
        <div className="flex items-center gap-3 border-t pt-2">
          <Button variant="outline" size="sm" aria-expanded={all} onClick={() => setAll(!all)}>{all ? copy.showLess : copy.showAll}</Button>
          {!all && <span className="text-sm text-muted-foreground">{copy.moreBelow}</span>}
        </div>
      )}
    </section>
  );
}
