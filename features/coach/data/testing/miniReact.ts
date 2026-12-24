/** Just enough of React to run one hook without a page: `useCoachSession.test.ts` uses it in React's place. */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Deps = readonly unknown[] | undefined;

let current: Host<unknown> | null = null;

export class Host<T> {
  slots: any[] = [];
  next = 0;
  result!: T;
  effects: Array<() => void> = [];
  private dirty = false;
  private queued = false;

  constructor(private readonly hook: () => T) {
    this.render();
  }

  private render(): void {
    let rounds = 0;
    do {
      this.dirty = false;
      this.next = 0;
      this.effects = [];
      current = this;
      this.result = this.hook();
      current = null;
      this.effects.splice(0).forEach((run) => run());
      if (++rounds > 50) throw new Error("It renders for ever.");
    } while (this.dirty);
  }

  /** Something changed: render again soon, once for everything that changed together. */
  touch(): void {
    this.dirty = true;
    if (this.queued || current) return;
    this.queued = true;
    queueMicrotask(() => {
      this.queued = false;
      if (this.dirty) this.render();
    });
  }
}

const same = (a: Deps, b: Deps) => !!a && !!b && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
function slot<S>(make: () => S): S {
  const h = current!;
  const i = h.next++;
  if (!(i in h.slots)) h.slots[i] = make();
  return h.slots[i];
}

export function useState<S>(first: S | (() => S)): [S, (next: S | ((was: S) => S)) => void] {
  const host = current!;
  const s = slot(() => {
    const o = {
      value: typeof first === "function" ? (first as () => S)() : first,
      set: (next: S | ((was: S) => S)) => {
        const value = typeof next === "function" ? (next as (was: S) => S)(o.value) : next;
        if (Object.is(value, o.value)) return;
        o.value = value;
        host.touch();
      },
    };
    return o;
  });
  return [s.value, s.set];
}
export const useRef = <S>(first: S) => slot(() => ({ current: first }));
export function useMemo<S>(make: () => S, deps?: Deps): S {
  const s = slot<{ value?: S; deps?: Deps }>(() => ({}));
  if (!same(s.deps, deps)) Object.assign(s, { value: make(), deps });
  return s.value as S;
}
export const useCallback = <S>(f: S, deps?: Deps): S => useMemo(() => f, deps);
export function useEffect(run: () => void | (() => void), deps?: Deps): void {
  const host = current!;
  const s = slot<{ off?: void | (() => void); deps?: Deps }>(() => ({}));
  if (same(s.deps, deps)) return;
  s.deps = deps;
  host.effects.push(() => {
    s.off?.();
    s.off = run();
  });
}
export const useSyncExternalStore = <S>(_: unknown, get: () => S): S => get();
export default { useState, useRef, useMemo, useCallback, useEffect, useSyncExternalStore };
