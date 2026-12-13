"use client";

import { useEffect, useRef, type RefObject } from "react";
import { reducedMotion } from "./motion";

const VERT = `attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }`;

// Procedural grid of rounded tiles (signed-distance field, no geometry/instancing needed) lit from a
// bright backplane placed behind the coin: light leaks through the gaps and rim-lights each tile.
const FRAG = `
precision highp float;
uniform vec2 uRes; uniform float uTime; uniform vec2 uLight; uniform float uR;
uniform vec2 uPtr; uniform float uPulse; uniform float uCell;

float sdBox(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

void main(){
  vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 g = px / uCell;
  vec2 id = floor(g);
  vec2 f = fract(g) - 0.5;
  float vy = px.y / uRes.y;
  float melt = smoothstep(0.64, 0.98, vy);
  float keep = smoothstep(melt * 1.2 - 0.18, melt * 1.2 + 0.02, hash(id + 7.3));
  float d = sdBox(f, vec2(0.455 * (1.0 - melt * 0.55)), 0.17);
  float aa = 1.5 / uCell;
  float shape = 1.0 - smoothstep(-aa, aa, d);
  float tile = shape * keep;
  float gap = 1.0 - shape;
  float rim = tile * (1.0 - smoothstep(0.0, 0.16, -d));

  vec2 tc = (id + 0.5) * uCell;
  float td = length(tc - uLight);
  float dist = length(px - uLight);
  float ex = max(dist - uR * 0.85, 0.0);
  float back = exp(-ex / (uR * 0.62));
  float back2 = exp(-ex / (uR * 1.5));
  float breathe = 0.88 + 0.12 * sin(uTime * 1.3);
  float wave = 0.5 + 0.5 * sin(td / uCell * 1.1 - uTime * 1.8 - uPulse * 6.0);
  float L = (back * 1.5 + back2 * 0.3) * breathe + uPulse * 0.9 * exp(-td / (uR * 1.8));

  float pd = length(px - uPtr) / uCell;
  float ph = exp(-pd * pd * 0.6);

  vec3 lime = vec3(0.66, 1.0, 0.16);
  vec3 hot = vec3(0.85, 1.0, 0.55);
  vec3 col = vec3(0.012, 0.02, 0.012);

  float face = exp(-td / (uR * 1.4)) * (0.10 + 0.06 * wave) + hash(id) * 0.012;
  col += tile * lime * face;
  col += shape * (1.0 - keep) * lime * L * 0.08;
  col += rim * lime * (0.10 * ph + L * 0.55);
  col += gap * (lime * L * 1.1 + hot * back * back * 0.55 + lime * ph * 0.22);

  vec2 q = px - uLight;
  float r = length(q);
  float disc = 1.0 - smoothstep(uR * 0.1, uR * 1.35, r);
  col += hot * disc * disc * 0.5;

  // light projected from the tile corners (grid vertices): hot points + a soft spill
  vec2 vtx = floor(g + 0.5) * uCell;
  float vd = length(px - vtx) / uCell;
  float vL = exp(-length(vtx - uLight) / (uR * 1.5)) * breathe;
  col += hot * exp(-vd * vd * 90.0) * vL * 1.7 + lime * exp(-vd * 7.0) * vL * 0.35;

  // black radial veil: transparent over the coin, opaque toward the edges
  col *= mix(0.1, 1.0, 1.0 - smoothstep(uR * 1.0, uR * 3.4, dist));
  col *= 1.0 - smoothstep(0.7, 1.0, vy);
  col = vec3(1.0) - exp(-clamp(col, 0.0, 4.0) * 1.5);
  col = mix(col, vec3(0.012, 0.024, 0.012), smoothstep(0.9, 1.0, vy));
  gl_FragColor = vec4(col, 1.0);
}`;

interface Props {
  rootRef: RefObject<HTMLElement | null>;
  /** element (inside root) whose centre is the light source / coin */
  targetSelector: string;
  /** 0..1 value driven from outside (pulse when the coin flips) */
  pulse: RefObject<number>;
  className?: string;
}

