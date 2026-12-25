"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowUp, ChevronDown, ChevronUp, Repeat } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import {
  isCoachable,
  quickTipFromAttempt,
  TIMING_OFFSET_MS,
  type Attempt,
  type CoachAction,
  type QuickTip,
} from "@/features/player/data/playAlong/coach";
import { midiName } from "@/features/player/data/playAlong/describe";
import { findPatterns } from "@/features/player/data/playAlong/patterns";
import type { Summary, TimingWindow } from "@/features/player/data/playAlong/playAlongSession";
import type { PlayerProfile } from "@/features/player/data/playAlong/playAlongSettings";
import {
  buildAttemptReport,
  type RecentAttempt,
  type ReportContext,
} from "@/features/player/data/playAlong/report";
import type { ScoredNote, StopInfo, TrackInfo } from "@/features/player/data/playAlong/usePlayAlong";
import { recentBefore, useQuickTip, type TipSource } from "@/features/player/data/playAlong/useQuickTip";
import { CHAT_LIMITS, type ChatMessage } from "@/features/player/data/playAlong/chat";
import { useCoachChat } from "@/features/player/data/playAlong/useCoachChat";
import type { SoundTip } from "@/features/player/data/playAlong/soundTip";
import type { TakeAnalysis } from "@/features/player/data/playAlong/takeAnalysis";
import { usePracticeSessions } from "@/features/progress/data/practiceSessions";
import type { Level } from "@/features/versions/data/bars";

/** What the coach tells Claude about the song and setup, beyond the attempt. */
export interface CoachContext {
  songId: string;
  song: { title: string; artist: string };
  /** The version of the tab on screen, or null for the tab itself. */
  version: Level | null;
  track: TrackInfo | null;
  sync: ReportContext["sync"];
  timingWindow: TimingWindow;
  latencyCalibrated: boolean;
  profile: PlayerProfile;
}

interface StopActions {
  retrySlower: (i: StopInfo) => void;
  loopWeakest: (i: StopInfo) => void;
  keepGoing: () => void;
  takeBreak: () => void;
  adjustTiming: (i: StopInfo) => void;
}

/**
 * Results, stop messages and quick tips in one card that floats over the score
 * without blocking it: playback and keyboard shortcuts keep working, and it
 * never takes focus. Replaces the old results and stop dialogs.
 */
