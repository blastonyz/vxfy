"use client";
import { useEffect, useRef } from "react";

/** Calls `fn` now and every `ms` while mounted (latest fn is always used). */
export function useInterval(fn: () => void | Promise<void>, ms: number) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    let alive = true;
    const run = () => {
      if (alive) void ref.current();
    };
    run();
    const id = setInterval(run, ms);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [ms]);
}
