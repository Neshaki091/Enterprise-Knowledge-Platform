import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { FRAGMENT_SHADER, VERTEX_SHADER } from "./shaders/aurora";

export interface LoginSceneProps {
  /** false khi prefers-reduced-motion hoặc không có WebGL → chỉ render poster CSS tĩnh. */
  enabled: boolean;
  className?: string;
}

type AnyGL = WebGL2RenderingContext | WebGLRenderingContext;

function compileShader(gl: AnyGL, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("Không tạo được đối tượng shader");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? "không rõ nguyên nhân";
    gl.deleteShader(shader);
    throw new Error(`Biên dịch shader thất bại: ${log}`);
  }
  return shader;
}

function createProgram(gl: AnyGL, vertexSource: string, fragmentSource: string): WebGLProgram {
  const vertexShader = compileShader(gl, gl.VERTEX_SHADER, vertexSource);
  const fragmentShader = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
  const program = gl.createProgram();
  if (!program) throw new Error("Không tạo được chương trình WebGL");
  gl.attachShader(program, vertexShader);
  gl.attachShader(program, fragmentShader);
  gl.linkProgram(program);
  gl.deleteShader(vertexShader);
  gl.deleteShader(fragmentShader);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) ?? "không rõ nguyên nhân";
    gl.deleteProgram(program);
    throw new Error(`Liên kết shader thất bại: ${log}`);
  }
  return program;
}

/** Vẽ poster Canvas2D một lần (fallback khi mất WebGL hoặc máy quá yếu). */
function paintPoster(host: HTMLElement, signal: { disposed: boolean }): () => void {
  const render = (): void => {
    if (signal.disposed) return;
    host.replaceChildren();
    const canvas = document.createElement("canvas");
    canvas.className = "block h-full w-full";
    canvas.setAttribute("aria-hidden", "true");
    const context = canvas.getContext("2d");
    if (!context) return;

    const rect = host.getBoundingClientRect();
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const cssWidth = Math.max(1, rect.width);
    const cssHeight = Math.max(1, rect.height);
    canvas.width = Math.round(cssWidth * ratio);
    canvas.height = Math.round(cssHeight * ratio);
    context.scale(ratio, ratio);

    const background = context.createLinearGradient(0, 0, 0, cssHeight);
    background.addColorStop(0, "#05070f");
    background.addColorStop(1, "#0a1124");
    context.fillStyle = background;
    context.fillRect(0, 0, cssWidth, cssHeight);

    const blobs: Array<[number, number, number, string]> = [
      [0.18, 0.16, 0.62, "rgba(45, 212, 238, 0.30)"],
      [0.06, 0.52, 0.55, "rgba(124, 92, 255, 0.28)"],
      [0.68, 0.1, 0.5, "rgba(59, 130, 246, 0.20)"],
    ];
    for (const [x, y, radius, color] of blobs) {
      const gradient = context.createRadialGradient(
        cssWidth * x,
        cssHeight * y,
        0,
        cssWidth * x,
        cssHeight * y,
        Math.max(cssWidth, cssHeight) * radius,
      );
      gradient.addColorStop(0, color);
      gradient.addColorStop(1, "rgba(0, 0, 0, 0)");
      context.fillStyle = gradient;
      context.fillRect(0, 0, cssWidth, cssHeight);
    }

    const pseudoRandom = (seed: number): number => {
      const value = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
      return value - Math.floor(value);
    };
    for (let index = 0; index < 110; index += 1) {
      const x = pseudoRandom(index) * cssWidth;
      const y = pseudoRandom(index + 71) * cssHeight * 0.72;
      const radius = 0.5 + pseudoRandom(index + 13) * 1.1;
      context.beginPath();
      context.arc(x, y, radius, 0, Math.PI * 2);
      context.fillStyle = `rgba(140, 220, 255, ${0.18 + pseudoRandom(index + 37) * 0.5})`;
      context.fill();
    }

    context.strokeStyle = "rgba(70, 150, 230, 0.14)";
    context.lineWidth = 1;
    for (let index = 1; index <= 12; index += 1) {
      const y = cssHeight * 0.7 + cssHeight * 0.3 * Math.pow(index / 12, 2.2);
      context.beginPath();
      context.moveTo(0, y);
      context.lineTo(cssWidth, y);
      context.stroke();
    }

    host.appendChild(canvas);
  };

  render();
  let timer = 0;
  const onResize = (): void => {
    window.clearTimeout(timer);
    timer = window.setTimeout(render, 160);
  };
  window.addEventListener("resize", onResize);
  return () => {
    window.clearTimeout(timer);
    window.removeEventListener("resize", onResize);
  };
}

