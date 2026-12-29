"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { quickModeMotion, type CapsuleBounds } from "../lib/quick-mode-motion";
import { useLanguage } from "./language-provider";

export function CapsuleSwitch<T extends string>({
  options,
  value,
  disabled = false,
  onChange,
  onClear,
  label,
  className,
  surfaceSelector,
}: {
  options: readonly { value: T; label: string; icon?: ReactNode }[];
  value: T | null;
  disabled?: boolean;
  onChange: (value: T) => void;
  onClear?: () => void;
  label: string;
  className: string;
  surfaceSelector?: string;
}) {
  const { locale } = useLanguage();
  const trackRef = useRef<HTMLDivElement>(null);
  const capsuleRef = useRef<HTMLSpanElement>(null);
  const animationRef = useRef<Animation | null>(null);
  const surfaceAnimationRef = useRef<Animation | null>(null);
  const previousTarget = useRef<(CapsuleBounds & { color: string }) | null>(null);
  const previousValue = useRef(value);

  useLayoutEffect(() => {
    const track = trackRef.current!;
    const capsule = capsuleRef.current!;
    const surface = surfaceSelector ? track.closest<HTMLElement>(surfaceSelector) : null;
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    function position(animate: boolean) {
      const selected = track.querySelector<HTMLElement>(
        '[aria-checked="true"], [aria-pressed="true"]',
      );
      if (!selected) {
        animationRef.current?.cancel();
        animationRef.current = null;
        previousTarget.current = null;
        capsule.style.visibility = "hidden";
        return;
      }
      const origin = track.getBoundingClientRect();
      const target = selected.getBoundingClientRect();
      const current = capsule.getBoundingClientRect();
      const relative = (rect: DOMRect): CapsuleBounds => ({
        left: rect.left - origin.left,
        top: rect.top - origin.top,
        width: rect.width,
        height: rect.height,
      });
      const from = relative(current);
      const to = relative(target);
      const color = getComputedStyle(track).getPropertyValue("--capsule-color").trim();
      const previous = previousTarget.current;
      // ResizeObserver reports once after observation starts. Compare layout measurements,
      // since CSSOM can round fractional inline lengths.
      if (
        !animate &&
        !reducedMotion?.matches &&
        previous?.color === color &&
        Math.abs(previous.left - to.left) < 0.125 &&
        Math.abs(previous.top - to.top) < 0.125 &&
        Math.abs(previous.width - to.width) < 0.125 &&
        Math.abs(previous.height - to.height) < 0.125
      )
        return;
      const fromColor = previous?.color || color;
      const fromCapsuleColor =
        animationRef.current?.playState === "running"
          ? getComputedStyle(capsule).backgroundColor
          : fromColor;
      const fromSurfaceColor =
        surfaceAnimationRef.current?.playState === "running" && surface
          ? getComputedStyle(surface).backgroundColor
          : fromColor;
      animationRef.current?.cancel();
      surfaceAnimationRef.current?.cancel();
      animationRef.current = null;
      surfaceAnimationRef.current = null;
      previousTarget.current = { ...to, color };
      Object.assign(capsule.style, {
        left: `${to.left}px`,
        top: `${to.top}px`,
        width: `${to.width}px`,
        height: `${to.height}px`,
        visibility: "visible",
      });
      if (!animate || reducedMotion?.matches || !capsule.animate || to.width === 0) return;
      // Optional switches grow from the center of the chosen option when no capsule was visible.
      const start =
        previous && from.width > 0
          ? from
          : { ...to, left: to.left + to.width * 0.2, width: to.width * 0.6 };
      const motion = quickModeMotion(start, to);
      if (color) {
        motion.keyframes[0]!.backgroundColor = fromCapsuleColor;
        motion.keyframes[motion.keyframes.length - 1]!.backgroundColor = color;
      }
      animationRef.current = capsule.animate(motion.keyframes, {
        duration: motion.duration,
        easing: "linear",
      });
      if (surface?.animate && color) {
        surfaceAnimationRef.current = surface.animate(
          [{ backgroundColor: fromSurfaceColor }, { backgroundColor: color }],
          { duration: motion.duration, easing: "ease-in-out" },
        );
      }
    }
    position(previousValue.current !== value);
    previousValue.current = value;
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => position(false));
    observer?.observe(track);
    const settle = () => position(false);
    // Translation replaces DOM text after render; keep the capsule aligned if labels grow.
    const labels = new MutationObserver(settle);
    labels.observe(track, { subtree: true, characterData: true, childList: true });
    reducedMotion?.addEventListener("change", settle);
    window.addEventListener("resize", settle);
    return () => {
      observer?.disconnect();
      labels.disconnect();
      reducedMotion?.removeEventListener("change", settle);
      window.removeEventListener("resize", settle);
    };
  }, [value, locale, surfaceSelector]);

  useLayoutEffect(
    () => () => {
      animationRef.current?.cancel();
      surfaceAnimationRef.current?.cancel();
    },
    [],
  );

  const optional = Boolean(onClear);
  return (
    <div
      ref={trackRef}
      className={`capsule-switch ${className}`}
      data-value={value ?? undefined}
      role={optional ? "group" : "radiogroup"}
      aria-label={label}
    >
      <span ref={capsuleRef} className="capsule-switch__indicator" aria-hidden="true" />
      {options.map((option, index) => {
        const selected = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            className="capsule-switch__option"
            data-value={option.value}
            role={optional ? undefined : "radio"}
            aria-pressed={optional ? selected : undefined}
            aria-checked={optional ? undefined : selected}
            tabIndex={optional || selected ? 0 : -1}
            disabled={disabled}
            onClick={() => {
              if (selected && onClear) onClear();
              else onChange(option.value);
            }}
            onKeyDown={(event) => {
              if (disabled) return;
              const next =
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? options.length - 1
                    : event.key === "ArrowRight" || event.key === "ArrowDown"
                      ? (index + 1) % options.length
                      : event.key === "ArrowLeft" || event.key === "ArrowUp"
                        ? (index + options.length - 1) % options.length
                        : null;
              if (next === null) return;
              event.preventDefault();
              onChange(options[next]!.value);
              trackRef.current?.querySelectorAll<HTMLButtonElement>("button")[next]?.focus();
            }}
          >
            {option.icon != null && <span aria-hidden="true">{option.icon}</span>}
            <span className="capsule-switch__label">{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}