export function CoachCard({
  attempt,
  stop,
  stopActions,
  notes,
  tuning,
  checkNotes,
  quickTips,
  countInEnabled,
  diagOpen,
  hidden,
  coach,
  onOpenSetup,
  onAction,
  sound = null,
  soundPending = false,
}: {
  attempt: Attempt | null;
  stop: StopInfo | null;
  stopActions: StopActions;
  notes: readonly ScoredNote[];
  tuning?: readonly number[];
  checkNotes: boolean;
  quickTips: boolean;
  countInEnabled: boolean;
  /** The sync diagnostics panel is open on the right: keep clear of it. */
  diagOpen: boolean;
  /** Out of the way while notes on the score are being tapped; the chat is kept. */
  hidden: boolean;
  coach: CoachContext;
  onOpenSetup: () => void;
  onAction: (a: CoachAction) => void;
  /** How this attempt's take sounded, once measured. */
  sound?: { analysis: TakeAnalysis; tip: SoundTip } | null;
  /** This attempt's take is still being measured. */
  soundPending?: boolean;
}) {
  // Earlier days on this song, for the coach to compare with. Sessions from
  // this visit are already in the report's recent attempts.
  const [visitStart] = useState(() => Date.now());
  const saved = usePracticeSessions({ songId: coach.songId });
  const history = useMemo(
    () =>
      saved.sessions.filter(
        (x) => x.createdAt < visitStart && (x.scores.version ?? null) === coach.version,
      ),
    [saved.sessions, visitStart, coach.version],
  );
  const patterns = useMemo(
    () =>
      attempt && quickTips && isCoachable(attempt)
        ? findPatterns(notes, attempt.results, {
            rate: attempt.playbackSpeedPercent / 100,
            tuning,
          })
        : null,
    [attempt, quickTips, notes, tuning],
  );
  const localTip = useMemo<QuickTip | null>(
    () =>
      attempt && patterns
        ? quickTipFromAttempt({ attempt, patterns, checkNotes, countInEnabled, sound: sound?.tip ?? null })
        : null,
    [attempt, patterns, checkNotes, countInEnabled, sound],
  );
  const buildReport = useCallback(
    (a: Attempt, recent: readonly RecentAttempt[]) =>
      coach.track && patterns
        ? buildAttemptReport(a, {
            song: coach.song,
            track: { ...coach.track, tuning: tuning ?? [] },
            notes,
            patterns,
            profile: coach.profile,
            sync: coach.sync,
            checkNotes,
            timingWindow: coach.timingWindow,
            latencyCalibrated: coach.latencyCalibrated,
            countInEnabled,
            recent,
            sound,
            history,
          })
        : null,
    [coach, patterns, tuning, notes, checkNotes, countInEnabled, sound, history],
  );
  const { tip, source, pending } = useQuickTip({
    songId: coach.songId,
    attempt,
    local: localTip,
    enabled: quickTips,
    buildReport,
    soundPending,
  });

  const coachChat = useCoachChat();
  /** A chat with messages stays on screen as new runs come in. */
  const pinned = coachChat.chat !== null && coachChat.chat.messages.length > 0 ? coachChat.chat : null;
  const askAbout = () => {
    if (!attempt || !tip) return null;
    const report = buildReport(attempt, recentBefore(coach.songId, attempt.id));
    return report ? { attemptId: attempt.id, tip, report } : null;
  };
  const canAsk = pinned !== null || (tip !== null && coach.track !== null);

  // Keep the newest chat text in view while it streams.
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastText = pinned?.messages[pinned.messages.length - 1]?.text;
  useEffect(() => {
    const el = scrollRef.current;
    if (el && pinned) el.scrollTop = el.scrollHeight;
  }, [pinned, lastText]);

  // Open on desktop; on a phone it starts as a pill so the score stays visible.
  const [collapsed, setCollapsed] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches,
  );
  const [unseen, setUnseen] = useState(false);

  // Song ends and stops open the card; loop passes update it quietly.
  const lastAttemptId = useRef<number | null>(null);
  useEffect(() => {
    if (!attempt || attempt.id === lastAttemptId.current) return;
    lastAttemptId.current = attempt.id;
    if (attempt.context === "loop_pass") {
      if (collapsed) setUnseen(true);
    } else {
      setCollapsed(false);
      setUnseen(false);
    }
  }, [attempt, collapsed]);
  useEffect(() => {
    if (stop) {
      setCollapsed(false);
      setUnseen(false);
    }
  }, [stop]);

  const view: "stop" | "song_end" | "loop_pass" | "chat" | null = stop
    ? "stop"
    : attempt?.context === "song_end"
      ? "song_end"
      : pinned
        ? "chat"
        : attempt?.context === "loop_pass" && tip
          ? "loop_pass"
          : null;
  if (!view) return null;

  const title =
    view === "stop"
      ? "Stopped"
      : view === "song_end"
        ? "Results"
        : view === "chat"
          ? "Coach"
          : "Last loop";
  /** A newer tip arrived while a chat is pinned. */
  const newerTip = pinned !== null && tip !== null && attempt !== null && attempt.id !== pinned.attemptId;
  const expand = () => {
    setCollapsed(false);
    setUnseen(false);
  };

  return (
    <div
      className={cn(
        hidden && "invisible",
        "pointer-events-none absolute inset-x-2 bottom-[calc(max(0.5rem,env(safe-area-inset-bottom))+124px)] z-30 flex justify-end",
        "md:inset-x-auto md:bottom-[104px] md:right-5 md:w-[380px]",
        diagOpen && "md:right-[340px]",
      )}
    >
      {collapsed ? (
        <button
          type="button"
          onClick={expand}
          tabIndex={-1}
          onMouseDown={(e) => e.preventDefault()}
          className="glass press pointer-events-auto flex h-11 items-center gap-2 rounded-full px-4 text-sm font-semibold text-ink"
          aria-label={`Show ${title.toLowerCase()}`}
        >
          {unseen && <span aria-hidden className="h-2 w-2 rounded-full bg-accent" />}
          {title}
          <ChevronUp className="h-4 w-4" strokeWidth={2} />
        </button>
      ) : (
        <section
          aria-label={title}
          onKeyDown={(e) => e.key === "Escape" && setCollapsed(true)}
          // Clicking the card must not move focus off the player.
          onMouseDown={(e) => {
            if ((e.target as HTMLElement).closest("button")) e.preventDefault();
          }}
          className="glass pointer-events-auto flex max-h-[55vh] w-full flex-col overflow-hidden rounded-2xl"
        >
          <header className="flex items-center justify-between gap-2 px-4 pt-3">
            <span className="text-[13px] font-semibold uppercase tracking-[0.04em] text-ink-muted">
              {title}
            </span>
            <button
              type="button"
              tabIndex={-1}
              onClick={() => setCollapsed(true)}
              className="press -mr-1 flex h-8 w-8 items-center justify-center rounded-full text-ink-muted hover:bg-ink/[0.06]"
              aria-label="Collapse"
            >
              <ChevronDown className="h-4 w-4" strokeWidth={2} />
            </button>
          </header>
          <div ref={scrollRef} className="flex flex-col gap-4 overflow-y-auto px-4 pb-4 pt-2">
            <div className="flex flex-col gap-4" aria-live="polite">
              {view === "stop" && stop && (
                <StopView info={stop} actions={stopActions} onOpenSetup={onOpenSetup} />
              )}
              {view === "song_end" && attempt && (
                <ResultsView
                  summary={attempt.summary}
                  showLegacyAdvice={!tip}
                  onAction={onAction}
                />
              )}
              {newerTip && (
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={coachChat.reset}
                  className="press flex items-center justify-between gap-2 self-stretch rounded-xl bg-accent/[0.1] px-3 py-2 text-left text-[14px] font-semibold text-accent"
                >
                  New tip for your latest run
                  <span className="text-[13px] font-medium">End chat and show it</span>
                </button>
              )}
              {pinned ? (
                <TipView tip={pinned.tip} source="rules" pending={false} onAction={onAction} compact />
              ) : (
                tip && (
                  <TipView
                    tip={tip}
                    source={source}
                    pending={pending}
                    onAction={onAction}
                    compact={view === "loop_pass"}
                  />
                )
              )}
            </div>
            {pinned && (
              <ChatLog
                messages={pinned.messages}
                streaming={coachChat.streaming}
                onEnd={coachChat.reset}
              />
            )}
            {coachChat.error && (
              <p role="status" className="text-[13px] leading-[18px] text-mark-pink">
                {coachChat.error}
              </p>
            )}
          </div>
          {canAsk && (
            <ChatInput
              disabled={coachChat.streaming}
              full={coachChat.full}
              first={!pinned}
              onSend={(text) => {
                const about = pinned
                  ? { attemptId: pinned.attemptId, tip: pinned.tip, report: pinned.report }
                  : askAbout();
                return about ? coachChat.send(text, about) : Promise.resolve("failed" as const);
              }}
            />
          )}
        </section>
      )}
    </div>
  );
}

