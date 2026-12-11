import type { RowReport } from "../lib/types";

export function statusLabel(r: RowReport): string {
  if (r.status === "confirmed") return "Confirmed";
  if (r.status === "insufficient") return "Insufficient data";
  return r.substatus === "tx_submitted" ? "Tx submitted, waiting confirmation" : "Pending funding";
}

export default function StatusBadge({ report }: { report: RowReport }) {
  const cls = report.status === "confirmed" ? "ok" : report.status === "insufficient" ? "gray" : report.substatus === "tx_submitted" ? "warn" : "bad";
  return <span className={`badge ${cls}`}>{statusLabel(report)}</span>;
}