/**
 * Nền "Neural Lattice" cho trang xác thực.
 * Thang fallback: WebGL2/WebGL1 động → Canvas2D tĩnh → poster CSS của AuthLayout.
 * Không đọc token/API; canvas chỉ nhận thời gian + vị trí con trỏ.
 */
export function LoginScene({ enabled, className }: LoginSceneProps) {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!enabled) return;
    const host = hostRef.current;
    if (!host) return;

    const signal = { disposed: false };
    let rafId = 0;
    let running = false;
    let inView = true;
    let detach: (() => void) | null = null;
    let posterCleanup: (() => void) | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let intersectionObserver: IntersectionObserver | null = null;

    const showPoster = (reason?: string): void => {
      if (signal.disposed) return;
      running = false;
      window.cancelAnimationFrame(rafId);
      detach?.();
      detach = null;
      resizeObserver?.disconnect();
      resizeObserver = null;
      if (reason) console.warn(`[LoginScene] Chuyển sang Canvas2D: ${reason}`);
      posterCleanup?.();
      posterCleanup = paintPoster(host, signal);
    };

    const boot = (): void => {
      const canvas = document.createElement("canvas");
      canvas.className = "block h-full w-full";
      canvas.setAttribute("aria-hidden", "true");
      host.replaceChildren(canvas);

      const options: WebGLContextAttributes = {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        powerPreference: "low-power",
        preserveDrawingBuffer: false,
      };
      const gl = (canvas.getContext("webgl2", options) ??
        canvas.getContext("webgl", options)) as AnyGL | null;
      if (!gl) {
        showPoster("trình duyệt không cấp WebGL context");
        return;
      }

      let program: WebGLProgram;
      try {
        program = createProgram(gl, VERTEX_SHADER, FRAGMENT_SHADER);
      } catch (error) {
        console.warn("[LoginScene] Không khởi tạo được shader", error);
        showPoster("shader không biên dịch được");
        return;
      }

      const buffer = gl.createBuffer();
      if (!buffer) {
        gl.deleteProgram(program);
        showPoster("không tạo được vertex buffer");
        return;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
        gl.STATIC_DRAW,
      );

      const positionLocation = gl.getAttribLocation(program, "a_position");
      const timeLocation = gl.getUniformLocation(program, "u_time");
      const mouseLocation = gl.getUniformLocation(program, "u_mouse");
      const resolutionLocation = gl.getUniformLocation(program, "u_resolution");
      const dprLocation = gl.getUniformLocation(program, "u_dpr");

      gl.useProgram(program);
      gl.enableVertexAttribArray(positionLocation);
      gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0);

      const maxDpr = Math.min(window.devicePixelRatio || 1, 1.75);
      let scale = maxDpr * 0.7;
      let startedAt = performance.now();
      let lastFrame = startedAt;
      let measuring = true;
      let samples = 0;
      let totalFrameTime = 0;
      let reduced = false;

      const applySize = (): void => {
        const rect = host.getBoundingClientRect();
        const width = Math.max(1, Math.round(rect.width * scale));
        const height = Math.max(1, Math.round(rect.height * scale));
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
        }
        gl.viewport(0, 0, width, height);
      };
      applySize();

      resizeObserver = new ResizeObserver(() => applySize());
      resizeObserver.observe(host);

      let targetX = 0.5;
      let targetY = 0.5;
      let mouseX = 0.5;
      let mouseY = 0.5;

      const onPointerMove = (event: PointerEvent): void => {
        const rect = host.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return;
        targetX = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
        targetY = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
      };

      const render = (now: number): void => {
        if (!running) return;
        const delta = now - lastFrame;
        lastFrame = now;

        if (measuring && now - startedAt > 350 && delta > 0 && delta < 120) {
          samples += 1;
          totalFrameTime += delta;
          if (samples >= 100) {
            const average = totalFrameTime / samples;
            samples = 0;
            totalFrameTime = 0;
            if (average > 22 && !reduced) {
              reduced = true;
              scale = Math.min(window.devicePixelRatio || 1, 1.75) * 0.5;
              applySize();
            } else if (average > 26 && reduced) {
              measuring = false;
              showPoster(`GPU không giữ nổi 60 fps (${average.toFixed(1)} ms/frame)`);
              return;
            } else {
              measuring = false;
            }
          }
        }

        mouseX += (targetX - mouseX) * 0.06;
        mouseY += (targetY - mouseY) * 0.06;

        gl.useProgram(program);
        if (resolutionLocation) gl.uniform2f(resolutionLocation, canvas.width, canvas.height);
        if (timeLocation) gl.uniform1f(timeLocation, (now - startedAt) / 1000);
        if (mouseLocation) gl.uniform2f(mouseLocation, mouseX, mouseY);
        if (dprLocation) gl.uniform1f(dprLocation, window.devicePixelRatio || 1);
        gl.drawArrays(gl.TRIANGLES, 0, 6);

        rafId = window.requestAnimationFrame(render);
      };

      const startLoop = (): void => {
        if (running || signal.disposed) return;
        running = true;
        lastFrame = performance.now();
        rafId = window.requestAnimationFrame(render);
      };
      const stopLoop = (): void => {
        running = false;
        window.cancelAnimationFrame(rafId);
      };

      const sync = (): void => {
        if (inView && !document.hidden) startLoop();
        else stopLoop();
      };

      const onVisibilityChange = (): void => sync();
      document.addEventListener("visibilitychange", onVisibilityChange);
      window.addEventListener("pointermove", onPointerMove, { passive: true });

      intersectionObserver = new IntersectionObserver(
        (entries) => {
          inView = entries[0]?.isIntersecting ?? true;
          sync();
        },
        { threshold: 0 },
      );
      intersectionObserver.observe(host);

      const onContextLost = (event: Event): void => {
        event.preventDefault();
        showPoster("webglcontextlost");
      };
      canvas.addEventListener("webglcontextlost", onContextLost, false);

      detach = () => {
        document.removeEventListener("visibilitychange", onVisibilityChange);
        window.removeEventListener("pointermove", onPointerMove);
        canvas.removeEventListener("webglcontextlost", onContextLost);
        gl.deleteBuffer(buffer);
        gl.deleteProgram(program);
        gl.getExtension("WEBGL_lose_context")?.loseContext();
      };

      sync();
    };

    try {
      boot();
    } catch (error) {
      console.warn("[LoginScene] Khởi tạo WebGL thất bại", error);
      showPoster("lỗi khởi tạo WebGL");
    }

    return () => {
      signal.disposed = true;
      running = false;
      window.cancelAnimationFrame(rafId);
      detach?.();
      posterCleanup?.();
      resizeObserver?.disconnect();
      intersectionObserver?.disconnect();
      host.replaceChildren();
    };
  }, [enabled]);

  return (
    <div
      ref={hostRef}
      aria-hidden="true"
      data-testid="login-scene"
      className={cn("pointer-events-none absolute inset-0 overflow-hidden", className)}
    />
  );
}