// --- views ---------------------------------------------------------------------

function Stat({ n, label, tone }: { n: number; label: string; tone: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <span aria-hidden className={cn("h-2 w-2 rounded-full", tone)} />
      <span className="font-semibold text-ink">{n}</span>
      <span>{label}</span>
    </div>
  );
}

function ResultsView({
  summary: s,
  showLegacyAdvice,
  onAction,
}: {
  summary: Summary;
  /** With quick tips off, keep the old results advice and buttons. */
  showLegacyAdvice: boolean;
  onAction: (a: CoachAction) => void;
}) {
  const range = s.weakRange;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-baseline gap-1">
        <span className="text-[44px] font-bold leading-[44px] tracking-[-0.05em]">
          {Math.round(s.accuracy * 100)}
        </span>
        <span className="text-[22px] font-semibold text-ink-muted">%</span>
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[13px] text-ink-muted">
        <Stat n={s.perfect} label="on time" tone="bg-mark-mint" />
        <Stat n={s.good} label="close" tone="bg-mark-mint/50" />
        <Stat n={s.early + s.late} label="early/late" tone="bg-mark-yellow" />
        <Stat n={s.wrong} label="wrong" tone="bg-mark-pink" />
        <Stat n={s.miss} label="missed" tone="bg-ink-muted/60" />
      </div>
      {s.hits > 0 && (
        <p className="text-[13px] leading-[18px] text-ink-muted">
          {Math.abs(s.meanOffsetMs) < TIMING_OFFSET_MS
            ? "Right on the beat overall."
            : `A little ${s.meanOffsetMs > 0 ? "late" : "early"} overall.`}{" "}
          Best streak: {s.bestStreak} {s.bestStreak === 1 ? "note" : "notes"}.
        </p>
      )}
      {showLegacyAdvice && (
        <>
          <p className="text-[15px] leading-[21px] text-ink">
            {range
              ? `${range.from === range.to ? `Bar ${range.from} is` : `Bars ${range.from}–${range.to} are`} the one${range.from === range.to ? "" : "s"} to loop next.${
                  s.topMistake
                    ? ` Your ${midiName(s.topMistake.wantedMidi)} came out as ${midiName(s.topMistake.playedMidi)} ${s.topMistake.count} time${s.topMistake.count === 1 ? "" : "s"}.`
                    : ""
                }`
              : "Every bar held up. Nice run."}
          </p>
          <div className="flex flex-wrap gap-2">
            {range && (
              <Button
                size="sm"
                tabIndex={-1}
                onClick={() =>
                  onAction({
                    type: "loop_bars",
                    fromBar: range.from,
                    toBar: range.to,
                    label: "",
                  })
                }
              >
                <Repeat className="h-4 w-4" strokeWidth={1.75} />
                {range.from === range.to ? `Loop bar ${range.from}` : `Loop bars ${range.from}–${range.to}`}
              </Button>
            )}
            <Button
              size="sm"
              variant={range ? "secondary" : "default"}
              tabIndex={-1}
              onClick={() => onAction({ type: "retry", label: "" })}
            >
              Play again
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

function TipView({
  tip,
  source,
  pending,
  onAction,
  compact = false,
}: {
  tip: QuickTip;
  source: TipSource;
  /** Claude is still reviewing the run; the local tip shows meanwhile. */
  pending: boolean;
  onAction: (a: CoachAction) => void;
  compact?: boolean;
}) {
  /** The tip is two sentences; how to practise it waits until asked for. */
  const [showHow, setShowHow] = useState(false);
  return (
    <div className="flex flex-col gap-3">
      <div>
        {/* One line whatever its state, so the tip below never jumps. */}
        <span className="block text-[12px] font-semibold uppercase tracking-[0.04em] text-accent">
          Quick tip
          <span className="font-medium normal-case tracking-normal text-ink-muted">
            {pending ? " · Reviewing your run…" : source === "local" ? " · offline" : ""}
          </span>
        </span>
        <h3 className="mt-0.5 text-[17px] font-semibold leading-[22px]">{tip.headline}</h3>
        <p className="mt-1 text-[16px] leading-[22px] text-ink">{tip.summary}</p>
      </div>
      {tip.actions.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {tip.actions.map((a, i) => (
            <Button
              key={`${a.type}-${i}`}
              size="sm"
              variant={i === 0 ? "default" : "secondary"}
              tabIndex={-1}
              onClick={() => onAction(a)}
            >
              {a.type === "loop_bars" && <Repeat className="h-4 w-4" strokeWidth={1.75} />}
              {a.label}
            </Button>
          ))}
        </div>
      )}
      {tip.drills.length > 0 && (
        <div className="flex flex-col gap-2">
          <button
            type="button"
            tabIndex={-1}
            onClick={() => setShowHow((v) => !v)}
            aria-expanded={showHow}
            className="press -ml-2 flex h-9 items-center gap-1 self-start rounded-full px-2 text-[14px] font-semibold text-accent hover:bg-accent/[0.07]"
          >
            How do I practise this?
            <ChevronDown
              className={cn("h-4 w-4 shrink-0 transition-transform", showHow && "rotate-180")}
              strokeWidth={2}
            />
          </button>
          {showHow && (
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {tip.drills.map((d, i) => (
                <li key={i} className="rounded-xl bg-ink/[0.04] px-3 py-2.5 text-[14px] leading-[20px]">
                  <span className="block font-semibold">{d.title}</span>
                  <span className="text-ink-muted">{d.steps}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {!compact && <p className="text-[13px] leading-[18px] text-ink-muted">{tip.encouragement}</p>}
    </div>
  );
}

function StopView({
  info,
  actions,
  onOpenSetup,
}: {
  info: StopInfo;
  actions: StopActions;
  onOpenSetup: () => void;
}) {
  const loopLabel = info.weakRange
    ? info.weakRange.from === info.weakRange.to
      ? `Loop bar ${info.weakRange.from}`
      : `Loop bars ${info.weakRange.from}–${info.weakRange.to}`
    : null;
  const btn = (label: string, onClick: () => void, primary = false, icon = false) => (
    <Button size="sm" variant={primary ? "default" : "secondary"} tabIndex={-1} onClick={onClick}>
      {icon && <Repeat className="h-4 w-4" strokeWidth={1.75} />}
      {label}
    </Button>
  );

  let heading: string;
  let body: string;
  let buttons: ReactNode;
  if (info.cause === "silence") {
    heading = "We can’t hear your bass";
    body = "Nothing came through on this input. Check the cable, the level and the channel.";
    buttons = (
      <>
        {btn("Open setup", onOpenSetup, true)}
        {btn("Keep going", actions.keepGoing)}
      </>
    );
  } else if (info.cause === "lag") {
    heading = `Your notes all land a little ${(info.medianOffsetMs ?? 0) > 0 ? "late" : "early"}`;
    body = "It’s the same every time, so it’s your setup, not you. Adjust the timing and carry on.";
    buttons = (
      <>
        {btn("Adjust timing", () => actions.adjustTiming(info), true)}
        {btn("Keep going", actions.keepGoing)}
      </>
    );
  } else if (info.rest) {
    heading = "Good time for a break";
    body = `That is ${info.stops} stops in a row${info.fromBar ? ` around bar ${info.fromBar}` : ""}. Rest your hands for a few minutes. Your place is saved.`;
    buttons = (
      <>
        {btn("Take a break", actions.takeBreak, true)}
        {btn(`Try again at ${info.slowerPercent}%`, () => actions.retrySlower(info))}
        {btn("Keep going", actions.keepGoing)}
      </>
    );
  } else {
    heading = "Let’s slow this down";
    body = `${info.offCount} of your last ${info.ofCount} notes were missed, wrong or off the beat.${
      info.fromBar ? ` It started at bar ${info.fromBar}.` : ""
    }`;
    buttons = (
      <>
        {btn(`Try again at ${info.slowerPercent}%`, () => actions.retrySlower(info), true)}
        {loopLabel && btn(loopLabel, () => actions.loopWeakest(info), false, true)}
        {btn("Keep going", actions.keepGoing)}
      </>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div>
        <h3 className="text-[17px] font-semibold leading-[22px]">{heading}</h3>
        <p className="mt-1 text-[14px] leading-[20px] text-ink-muted">{body}</p>
      </div>
      <div className="flex flex-wrap gap-2">{buttons}</div>
      <p className="text-[12px] leading-[16px] text-ink-muted">Press play to keep going.</p>
    </div>
  );
}

// --- chat ----------------------------------------------------------------------

function ChatLog({
  messages,
  streaming,
  onEnd,
}: {
  messages: ChatMessage[];
  streaming: boolean;
  onEnd: () => void;
}) {
  return (
    <div className="flex flex-col gap-2 border-t border-rule pt-3">
      <div className="flex items-center justify-between">
        <span className="text-[12px] font-semibold uppercase tracking-[0.04em] text-ink-muted">
          Ask the coach
        </span>
        <button
          type="button"
          tabIndex={-1}
          onClick={onEnd}
          className="press rounded-full px-2 py-1 text-[13px] font-medium text-ink-muted hover:bg-ink/[0.06]"
        >
          End chat
        </button>
      </div>
      {/* Read out once a reply is complete, not word by word. */}
      <ol className="m-0 flex list-none flex-col gap-2 p-0" aria-live="polite" aria-busy={streaming}>
        {messages.map((m, i) => (
          <li
            key={i}
            className={cn(
              "whitespace-pre-wrap text-[14px] leading-[20px]",
              m.role === "user"
                ? "max-w-[85%] self-end rounded-2xl bg-ink/[0.07] px-3 py-2 text-ink"
                : "text-ink",
            )}
          >
            {m.role === "assistant" && m.text === "" ? (
              <span className="text-ink-muted">Thinking…</span>
            ) : (
              m.text
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

function ChatInput({
  disabled,
  full,
  first,
  onSend,
}: {
  disabled: boolean;
  full: boolean;
  /** No chat yet: the first question starts one. */
  first: boolean;
  onSend: (text: string) => Promise<"sent" | "failed">;
}) {
  const [text, setText] = useState("");
  if (full) {
    return (
      <p className="border-t border-rule px-4 py-3 text-[13px] leading-[18px] text-ink-muted">
        That&rsquo;s the limit for one chat. End it to ask about your latest run.
      </p>
    );
  }
  const submit = async () => {
    const question = text.trim();
    if (!question || disabled) return;
    setText("");
    if ((await onSend(question)) === "failed") setText((t) => t || question);
  };
  return (
    <form
      className="flex items-center gap-2 border-t border-rule px-3 py-2"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <input
        aria-label="Ask the coach"
        placeholder={first ? "Ask the coach about this run…" : "Ask a follow-up…"}
        value={text}
        maxLength={CHAT_LIMITS.userChars}
        onChange={(e) => setText(e.target.value)}
        // Read-only rather than disabled while a reply streams, so it keeps focus.
        readOnly={disabled}
        aria-disabled={disabled}
        className="h-10 min-w-0 flex-1 rounded-full bg-ink/[0.06] px-4 text-[15px] text-ink placeholder:text-ink-muted focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-accent read-only:opacity-60 dark:bg-ink/10"
      />
      <button
        type="submit"
        disabled={disabled || !text.trim()}
        aria-label="Send"
        className="press flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-ink text-paper disabled:opacity-35"
      >
        <ArrowUp className="h-4 w-4" strokeWidth={2.25} />
      </button>
    </form>
  );
}
