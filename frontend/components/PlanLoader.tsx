"use client";
import { useState } from "react";
import { describeError } from "../lib/usePlan";

export default function PlanLoader({
  onText,
  onDemo,
}: {
  onText: (t: string) => void;
  onDemo: () => Promise<void>;
}) {
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="card">
      <p>Upload a plan (.json) or use the demo plan.</p>
      <input
        type="file"
        accept="application/json,.json"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f) onText(await f.text());
        }}
      />{" "}
      <button
        type="button"
        onClick={() => {
          setErr(null);
          onDemo().catch((e) => setErr(describeError(e).join("; ")));
        }}
      >
        Load demo plan
      </button>
      {err && <p className="bad">{err}</p>}
    </div>
  );
}
