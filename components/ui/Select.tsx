"use client";

import { Fragment, useId, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { cn } from "@/lib/cn";

export interface SelectOption<T> {
  value: T;
  label: string;
  /** A heading over the first option that has it. */
  group?: string;
}

interface SelectProps<T> {
  "aria-label": string;
  value: T;
  options: readonly SelectOption<T>[];
  onChange: (value: T) => void;
  /** `plain` for a value at the end of a row, `glass` when floating alone. */
  variant?: "filled" | "plain" | "glass";
  disabled?: boolean;
  className?: string;
}

const ROW_PX = 44;
const HEADING_PX = 32;
const EDGE_PX = 12;

/**
 * Pop-up menu button. The menu is a popover, so it sits in the browser's top
 * layer: never clipped by a scrolling panel, yet still inside the dialog (and
 * theme) it was opened from. The browser handles closing on an outside click.
 */
export function Select<T extends string | number>({
  "aria-label": label,
  value,
  options,
  onChange,
  variant = "filled",
  disabled,
  className,
}: SelectProps<T>) {
  const id = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const typed = useRef({ text: "", at: 0 });

  const selected = options.findIndex((o) => o.value === value);
  const startsGroup = (o: SelectOption<T>, i: number) =>
    o.group !== undefined && o.group !== options[i - 1]?.group;
  const items = () =>
    Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>("[role=option]") ??
        [],
    );

  function place() {
    const menu = menuRef.current;
    const box = buttonRef.current?.getBoundingClientRect();
    if (!menu || !box) return;
    const below = window.innerHeight - box.bottom - EDGE_PX;
    const above = box.top - EDGE_PX;
    const headings = options.filter(startsGroup).length;
    const wanted = Math.min(options.length * ROW_PX + headings * HEADING_PX + 16, 360);
    const up = below < wanted && above > below;
    const alignRight = box.left + box.width / 2 > window.innerWidth / 2;

    Object.assign(menu.style, {
      top: up ? "auto" : `${box.bottom + 6}px`,
      bottom: up ? `${window.innerHeight - box.top + 6}px` : "auto",
      left: alignRight ? "auto" : `${Math.max(EDGE_PX, box.left)}px`,
      right: alignRight
        ? `${Math.max(EDGE_PX, document.documentElement.clientWidth - box.right)}px`
        : "auto",
      minWidth: `${Math.max(180, box.width)}px`,
      maxHeight: `${Math.min(360, (up ? above : below) - 6)}px`,
      transformOrigin: `${up ? "bottom" : "top"} ${alignRight ? "right" : "left"}`,
    });
  }

  function choose(next: T) {
    menuRef.current?.hidePopover();
    if (next !== value) onChange(next);
  }

  function onMenuKeyDown(e: KeyboardEvent) {
    // Nothing behind the menu (player shortcuts, the dialog) should react.
    e.stopPropagation();
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    const focus = (i: number) => {
      e.preventDefault();
      list[Math.min(list.length - 1, Math.max(0, i))]?.focus();
    };
    if (e.key === "ArrowDown") focus(at + 1);
    else if (e.key === "ArrowUp") focus(at - 1);
    else if (e.key === "Home") focus(0);
    else if (e.key === "End") focus(list.length - 1);
    else if (e.key === "Tab") {
      e.preventDefault();
      menuRef.current?.hidePopover();
    } else if (e.key.length === 1 && e.key !== " ") {
      const now = Date.now();
      const fresh = now - typed.current.at > 700;
      typed.current = {
        text: (fresh ? "" : typed.current.text) + e.key.toLowerCase(),
        at: now,
      };
      const match = options.findIndex((o) =>
        o.label.toLowerCase().startsWith(typed.current.text),
      );
      if (match >= 0) focus(match);
    }
  }

  // A dialog closes on Escape from a capturing listener on `document`; get there
  // first so Escape closes only the menu.
  const escape = useRef((e: globalThis.KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.stopImmediatePropagation();
    e.preventDefault();
    menuRef.current?.hidePopover();
  });

  return (
    <span
      className={cn(
        "inline-flex min-w-0",
        variant === "plain" && "-mr-3",
        className,
      )}
    >
      <button
        ref={buttonRef}
        type="button"
        popoverTarget={id}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${label}: ${options[selected]?.label ?? "none"}`}
        disabled={disabled}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            e.stopPropagation();
            menuRef.current?.showPopover();
          }
        }}
        className={cn(
          "press flex h-11 min-w-0 max-w-full items-center gap-2 rounded-full text-[15px] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-40",
          variant === "filled" &&
            "bg-ink/[0.07] pl-4 pr-3 font-medium hover:bg-ink/10 dark:bg-ink/[0.11]",
          variant === "plain" && "px-3 text-ink-muted hover:bg-ink/[0.06]",
          variant === "glass" && "glass pl-4 pr-3 font-semibold",
        )}
      >
        <span className="min-w-0 truncate">
          {options[selected]?.label ?? "–"}
        </span>
        <ChevronsUpDown aria-hidden className="h-4 w-4 shrink-0 opacity-55" />
      </button>

      <div
        ref={menuRef}
        id={id}
        popover="auto"
        role="listbox"
        aria-label={label}
        onBeforeToggle={(e) => {
          if (e.newState === "open") place();
        }}
        onToggle={(e) => {
          const isOpen = e.newState === "open";
          setOpen(isOpen);
          if (isOpen) {
            window.addEventListener("keydown", escape.current, true);
            items()[Math.max(0, selected)]?.focus();
          } else {
            window.removeEventListener("keydown", escape.current, true);
          }
        }}
        onKeyDown={onMenuKeyDown}
        className="menu glass glass-thick max-w-[calc(100vw-24px)] rounded-[26px] p-2 text-ink"
      >
        {options.map((option, i) => (
          <Fragment key={option.value}>
            {startsGroup(option, i) && (
              <div role="presentation" className="flex h-8 items-end px-3 pb-1 text-[13px] font-semibold text-ink-muted">
                {option.group}
              </div>
            )}
            <button
              type="button"
              role="option"
              aria-selected={i === selected}
              tabIndex={-1}
              onClick={() => choose(option.value)}
              className="press press-row flex min-h-11 w-full items-center gap-2.5 rounded-[18px] px-3 text-left text-[15px] outline-none hover:bg-ink/[0.07] focus-visible:bg-ink/[0.07]"
            >
              <Check
                aria-hidden
                strokeWidth={2.25}
                className={cn(
                  "h-[18px] w-[18px] shrink-0",
                  i !== selected && "invisible",
                )}
              />
              <span className="min-w-0 flex-1">{option.label}</span>
            </button>
          </Fragment>
        ))}
      </div>
    </span>
  );
}
