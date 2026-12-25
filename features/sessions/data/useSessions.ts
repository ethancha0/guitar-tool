"use client";

import { useEffect, useState } from "react";
import type { Session } from "./session";
import { listSessions, runningSessions, SESSIONS_EVENT } from "./sessionStore";

/** Every session on this device, newest first, and which are being recorded now. */
export function useSessions(): { sessions: Session[]; running: ReadonlySet<string> } {
  const [state, setState] = useState<{ sessions: Session[]; running: ReadonlySet<string> }>({ sessions: [], running: new Set() });
  useEffect(() => {
    let turn = 0;
    const load = () => {
      const mine = ++turn;
      Promise.all([listSessions(), runningSessions()])
        .then(([sessions, running]) => mine === turn && setState({ sessions, running }))
        .catch((err) => console.warn("[session] could not list sessions", err));
    };
    load();
    // Another tab may have finished one.
    window.addEventListener(SESSIONS_EVENT, load);
    window.addEventListener("focus", load);
    return () => {
      turn = -1;
      window.removeEventListener(SESSIONS_EVENT, load);
      window.removeEventListener("focus", load);
    };
  }, []);
  return state;
}
