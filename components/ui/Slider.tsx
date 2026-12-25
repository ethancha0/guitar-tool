import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  type CSSProperties,
  type InputHTMLAttributes,
  type PointerEvent,
} from "react";
import { cn } from "@/lib/cn";

interface SliderProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "type"
> {
  min: number;
  max: number;
  value: number;
  /** The playback position: accent coloured, and the bar itself is the handle. */
  scrub?: boolean;
}

/** A finger that moved less than this tapped. */
const TAP_PX = 5;

/** Set the value the way a user would, so React's `onChange` hears it. */
function enter(input: HTMLInputElement, value: number) {
  const before = input.value;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
    input,
    String(value),
  );
  if (input.value !== before) input.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * A native range input with its filled portion painted; see `.slider`.
 *
 * Touch is handled here. iOS moves a range only when the finger lands exactly on
 * its thumb and ignores the rest of the track. With this, a drag from anywhere
 * moves the thumb along with the finger, and a tap jumps to the spot.
 */
export const Slider = forwardRef<HTMLInputElement, SliderProps>(
  (
    {
      className,
      min,
      max,
      value,
      scrub,
      style,
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
      ...props
    },
    ref,
  ) => {
    const inputRef = useRef<HTMLInputElement>(null);
    useImperativeHandle(ref, () => inputRef.current!);
    const touch = useRef<{ id: number; x: number; from: number; moved: boolean } | null>(null);

    // Keeps the browser's own thumb dragging out of it. React's touch listeners
    // are passive, so this can't be a prop.
    useEffect(() => {
      const el = inputRef.current!;
      const own = (e: TouchEvent) => {
        if (e.cancelable) e.preventDefault();
      };
      el.addEventListener("touchstart", own, { passive: false });
      return () => el.removeEventListener("touchstart", own);
    }, []);

    /** Where the thumb's middle can travel. */
    const travel = (el: HTMLInputElement) => {
      const box = el.getBoundingClientRect();
      const thumb = parseFloat(getComputedStyle(el).getPropertyValue("--thumb")) || 0;
      return { left: box.left + thumb / 2, width: Math.max(1, box.width - thumb) };
    };

    const down = (e: PointerEvent<HTMLInputElement>) => {
      if (e.pointerType !== "mouse" && !touch.current && !e.currentTarget.disabled) {
        e.currentTarget.setPointerCapture(e.pointerId);
        touch.current = {
          id: e.pointerId,
          x: e.clientX,
          from: Number(e.currentTarget.value),
          moved: false,
        };
      }
      onPointerDown?.(e);
    };
    const move = (e: PointerEvent<HTMLInputElement>) => {
      const t = touch.current;
      if (t?.id === e.pointerId) {
        const dx = e.clientX - t.x;
        if (Math.abs(dx) > TAP_PX) t.moved = true;
        if (t.moved) {
          enter(e.currentTarget, t.from + (dx / travel(e.currentTarget).width) * (max - min));
        }
      }
      onPointerMove?.(e);
    };
    const up = (e: PointerEvent<HTMLInputElement>) => {
      const t = touch.current;
      if (t?.id === e.pointerId) {
        touch.current = null;
        if (!t.moved && Math.abs(e.clientX - t.x) <= TAP_PX) {
          const { left, width } = travel(e.currentTarget);
          enter(e.currentTarget, min + ((e.clientX - left) / width) * (max - min));
        }
      }
      onPointerUp?.(e);
    };
    const cancel = (e: PointerEvent<HTMLInputElement>) => {
      if (touch.current?.id === e.pointerId) touch.current = null;
      onPointerCancel?.(e);
    };

    const fraction =
      max > min ? Math.min(1, Math.max(0, (value - min) / (max - min))) : 0;
    return (
      <input
        ref={inputRef}
        type="range"
        min={min}
        max={max}
        value={value}
        className={cn(
          "slider w-full min-w-0",
          scrub && "slider-scrub",
          className,
        )}
        style={
          {
            "--fraction": fraction,
            "--slider-color": `var(--${scrub ? "accent" : "ink"})`,
            ...style,
          } as CSSProperties
        }
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={cancel}
        {...props}
      />
    );
  },
);
Slider.displayName = "Slider";
