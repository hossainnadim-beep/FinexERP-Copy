/** Standard report heading. Every report states its basis (CLAUDE.md H9). */
export function ReportHeader({ company, title, period, basis }: { company: string; title: string; period: string; basis: string }) {
  return (
    <div className="mb-4 text-center">
      <div className="text-sm text-muted-foreground">{company}</div>
      <h2 className="text-lg font-semibold">{title}</h2>
      <div className="text-sm">{period}</div>
      <div className="text-xs text-muted-foreground" data-testid="report-basis">{basis}</div>
    </div>
  );
}
