import { AppError } from "@/lib/errors";
import type { Decimal } from "@/ledger/money";

/**
 * Interlink checks between statements (CLAUDE.md G, "Mandatory interlink
 * checks"). A statement that does not tie is never displayed: the report
 * throws InterlinkError, which lists every failed check with its difference.
 * Nothing is ever plugged (C3).
 */
export interface InterlinkFailure {
  check: string;
  /** Column / period the failure belongs to. */
  period: string;
  left: string;
  right: string;
  difference: string;
}

export class InterlinkError extends AppError {
  constructor(
    public readonly report: string,
    public readonly failures: InterlinkFailure[],
  ) {
    super("INTEGRITY", `${report} does not tie and cannot be shown: ${failures.map((f) => `${f.check} (difference ${f.difference})`).join("; ")}.`);
    this.name = "AppError";
  }
}

export class InterlinkChecks {
  private failures: InterlinkFailure[] = [];
  constructor(private readonly report: string) {}

  /** Record a failure unless the two amounts are exactly equal. */
  equal(check: string, period: string, left: Decimal, right: Decimal): void {
    if (left.equals(right)) return;
    this.failures.push({ check, period, left: left.toFixed(2), right: right.toFixed(2), difference: left.minus(right).toFixed(2) });
  }

  assert(): void {
    if (this.failures.length > 0) throw new InterlinkError(this.report, this.failures);
  }
}
