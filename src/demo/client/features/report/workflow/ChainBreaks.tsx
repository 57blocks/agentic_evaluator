/** Which step the end-to-end chains stopped at, and what was wrong there. */

import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { CHAIN_BREAKS_NOTE, chainBreakLine, chainBreakRows } from "../../../../../canon/chain-breaks.js";
import type { WorkflowRecord } from "../../../../../canon/workflow.js";
import { Note, Section } from "../Section";

export function ChainBreaks({ record }: { record: WorkflowRecord }) {
  const arms = ([["Control arm", record.e2e_control], ["Recommended combination", record.e2e_proposed]] as const).flatMap(([label, arm]) =>
    arm?.breaks ? [{ ...arm, label, breaks: arm.breaks }] : [],
  );
  if (arms.length === 0) return null;
  const rows = arms.flatMap((a) => chainBreakRows(a.breaks).map((row) => ({ label: a.label, row })));
  return (
    <Section title="Where the chains stopped" hint="By step and reason.">
      <ul className="flex flex-col gap-1 text-sm">
        {arms.map((a) => <li key={a.label}><span className="font-medium">{a.label}</span>: {chainBreakLine(a)}</li>)}
      </ul>
      {rows.length > 0 && (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Arm</TableHead><TableHead>Stopped at</TableHead><TableHead>Outcome</TableHead><TableHead>What was wrong</TableHead>
                <TableHead className="text-right">Cases</TableHead><TableHead className="text-right">Inputs</TableHead><TableHead>Example</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(({ label, row }) => (
                <TableRow key={`${label}/${row.step}/${row.outcome}/${row.what}`}>
                  <TableCell className="align-top font-medium">{label}</TableCell>
                  <TableCell className="align-top">{row.step} <span className="font-mono text-muted-foreground">{row.candidate}</span></TableCell>
                  <TableCell className="align-top">{row.outcome}</TableCell>
                  <TableCell className="align-top whitespace-normal">{row.what}</TableCell>
                  <TableCell className="text-right align-top font-mono">{row.cases}</TableCell>
                  <TableCell className="text-right align-top font-mono">{row.inputs ?? "—"}</TableCell>
                  <TableCell className="align-top whitespace-normal">
                    {row.example ? `${row.example.input} · t${row.example.trial}` : "—"}
                    {row.example?.evidence && <span className="block text-xs text-muted-foreground">{row.example.evidence}</span>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Note>{CHAIN_BREAKS_NOTE}</Note>
        </>
      )}
    </Section>
  );
}
