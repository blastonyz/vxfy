"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PLAN_URL } from "./config";
import { parseAndHashPlan, PlanError } from "./plan";
import type { Plan } from "./types";

// Mock convenience: the loaded plan text survives a reload via localStorage.
// The real app takes the plan from a file/URL each time; nothing authoritative lives here.
const KEY = "vxfy.plan.text.v1";

export type PlanState =
  | { kind: "loading" }
  | { kind: "empty" }
  | { kind: "error"; issues: string[] }
  | { kind: "ok"; plan: Plan; hash: string };

export function describeError(e: unknown): string[] {
  if (e instanceof PlanError) return e.issues;
  if (e instanceof SyntaxError) return [`Not valid JSON: ${e.message}`];
  return [e instanceof Error ? e.message : String(e)];
}

export function usePlan() {
  const [text, setText] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    setText(window.localStorage.getItem(KEY));
  }, []);

  const state: PlanState = useMemo(() => {
    if (text === undefined) return { kind: "loading" };
    if (!text) return { kind: "empty" };
    try {
      const { plan, hash } = parseAndHashPlan(text);
      return { kind: "ok", plan, hash };
    } catch (e) {
      return { kind: "error", issues: describeError(e) };
    }
  }, [text]);

  const setPlanText = useCallback((t: string) => {
    window.localStorage.setItem(KEY, t);
    setText(t);
  }, []);

  const clear = useCallback(() => {
    window.localStorage.removeItem(KEY);
    setText(null);
  }, []);

  const loadDemo = useCallback(async () => {
    const res = await fetch(PLAN_URL, { cache: "no-store" });
    if (!res.ok) throw new Error(`Could not load ${PLAN_URL} (${res.status})`);
    setPlanText(await res.text());
  }, [setPlanText]);

  return { state, setPlanText, clear, loadDemo };
}
