import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface TiltCardProps {
  children: ReactNode;
  /** Góc nghiêng tối đa (độ). Mặc định 6° — nhiều hơn sẽ gây chóng mặt và khó nhập liệu. */
  maxTilt?: number;
  className?: string;
}

/**
 * Nghiêng 3D bằng CSS transform + rAF (không thư viện).
 * Tắt hoàn toàn với con trỏ thô (touch) và prefers-reduced-motion; chỉ đổi transform,
 * không re-render React, không gây layout.
 */
export function TiltCard({ children, maxTilt = 6, className }: TiltCardProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const frame = frameRef.current;
    const inner = innerRef.current;
    if (!frame || !inner) return;
    if (typeof window.matchMedia !== "function") return;

    const finePointer = window.matchMedia("(pointer: fine)").matches;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!finePointer || reducedMotion) return;

    let rafId = 0;
    let targetX = 0;
    let targetY = 0;
    let currentX = 0;
    let currentY = 0;
    let hovering = false;

    const draw = (): void => {
      currentX += (targetX - currentX) * 0.12;
      currentY += (targetY - currentY) * 0.12;
      inner.style.transform = `rotateX(${currentY.toFixed(3)}deg) rotateY(${currentX.toFixed(3)}deg)`;
      const settled =
        Math.abs(targetX - currentX) < 0.01 && Math.abs(targetY - currentY) < 0.01;
      if (settled && !hovering) {
        rafId = 0;
        return;
      }
      rafId = window.requestAnimationFrame(draw);
    };

    const requestDraw = (): void => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(draw);
    };

    const onPointerMove = (event: PointerEvent): void => {
      const rect = frame.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const px = (event.clientX - rect.left) / rect.width;
      const py = (event.clientY - rect.top) / rect.height;
      targetX = Math.max(-1, Math.min(1, px * 2 - 1)) * maxTilt;
      targetY = Math.max(-1, Math.min(1, py * 2 - 1)) * -maxTilt;
      frame.style.setProperty("--spot-x", `${(px * 100).toFixed(2)}%`);
      frame.style.setProperty("--spot-y", `${(py * 100).toFixed(2)}%`);
      requestDraw();
    };

    const onPointerEnter = (): void => {
      hovering = true;
      requestDraw();
    };

    const onPointerLeave = (): void => {
      hovering = false;
      targetX = 0;
      targetY = 0;
      requestDraw();
    };

    frame.addEventListener("pointermove", onPointerMove);
    frame.addEventListener("pointerenter", onPointerEnter);
    frame.addEventListener("pointerleave", onPointerLeave);

    return () => {
      frame.removeEventListener("pointermove", onPointerMove);
      frame.removeEventListener("pointerenter", onPointerEnter);
      frame.removeEventListener("pointerleave", onPointerLeave);
      window.cancelAnimationFrame(rafId);
      inner.style.transform = "";
    };
  }, [maxTilt]);

  return (
    <div ref={frameRef} className={cn("[perspective:1400px]", className)}>
      <div
        ref={innerRef}
        className="relative transform-gpu will-change-transform [transform-style:preserve-3d]"
      >
        {children}
        <div
          className="pointer-events-none absolute inset-0 rounded-2xl opacity-0 transition-opacity duration-200 [background:radial-gradient(420px_circle_at_var(--spot-x,50%)_var(--spot-y,0%),hsl(var(--primary)/0.16),transparent_62%)]"
          aria-hidden="true"
        />
      </div>
    </div>
  );
}
