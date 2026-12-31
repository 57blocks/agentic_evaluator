/** One row per trial: who ran, on what, and how it came out. */

import { Tag } from "@/components/tag";
import type { RunView } from "../../../catalog.js";
import { TrialLink } from "@/features/trial/TrialLink";
import type { TrialRow } from "./model";
import { outcomeTone } from "@/lib/tone";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";

export function TrialTable({ run, rows }: { run: RunView; rows: TrialRow[] }) {
  const dirOf = new Map(run.steps.map((s) => [s.id, s.dir]));
  return (
    <ScrollArea className="max-h-[50vh]">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Step</TableHead>
            <TableHead>Candidate</TableHead>
            <TableHead>Input</TableHead>
            <TableHead>Completion</TableHead>
            <TableHead>Outcome</TableHead>
            <TableHead>Note</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r, i) => (
            <TableRow key={`${r.step}-${r.candidate}-${r.input}-${r.trial}-${i}`}>
              <TableCell className="font-mono text-xs">{r.step}</TableCell>
              <TableCell className="font-mono text-xs">{r.candidate}</TableCell>
              <TableCell className="font-mono text-xs">{r.input}</TableCell>
              <TableCell className="font-mono text-xs">{r.completion_state}</TableCell>
              <TableCell className="whitespace-nowrap">
                <Tag tone={outcomeTone(r.task_outcome)}>{r.task_outcome}</Tag>
                {dirOf.has(r.step) && <TrialLink runId={run.id} dir={dirOf.get(r.step)!} trial={r} />}
              </TableCell>
              <TableCell className="text-xs text-muted-foreground">
                {(r.outcome_reasons ?? []).join("; ")}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </ScrollArea>
  );
}
