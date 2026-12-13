"use client";

import { useEffect, useRef, type RefObject } from "react";
import { reducedMotion } from "./motion";

/**
 * Block wall (igloo-style): one InstancedMesh of bevelled blocks standing on a base plane, a second plane far behind,
 * and a handful of point lights sitting in the gaps at grid vertices, out of phase with each other, so light spills
 * out of the seams and the layers read as depth. Hover: blocks near the cursor turn ~25 degrees around Z and lift.
 * Cost: 1 draw call for the blocks, 2 for the planes, no shadow maps, render only while something is moving.
 */
const CELL = 1.1; // pitch between block centres (block is 1 wide: 0.1 gap)
const MAX_COLS = 46;
const MAX_ROWS = 30;
const TURN = (25 * Math.PI) / 180;
const RADIUS = 3.1; // world units

interface Props {
  className?: string;
  /** hero wiring: the sun sits behind the element matching targetSelector (the coin) */
  rootRef?: RefObject<HTMLElement | null>;
  targetSelector?: string;
  /** 0..1 written by the coin every frame: 1 when it faces the camera */
  pulse?: RefObject<number>;
}

const LIME = 0x58fe00;

export default function BlockScene({ className, rootRef, targetSelector, pulse }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let disposed = false;
    let cleanup = () => {};

    (async () => {
      const THREE = await import("three");
      const { RoundedBoxGeometry } = await import("three/examples/jsm/geometries/RoundedBoxGeometry.js");
      const { RoomEnvironment } = await import("three/examples/jsm/environments/RoomEnvironment.js");
      if (disposed) return;

      let renderer: import("three").WebGLRenderer;
      try {
        renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "low-power" });
      } catch {
        canvas.dataset.fallback = "1";
        return;
      }
      const small = window.matchMedia("(max-width: 859px)").matches;
      const still = reducedMotion();
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, small ? 1 : 1.5));
      renderer.setClearColor(0x020402, 1);
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.0;

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 80);
      const camZ = 15;
      camera.position.set(0, 0, camZ);

      // --- environment (one-time PMREM) so the metal has something to reflect
      const pmrem = new THREE.PMREMGenerator(renderer);
      const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environment = envTex;

      // --- base plane (blocks stand on it) + a "sun": one emissive plane behind the blocks, light leaks out of the seams
      const baseMat = new THREE.MeshBasicMaterial({ color: 0x020402 });
      const planeGeo = new THREE.PlaneGeometry(140, 90);
      const base = new THREE.Mesh(planeGeo, baseMat);
      base.position.z = -0.35;
      scene.add(base);

      const gc = document.createElement("canvas");
      gc.width = gc.height = 512;
      const gx = gc.getContext("2d");
      if (gx) {
        const g = gx.createRadialGradient(256, 256, 0, 256, 256, 256);
        g.addColorStop(0, "rgba(234,255,176,1)");
        g.addColorStop(0.14, "rgba(170,255,80,1)");
        g.addColorStop(0.26, "rgba(88,254,0,0.92)");
        g.addColorStop(0.46, "rgba(88,254,0,0.3)");
        g.addColorStop(0.72, "rgba(88,254,0,0.07)");
        g.addColorStop(1, "rgba(88,254,0,0)");
        gx.fillStyle = g;
        gx.fillRect(0, 0, 512, 512);
      }
      const sunTex = new THREE.CanvasTexture(gc);
      sunTex.colorSpace = THREE.SRGBColorSpace;
      const sunMat = new THREE.MeshBasicMaterial({ map: sunTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
      const sunGeo = new THREE.PlaneGeometry(1, 1);
      const sun = new THREE.Mesh(sunGeo, sunMat);
      sun.position.z = -0.33;
      scene.add(sun);

      // --- blocks: a dark, matte-metal front face (no refraction); the faces perpendicular to it (the depth walls)
      // emit the lime. The face test uses the object-space normal, so it survives the Z turn on hover.
      const depth = 0.62;
      const blockGeo = new RoundedBoxGeometry(1, 1, depth, 3, 0.11);
      const blockMat = new THREE.MeshStandardMaterial({ color: 0x050a04, metalness: 0.6, roughness: 0.55, envMapIntensity: 0.12 });
      const emitU = { uSun: { value: new THREE.Vector2(0, 0) }, uSunR: { value: 4 }, uLime: { value: new THREE.Color(LIME) } };
      blockMat.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, emitU);
        sh.vertexShader = sh.vertexShader
          .replace("#include <common>", "#include <common>\nvarying vec3 vObjN;\nvarying vec2 vWP;")
          .replace("#include <begin_vertex>", "#include <begin_vertex>\nvObjN = normal;\nvWP = (modelMatrix * instanceMatrix * vec4(position, 1.0)).xy;");
        sh.fragmentShader = sh.fragmentShader
          .replace("#include <common>", "#include <common>\nvarying vec3 vObjN;\nvarying vec2 vWP;\nuniform vec2 uSun; uniform float uSunR; uniform vec3 uLime;")
          .replace(
            "#include <emissivemap_fragment>",
            `#include <emissivemap_fragment>
            float wall = 1.0 - smoothstep(0.3, 0.8, abs(vObjN.z));
            float near = exp(-length(vWP - uSun) / (uSunR * 3.2));
            float lit = vColor.r;
            totalEmissiveRadiance += uLime * wall * lit * (0.22 + 1.5 * near);`,
          );
      };
      const mesh = new THREE.InstancedMesh(blockGeo, blockMat, MAX_COLS * MAX_ROWS);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      scene.add(mesh);

      // --- lights: fixed. A point light at the sun (lights the seam walls), a soft key for the faces.
      const sunLight = new THREE.PointLight(LIME, 60, 16, 2);
      sunLight.position.set(0, 0, 0.05);
      scene.add(sunLight);
      scene.add(new THREE.AmbientLight(0x10200a, 0.12));
      const key = new THREE.DirectionalLight(0xd8ffb0, 0.12);
      key.position.set(-7, 9, 12);
      scene.add(key);
      // axis light (on the coin's Z axis, just in front of the block layer) + 3 on the circumference, 120 degrees apart
      const axis = new THREE.PointLight(LIME, 22, 9, 2);
      scene.add(axis);
      const ring = Array.from({ length: 3 }, () => {
        const l = new THREE.PointLight(LIME, 26, 9, 2);
        scene.add(l);
        return l;
      });
      let sunR = 4;
      let sunX = 3.5;
      let sunY = 0;

      // --- layout (instances are laid out for the visible area, recomputed on resize)
      const cur = new Float32Array(MAX_COLS * MAX_ROWS); // current turn per block
      const lift = new Float32Array(MAX_COLS * MAX_ROWS);
      const px = new Float32Array(MAX_COLS * MAX_ROWS);
      const py = new Float32Array(MAX_COLS * MAX_ROWS);
      let count = 0;
      const layout = (w: number, h: number) => {
        const aspect = w / h;
        const visH = 2 * Math.tan((camera.fov * Math.PI) / 360) * camZ;
        const visW = visH * aspect;
        const cols = Math.min(MAX_COLS, Math.ceil(visW / CELL) + 3);
        const rows = Math.min(MAX_ROWS, Math.ceil(visH / CELL) + 3);
        count = 0;
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            px[count] = (c - (cols - 1) / 2) * CELL;
            py[count] = (r - (rows - 1) / 2) * CELL;
            count++;
          }
        }
        mesh.count = count;
        const col = new THREE.Color();
        for (let i = 0; i < count; i++) {
          const n = px[i] / visW - py[i] / visH; // < 0 above/left of the diagonal
          const t = Math.min(1, Math.max(0, (n + 0.2) / 0.35));
          const f = t * t * (3 - 2 * t);
          const v = 0.04 + 0.96 * f;
          col.setRGB(v, v, v);
          mesh.setColorAt(i, col);
        }
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      };

      const placeSun = (w: number, h: number) => {
        const visH = 2 * Math.tan((camera.fov * Math.PI) / 360) * camZ;
        const visW = visH * (w / h);
        const root = rootRef?.current;
        const target = root && targetSelector ? root.querySelector<HTMLElement>(targetSelector) : null;
        if (target) {
          const cr = canvas.getBoundingClientRect();
          const tr = target.getBoundingClientRect();
          sunX = (((tr.left + tr.width / 2 - cr.left) / cr.width) * 2 - 1) * (visW / 2);
          sunY = -(((tr.top + tr.height / 2 - cr.top) / cr.height) * 2 - 1) * (visH / 2);
          sunR = Math.max(1.5, (tr.width / cr.width) * visW * 0.5);
        } else {
          sunX = visW * 0.22;
          sunY = 0;
          sunR = Math.min(visW, visH) * 0.2;
        }
        sun.position.x = sunX;
        sun.position.y = sunY;
        sunLight.position.x = sunX;
        sunLight.position.y = sunY;
        emitU.uSun.value.set(sunX, sunY);
        emitU.uSunR.value = sunR;
        axis.position.set(sunX, sunY, 0.9);
        ring.forEach((l, i) => {
          const a = (i / ring.length) * Math.PI * 2 + Math.PI / 2;
          l.position.set(sunX + Math.cos(a) * sunR * 1.25, sunY + Math.sin(a) * sunR * 1.25, 0.05);
        });
      };

      const resize = () => {
        const w = canvas.clientWidth || 1;
        const h = canvas.clientHeight || 1;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        layout(w, h);
        placeSun(w, h);
        dirty = true;
      };

      // --- pointer -> world point on the z = 0 plane
      const ray = new THREE.Raycaster();
      const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
      const hit = new THREE.Vector3();
      const ndc = new THREE.Vector2();
      let hx = 1e4;
      let hy = 1e4;
      let tx = 0; // camera parallax target
      let ty = 0;
      let dirty = true;
      const onMove = (e: PointerEvent) => {
        const r = canvas.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) {
          hx = hy = 1e4;
          tx = ty = 0;
          dirty = true;
          return;
        }
        ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -(((e.clientY - r.top) / r.height) * 2 - 1));
        ray.setFromCamera(ndc, camera);
        if (ray.ray.intersectPlane(plane, hit)) {
          hx = hit.x;
          hy = hit.y;
        }
        tx = ndc.x * 0.9;
        ty = ndc.y * 0.55;
        dirty = true;
      };
      const onLeave = () => {
        hx = hy = 1e4;
        tx = ty = 0;
        dirty = true;
      };

      let lastPulse = -1;
      const dummy = new THREE.Object3D();
      const step = (dt: number) => {
        let moving = false;
        const k = 1 - Math.exp(-dt * 11);
        for (let i = 0; i < count; i++) {
          const dx = px[i] - hx;
          const dy = py[i] - hy;
          const d = Math.sqrt(dx * dx + dy * dy);
          const f = d < RADIUS ? Math.pow(1 - d / RADIUS, 1.6) : 0;
          const targetA = f * TURN;
          const targetL = f * 0.34;
          const a = cur[i] + (targetA - cur[i]) * k;
          const l = lift[i] + (targetL - lift[i]) * k;
          if (Math.abs(a - targetA) > 0.0008 || Math.abs(l - targetL) > 0.0008) moving = true;
          cur[i] = a;
          lift[i] = l;
          dummy.position.set(px[i], py[i], l);
          dummy.rotation.set(0, 0, a);
          dummy.updateMatrix();
          mesh.setMatrixAt(i, dummy.matrix);
        }
        mesh.instanceMatrix.needsUpdate = true;

        // the sun breathes with the coin
        const pu = pulse?.current ?? 0;
        const sc = sunR * (5.6 + 1.4 * pu);
        sun.scale.set(sc, sc, 1);
        sunMat.opacity = still ? 1 : 0.86 + 0.14 * pu;
        sunLight.intensity = 55 + 70 * pu;
        axis.intensity = 18 + 14 * pu;
        ring.forEach((l) => (l.intensity = 22 + 16 * pu));
        if (Math.abs(pu - lastPulse) > 0.002) {
          lastPulse = pu;
          moving = true;
        }
        // camera parallax
        camera.position.x += (tx - camera.position.x) * Math.min(1, dt * 3);
        camera.position.y += (ty - camera.position.y) * Math.min(1, dt * 3);
        camera.lookAt(0, 0, 0);
        if (Math.abs(tx - camera.position.x) > 0.002 || Math.abs(ty - camera.position.y) > 0.002) moving = true;
        return moving;
      };

      resize();
      const ro = new ResizeObserver(resize);
      ro.observe(canvas);
      window.addEventListener("pointermove", onMove, { passive: true });
      document.addEventListener("pointerleave", onLeave);

      let visible = true;
      const io = new IntersectionObserver(([e]) => {
        visible = e.isIntersecting;
        if (visible) schedule();
      });
      io.observe(canvas);

      let raf = 0;
      let last = performance.now();
      const frame = (now: number) => {
        raf = 0;
        if (disposed || !visible || document.hidden) return;
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        const moving = step(dt);
        renderer.render(scene, camera);
        dirty = false;
        if (moving || dirty || (!still && pulse)) schedule();
      };
      const schedule = () => {
        if (!raf && !disposed) {
          last = performance.now();
          raf = requestAnimationFrame(frame);
        }
      };
      const onVis = () => {
        if (!document.hidden) schedule();
      };
      document.addEventListener("visibilitychange", onVis);
      canvas.dataset.ready = "1";
      schedule();

      cleanup = () => {
        cancelAnimationFrame(raf);
        ro.disconnect();
        io.disconnect();
        window.removeEventListener("pointermove", onMove);
        document.removeEventListener("pointerleave", onLeave);
        document.removeEventListener("visibilitychange", onVis);
        blockGeo.dispose();
        planeGeo.dispose();
        blockMat.dispose();
        baseMat.dispose();
        sunMat.dispose();
        sunTex.dispose();
        sunGeo.dispose();
        envTex.dispose();
        pmrem.dispose();
        mesh.dispose();
        renderer.dispose();
      };
    })();

    return () => {
      disposed = true;
      cleanup();
    };
  }, []);

  return <canvas ref={ref} className={className} style={{ display: "block", width: "100%", height: "100%" }} />;
}