export default function HeroGrid({ rootRef, targetSelector, pulse, className }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const root = rootRef.current;
    if (!canvas || !root) return;
    const gl = canvas.getContext("webgl", { antialias: false, alpha: false, powerPreference: "low-power" });
    if (!gl) return; // fallback: the CSS grid behind stays visible

    const compile = (type: number, src: string) => {
      const s = gl.createShader(type);
      if (!s) return null;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
    };
    const vs = compile(gl.VERTEX_SHADER, VERT);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG);
    const prog = gl.createProgram();
    if (!vs || !fs || !prog) return;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "p");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const u = (n: string) => gl.getUniformLocation(prog, n);
    const uRes = u("uRes"), uTime = u("uTime"), uLight = u("uLight"), uR = u("uR"), uPtr = u("uPtr"), uPulse = u("uPulse"), uCell = u("uCell");

    const small = window.matchMedia("(max-width: 859px)").matches;
    const dpr = Math.min(window.devicePixelRatio || 1, small ? 1 : 1.5);
    const cssCell = small ? 84 : 132;
    const ptr = { x: -9999, y: -9999 };
    let w = 1, h = 1;

    const resize = () => {
      w = Math.max(1, Math.round(canvas.clientWidth * dpr));
      h = Math.max(1, Math.round(canvas.clientHeight * dpr));
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
    };

    const draw = (t: number) => {
      const target = root.querySelector<HTMLElement>(targetSelector);
      const cr = canvas.getBoundingClientRect();
      let lx = w * 0.72, ly = h * 0.5, r = Math.min(w, h) * 0.3;
      if (target) {
        const tr = target.getBoundingClientRect();
        lx = (tr.left + tr.width / 2 - cr.left) * dpr;
        ly = (tr.top + tr.height / 2 - cr.top) * dpr;
        r = tr.width * 0.36 * dpr;
      }
      if (!Number.isFinite(r) || !Number.isFinite(lx) || !Number.isFinite(ly)) { lx = w * 0.72; ly = h * 0.5; r = Math.min(w, h) * 0.3; }
      r = Math.min(Math.max(r, 40 * dpr), Math.min(w, h) * 0.6);
      gl.uniform2f(uRes, w, h);
      gl.uniform1f(uTime, t);
      gl.uniform2f(uLight, lx, ly);
      gl.uniform1f(uR, r);
      gl.uniform2f(uPtr, ptr.x, ptr.y);
      gl.uniform1f(uPulse, pulse.current ?? 0);
      gl.uniform1f(uCell, cssCell * dpr);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };

    const still = reducedMotion();
    let raf = 0;
    let visible = true;
    const t0 = performance.now();
    const frame = () => {
      raf = 0;
      draw((performance.now() - t0) / 1000);
      if (!still && visible && !document.hidden) raf = requestAnimationFrame(frame);
    };
    const start = () => {
      if (!raf) raf = requestAnimationFrame(frame);
    };

    resize();
    draw(0);
    canvas.dataset.ready = "1";
    if (!still) start();

    const io = new IntersectionObserver(([e]) => {
      visible = !!e?.isIntersecting;
      if (visible && !still) start();
    });
    io.observe(root);
    const onVis = () => { if (!document.hidden && !still) start(); };
    document.addEventListener("visibilitychange", onVis);
    const ro = new ResizeObserver(() => { resize(); draw((performance.now() - t0) / 1000); });
    ro.observe(canvas);
    const onMove = (e: PointerEvent) => {
      const cr = canvas.getBoundingClientRect();
      ptr.x = (e.clientX - cr.left) * dpr;
      ptr.y = (e.clientY - cr.top) * dpr;
    };
    const onLeave = () => { ptr.x = -9999; ptr.y = -9999; };
    root.addEventListener("pointermove", onMove);
    root.addEventListener("pointerleave", onLeave);
    const onLost = (e: Event) => { e.preventDefault(); delete canvas.dataset.ready; };
    canvas.addEventListener("webglcontextlost", onLost);

    return () => {
      if (raf) cancelAnimationFrame(raf);
      io.disconnect();
      ro.disconnect();
      document.removeEventListener("visibilitychange", onVis);
      root.removeEventListener("pointermove", onMove);
      root.removeEventListener("pointerleave", onLeave);
      canvas.removeEventListener("webglcontextlost", onLost);
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
    };
  }, [rootRef, targetSelector, pulse]);

  return <canvas ref={canvasRef} className={className} aria-hidden="true" />;
}
