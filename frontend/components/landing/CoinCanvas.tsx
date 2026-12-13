"use client";

import { useEffect, useRef } from "react";
import { reducedMotion } from "./motion";

interface Props {
  /** 0..1, written every frame: 1 when the coin faces the camera (drives the grid light) */
  pulse: { current: number };
  /** called once the 3D coin is drawing; the flat <Image> fallback can be hidden */
  onReady: () => void;
  className?: string;
}

/**
 * Real 3D coin (three.js, loaded lazily): bevelled bronze body with knurled edge, two textured faces with
 * emissive green dots, key light + lime rim lights. Soft bounce + a swing of about +-45 degrees (half profile).
 */
export default function CoinCanvas({ pulse, onReady, className }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let disposed = false;
    let cleanup = () => {};

    (async () => {
      const THREE = await import("three");
      const { RoomEnvironment } = await import("three/examples/jsm/environments/RoomEnvironment.js");
      if (disposed) return;

      let renderer: import("three").WebGLRenderer;
      try {
        renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "low-power" });
      } catch {
        return; // no WebGL: the flat image stays
      }
      const small = window.matchMedia("(max-width: 859px)").matches;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, small ? 1.5 : 2));
      renderer.setClearColor(0x000000, 0);
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.2;
      renderer.outputColorSpace = THREE.SRGBColorSpace;

      const scene = new THREE.Scene();
      const pmrem = new THREE.PMREMGenerator(renderer);
      scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environmentIntensity = 0.7;

      const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
      camera.position.set(0, 0, 5.2);

      const loader = new THREE.TextureLoader();
      const load = (url: string, srgb = true) =>
        new Promise<import("three").Texture>((res, rej) =>
          loader.load(url, (t) => { if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; res(t); }, undefined, rej),
        );
      let face: import("three").Texture, emissive: import("three").Texture;
      try {
        [face, emissive] = await Promise.all([load("/landing/coin-face.webp"), load("/landing/coin-emissive.webp")]);
      } catch {
        renderer.dispose();
        return;
      }
      if (disposed) { renderer.dispose(); return; }

      // knurled edge: vertical ridges as a bump map
      const kc = document.createElement("canvas");
      kc.width = 256; kc.height = 8;
      const kx = kc.getContext("2d")!;
      kx.fillStyle = "#808080"; kx.fillRect(0, 0, 256, 8);
      for (let i = 0; i < 256; i += 4) { kx.fillStyle = "#fff"; kx.fillRect(i, 0, 2, 8); }
      const knurl = new THREE.CanvasTexture(kc);
      knurl.wrapS = THREE.RepeatWrapping; knurl.wrapT = THREE.RepeatWrapping; knurl.repeat.set(2, 2);

      const bronze = new THREE.MeshStandardMaterial({ color: 0xa3aba5, metalness: 0.95, roughness: 0.3 });
      const edgeMat = new THREE.MeshStandardMaterial({
        color: 0x2c3a24, metalness: 0.85, roughness: 0.45, bumpMap: knurl, bumpScale: 1.2,
        emissive: new THREE.Color(0x58fe00), emissiveMap: knurl, emissiveIntensity: 1.25,
      });
      const rimMat = new THREE.MeshStandardMaterial({
        color: 0x7d8a76, metalness: 0.9, roughness: 0.35, emissive: new THREE.Color(0x58fe00), emissiveIntensity: 0.7,
      });
      const faceMat = new THREE.MeshStandardMaterial({
        map: face, metalness: 0.8, roughness: 0.42,
        emissive: new THREE.Color(0x8cff2a), emissiveMap: emissive, emissiveIntensity: 3.4, transparent: true,
      });

      const coin = new THREE.Group();
      const T = 0.42; // thickness: 21% of the coin height
      const side = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, T, 96, 1, true), edgeMat);
      side.rotation.x = Math.PI / 2;
      coin.add(side);
      for (const s of [1, -1]) {
        const cap = new THREE.Mesh(new THREE.CircleGeometry(0.93, 96), faceMat);
        cap.position.z = (s * T) / 2 + s * 0.004;
        if (s < 0) cap.rotation.y = Math.PI;
        coin.add(cap);
        const rim = new THREE.Mesh(new THREE.TorusGeometry(0.965, 0.05, 20, 128), rimMat);
        rim.position.z = (s * T) / 2;
        coin.add(rim);
        const disc = new THREE.Mesh(new THREE.CircleGeometry(0.97, 96), bronze); // under the face, hides gaps
        disc.position.z = (s * T) / 2 - s * 0.002;
        if (s < 0) disc.rotation.y = Math.PI;
        coin.add(disc);
      }
      scene.add(coin);

      const key = new THREE.DirectionalLight(0xf4ffd8, 2.2); key.position.set(-2.5, 3, 4); scene.add(key);
      const rimA = new THREE.PointLight(0xa8ff2a, 38, 12, 2); rimA.position.set(3.2, 1.2, -2.2); scene.add(rimA);
      const rimB = new THREE.PointLight(0x39ff14, 26, 12, 2); rimB.position.set(-3, -1.5, -2.4); scene.add(rimB);
      const fill = new THREE.PointLight(0xc8ff70, 10, 10, 2); fill.position.set(0, -2.5, 3); scene.add(fill);

      const resize = () => {
        const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
      };
      resize();
      const ro = new ResizeObserver(resize);
      ro.observe(canvas);

      const still = reducedMotion();
      const ptr = { x: 0, y: 0, tx: 0, ty: 0 };
      const onMove = (e: PointerEvent) => {
        const r = canvas.getBoundingClientRect();
        ptr.tx = ((e.clientX - r.left) / r.width - 0.5) * 2;
        ptr.ty = ((e.clientY - r.top) / r.height - 0.5) * 2;
      };
      const onLeave = () => { ptr.tx = 0; ptr.ty = 0; };
      const host = canvas.closest("section") ?? canvas;
      host.addEventListener("pointermove", onMove as EventListener);
      host.addEventListener("pointerleave", onLeave);

      let raf = 0, visible = true;
      const t0 = performance.now();
      const draw = (t: number) => {
        ptr.x += (ptr.tx - ptr.x) * 0.06;
        ptr.y += (ptr.ty - ptr.y) * 0.06;
        // soft bounce + half-profile swing (+-45 deg), plus a little pointer-driven tilt
        const swing = still ? 0.5 : Math.sin(t * 0.7) * 0.79;
        coin.rotation.y = swing + ptr.x * 0.22;
        coin.rotation.x = (still ? 0.08 : Math.sin(t * 1.05) * 0.07) + ptr.y * 0.14;
        coin.rotation.z = still ? 0 : Math.sin(t * 0.45) * 0.03;
        coin.position.y = still ? 0 : Math.sin(t * 2.1) * 0.07;
        rimA.position.x = 3.2 + Math.sin(t * 0.7) * 0.8;
        pulse.current = Math.pow(Math.max(0, 1 - Math.abs(swing) / 0.79), 3);
        renderer.render(scene, camera);
      };
      const frame = () => {
        raf = 0;
        draw((performance.now() - t0) / 1000);
        if (!still && visible && !document.hidden) raf = requestAnimationFrame(frame);
      };
      const start = () => { if (!raf) raf = requestAnimationFrame(frame); };
      const io = new IntersectionObserver(([e]) => { visible = !!e?.isIntersecting; if (visible && !still) start(); });
      io.observe(canvas);
      const onVis = () => { if (!document.hidden && !still) start(); };
      document.addEventListener("visibilitychange", onVis);
      const onLost = (e: Event) => { e.preventDefault(); canvas.style.opacity = "0"; };
      canvas.addEventListener("webglcontextlost", onLost);

      draw(0);
      start();
      onReady();

      cleanup = () => {
        if (raf) cancelAnimationFrame(raf);
        io.disconnect();
        ro.disconnect();
        document.removeEventListener("visibilitychange", onVis);
        host.removeEventListener("pointermove", onMove as EventListener);
        host.removeEventListener("pointerleave", onLeave);
        canvas.removeEventListener("webglcontextlost", onLost);
        [side, ...coin.children].forEach((m) => { const mesh = m as import("three").Mesh; mesh.geometry?.dispose(); });
        [bronze, edgeMat, rimMat, faceMat].forEach((m) => m.dispose());
        [face, emissive, knurl].forEach((t) => t.dispose());
        scene.environment?.dispose();
        pmrem.dispose();
        renderer.dispose();
      };
    })();

    return () => {
      disposed = true;
      cleanup();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return <canvas ref={ref} className={className} aria-hidden="true" />;
}
