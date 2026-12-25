import { Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/Button";

/** A number with a button each side, and what it does. */
export function Stepper({
  label,
  detail,
  value,
  format,
  step,
  min,
  max,
  onChange,
  disabled,
}: {
  label: string;
  detail?: string;
  value: number;
  format: (value: number) => string;
  step: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
  disabled?: boolean;
}) {
  const go = (by: number) => onChange(Math.max(min, Math.min(max, value + by)));
  return (
    <div role="group" aria-label={label} className="flex min-h-11 items-center justify-between gap-4">
      <div className="min-w-0">
        <p className="text-sm font-medium">{label}</p>
        {detail && <p className="text-[13px] leading-[18px] text-ink-muted">{detail}</p>}
      </div>
      <div className="flex shrink-0 items-center rounded-full bg-ink/[0.07] dark:bg-ink/[0.11]">
        <Button
          variant="ghost"
          size="icon"
          aria-label={`${label}: less`}
          disabled={disabled || value <= min}
          onClick={() => go(-step)}
        >
          <Minus className="h-4 w-4" />
        </Button>
        <span className="min-w-[76px] text-center text-sm font-semibold" aria-live="polite">
          {format(value)}
        </span>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`${label}: more`}
          disabled={disabled || value >= max}
          onClick={() => go(step)}
        >
          <Plus className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}
