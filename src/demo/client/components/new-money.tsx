/** The line under a cost that includes reused results: what the run paid itself. Nothing when it reused none. */

import { newMoney } from "@/lib/format";

export function NewMoney({ usd, reusedUsd }: { usd: number | null; reusedUsd?: number }) {
  const text = newMoney(usd, reusedUsd);
  return text ? <span className="block font-sans text-[11px] text-muted-foreground">{text}</span> : null;
}
