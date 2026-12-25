"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Mic, MicOff, Play, Radio, Square } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { Select } from "@/components/ui/Select";
import { SwitchRow } from "@/components/ui/Switch";
import { CHANNELS, DrillInputCard } from "@/features/drills/components/DrillInputCard";
import { useDrillInput } from "@/features/drills/data/useDrillInput";
import { base64ToBytes } from "@/features/library/data/tabFile";
import { addImportedSong, getPreferredTrackIndex, useAllSongs } from "@/features/library/data/songStore";
import { hydrateSupabaseSong } from "@/features/library/data/supabaseSongStore";
import { useCamera } from "@/features/player/data/playAlong/useCamera";
import { extractTrackTab } from "@/features/player/data/trackSynth";
import { pickBassTrackIndex } from "@/features/practice/data/buildChart";
import { levelOfPart, versionTitle } from "@/features/versions/data/parts";
import { loadVersions } from "@/features/versions/data/versionStore";
import { cn } from "@/lib/cn";
import { expandGhosts, stringName } from "../data/exercise";
import { DEFAULT_SETUP, loadSetup, loadWeakSpots, saveSetup, type CoachSetup } from "../data/coachStore";
import { deafMic, pickVoiceMic, voiceMics } from "../data/liveRules";
import { LEVEL_NAME, LEVELS, PERSONALITIES, PERSONALITY_NAME, type Personality } from "../data/protocol";
import { useCoachSession, type CoachPhase, type Showing } from "../data/useCoachSession";
import { setGoal, setNote, setParts } from "../data/songPlan";
import { todayHere } from "../data/songPlanStore";
import { speechSupported, voiceSupported } from "../data/useVoice";
import { spotsFor } from "../data/weakSpots";
import { HAND_CHECKS } from "../data/posture";
import { CameraView } from "./CameraView";
import { DebugPanel } from "./DebugPanel";
import { InputMonitor } from "./InputMonitor";
import { ringTails } from "../data/analyzeTake";
import { takeResult } from "../data/passing";
import { MiniTab } from "./MiniTab";
import { ReferenceNotes } from "./ReferenceNotes";
import { AfterLesson, SongOverview } from "./SongProgress";
import { GoalForm, PartsEditor } from "./SongSetup";

const PHASE_WORDS: Record<CoachPhase, string> = {
  off: "Not started",
  listening: "Listening",
  countin: "Get ready…",
  playing: "Your turn",
  thinking: "Thinking…",
  speaking: "Coach is talking",
  showing: "Listen",
};

const SHOWING_WORDS: Record<Showing, string> = { example: "Listen first", yours: "This is you", right: "This is how it should sound" };
/** By place as well as by name: a beginner doesn't know the names yet. */
const STRING_PLACE = ["thickest", "second thickest", "second thinnest", "thinnest"];

const sec = (ms: number | null) => (ms === null ? "–" : `${(ms / 1000).toFixed(1)} s`);

export function CoachStage() {
  const d = useDrillInput();
  const [setup, setSetupState] = useState<CoachSetup>(DEFAULT_SETUP);
  useEffect(() => setSetupState(loadSetup()), []);
  const setSetup = useCallback((patch: Partial<CoachSetup>) => {
    setSetupState((prev) => {
      const next = { ...prev, ...patch };
      saveSetup(next);
      return next;
    });
  }, []);
  // The camera opens only when it's used: in setup (fret taps) or during a session.
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [sessionOn, setSessionOn] = useState(false);
  const camera = useCamera(setup.cameraOn && (optionsOpen || sessionOn));
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [calibrating, setCalibrating] = useState(false);

  const coach = useCoachSession({
    input: d.input,
    inputLive: d.status === "live",
    latencySec: d.latencySec,
    setup,
    video: () => videoRef.current,
    cameraLive: camera.status === "live",
  });
  const running = coach.phase !== "off";
  useEffect(() => setSessionOn(running), [running]);

  // Tab mode: any song in the library, ?song=<id> to open one directly.
  // Account songs list without their tab; it is downloaded when picked, the
  // same way the player page does it.
  const songs = useAllSongs();
  const [songId, setSongId] = useState<string>("");
  const [loadingSong, setLoadingSong] = useState(false);
  const [songError, setSongError] = useState<string | null>(null);
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get("song");
    if (asked) {
      setSongId(asked);
      coach.setMode("tab");
    }
    // Once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const song = songs.find((s) => s.id === songId);
  useEffect(() => {
    setSongError(null);
    if (!song || coach.song?.id === song.id) return;
    let cancelled = false;
    setLoadingSong(true);
    (async () => {
      let tabData = song.tabData;
      if (!tabData) {
        const remote = await hydrateSupabaseSong(song.id);
        if (!remote?.tabData) throw new Error("That song was not found in your account.");
        addImportedSong(remote);
        tabData = remote.tabData;
      }
      if (cancelled) return;
      const bytes = base64ToBytes(tabData);
      const part = getPreferredTrackIndex(song.id) ?? (await pickBassTrackIndex(bytes)) ?? 0;
      const versions = levelOfPart(part) ? await loadVersions(song.id) : null;
      const tab = await extractTrackTab({ bytes, versions }, part);
      if (!cancelled) coach.setSong({ id: song.id, title: versionTitle(song.title, tab.version), tab });
    })()
      .catch((err) => {
        console.error("[coach] could not load the tab", err);
        if (!cancelled) setSongError(err instanceof Error ? err.message : "Could not load this song's tab.");
      })
      .finally(() => !cancelled && setLoadingSong(false));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [song?.id]);

  const [typed, setTyped] = useState("");
  // What it already knows about this song, before the lesson too.
  const [remembered, setRemembered] = useState<string[]>([]);
  const openId = coach.mode === "tab" ? (coach.song?.id ?? null) : null;
  useEffect(() => {
    if (!openId || running) return;
    let gone = false;
    void loadWeakSpots().then((all) => !gone && setRemembered(spotsFor(all, openId, 5).map((w) => w.issue)));
    return () => {
      gone = true;
    };
  }, [openId, running]);
  const [editing, setEditing] = useState<"parts" | "goal" | null>(null);
  useEffect(() => setEditing(null), [openId]);

  const ex = coach.exercise;
  // Only over the notes they were measured on, and not once the next take has begun.
  const tails =
    coach.lastTake && coach.lastTake.measurements.exercise === ex && coach.phase !== "countin" && coach.phase !== "playing" ? ringTails(coach.lastTake) : [];
  const ghosts = useMemo(() => expandGhosts(ex), [ex]);
  const live = coach.voiceMode === "live";
  const mics = voiceMics(d.devices, d.settings.deviceId || d.input.deviceId);
  const voiceMic = pickVoiceMic(d.devices, d.settings.deviceId || d.input.deviceId, setup.voiceMicId);
  // Live mode picks its own microphone; the browser's speech recognition can't.
  const deaf = !live && !coach.heardYou && d.status === "live" ? deafMic(d.devices, d.settings.deviceId || d.input.deviceId) : null;
  const deafWarning = deaf && (
    <div role="alert" className="flex flex-col gap-1 rounded-xl border border-accent p-4 text-[15px]">
      <p className="font-semibold">I probably can&apos;t hear you talk.</p>
      <p>
        Your computer&apos;s microphone is set to {deaf}, where your bass is plugged in. In your computer&apos;s sound settings, set the input to its own microphone. Your bass stays on {deaf} here.
      </p>
    </div>
  );
  const usage = coach.usage;
  const overCap = usage?.monthUsd != null && usage.monthUsd >= usage.capUsd;
  // Browser-only checks: read after mount so the server HTML matches.
  const [support, setSupport] = useState({ voice: true, speech: true });
  useEffect(() => setSupport({ voice: voiceSupported(), speech: speechSupported() }), []);

  const first = coach.expected[0];
  // The number to count along with: a click alone doesn't say which beat it is.
  const count = coach.phase === "countin" && coach.beat !== null && ex && coach.beat < 0 ? ((Math.floor(coach.beat) % ex.beatsPerBar) + ex.beatsPerBar) % ex.beatsPerBar + 1 : null;
  const barsLeft = count !== null && ex ? Math.ceil(-coach.beat! / ex.beatsPerBar) : 0;
  const yourStart = coach.onCue && coach.phase === "listening" && ex !== null && !coach.opening;
  // Whose move it is. Without it they start too soon, or sit waiting for a count that isn't coming.
  const turnLine = coach.countInComing
    ? "Wait for the count. I'll count you in."
    : coach.phase === "listening" && ex && !coach.opening && !yourStart
      ? "Your move: play, or say “again” and I'll count you in."
      : null;
  const result = coach.phase !== "countin" && coach.phase !== "playing" && coach.lastTake?.measurements.exercise === ex ? coach.lastTake?.measurements.match?.summary : undefined;

  const cameraView = setup.cameraOn && (
    <CameraView
      stream={camera.stream}
      videoRef={videoRef}
      neck={coach.neck}
      hand={coach.hand}
      guide={coach.guide}
      calibrating={calibrating}
      setCalibrating={setCalibrating}
      onCalibrated={(fret) => setSetup({ fret })}
      bare={running}
    />
  );

  const pickAnother = () => {
    setSongId("");
    coach.setSong(null);
  };

  // --- the lesson: what you'd see on a video call, and the one thing to play -------
  if (running) {
    return (
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
        <div className="flex items-center gap-3">
          {coach.voice.listening || live ? <Mic className="h-4 w-4 text-accent" /> : <MicOff className="h-4 w-4 text-ink-muted" />}
          <p className="mr-auto text-[17px] font-semibold" role="status">
            {coach.showing ? SHOWING_WORDS[coach.showing] : yourStart ? "Start when you're ready" : PHASE_WORDS[coach.phase]}
          </p>
          {coach.phase === "speaking" && !coach.showing && (
            <Button size="sm" variant="secondary" onClick={coach.quiet}>
              Stop talking
            </Button>
          )}
          <Button size="sm" variant="secondary" onClick={() => void coach.end()} disabled={coach.phase === "thinking"}>
            <Square className="h-4 w-4" /> End lesson
          </Button>
        </div>

        {cameraView}
        <div aria-live="polite">
          <p className="min-h-[2.6em] text-balance text-center text-[24px] font-semibold leading-[1.3] tracking-[-0.01em]">
            {count !== null && barsLeft > 2 ? (
              // The song's own bars before theirs: nothing to count yet, just how long there is.
              <>Listen. You come in after {barsLeft} bars.</>
            ) : count !== null ? (
              <span aria-hidden="true" className="text-[56px] leading-none tabular-nums">
                {count}
              </span>
            ) : (
              coach.caption || "…"
            )}
          </p>
          {coach.interim && <p className="text-center text-sm italic text-ink-muted">“{coach.interim}”</p>}
        </div>
        {coach.voice.error && <p className="text-sm text-accent">{coach.voice.error}</p>}
        {coach.handError && <p className="text-sm text-accent">{coach.handError}</p>}
        {coach.liveNote && <p className="text-sm text-ink-muted">{coach.liveNote}</p>}
        {deafWarning}
        {coach.hearsVoice && (
          <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
            <p className="mr-auto">Your bass input is picking up your voice. Choose the input your bass is plugged into.</p>
            <Select
              aria-label="Channel"
              value={d.settings.channel}
              onChange={(c) => {
                d.selectChannel(c);
                coach.clearHearsVoice();
              }}
              options={CHANNELS}
            />
          </div>
        )}

        {coach.opening && (
          <div className="flex flex-col items-center gap-5">
            <div className="flex flex-wrap justify-center gap-2.5">
              <Button onClick={() => coach.answerOpening("focus")}>{coach.opening.focus.name.replace(/^./, (c) => c.toUpperCase())}</Button>
              {coach.opening.spot && (
                <Button variant="secondary" onClick={() => coach.answerOpening("spot")}>
                  {coach.opening.spot.label}
                </Button>
              )}
              {coach.mode === "tab" && (
                <Button variant="secondary" onClick={coach.fromTop}>
                  Play the song from the top
                </Button>
              )}
              <Button variant="secondary" onClick={() => coach.answerOpening("pick")}>
                You pick
              </Button>
            </div>
            <p className="text-center text-[15px] text-ink-muted">Or just say it: “play the song from the top”, “something easier”.</p>
          </div>
        )}

        {ex && first && (
          <div className="flex min-w-0 flex-col gap-3">
            {coach.goal && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <p className="text-[17px] font-semibold">{coach.goal.what}</p>
                <p className="text-[15px] text-ink-muted">{coach.goal.how}</p>
                {coach.goal.dots && (
                  <span role="img" aria-label={`${coach.goal.dots.done} of ${coach.goal.dots.of} clean`} className="flex gap-1.5">
                    {Array.from({ length: coach.goal.dots.of }, (_, i) => (
                      <span key={i} className={cn("h-3 w-3 rounded-full border border-accent", i < coach.goal!.dots!.done && "bg-accent")} />
                    ))}
                  </span>
                )}
                {result && <p className="ml-auto text-[15px] font-semibold">{takeResult({ clean: result.clean, hits: result.hits, expected: result.expected })}</p>}
              </div>
            )}
            <MiniTab notes={coach.expected} marks={coach.live} beat={coach.beat} bpm={ex.bpm} beatsPerBar={ex.beatsPerBar} slips={coach.slips} strays={coach.strays} rings={tails} ghosts={ghosts} />
            <div className="flex flex-wrap items-center gap-3">
              <p className="mr-auto text-[15px] text-ink-muted">
                Start on the {stringName(first.string)} string ({STRING_PLACE[first.string - 1]}), {first.fret ? `fret ${first.fret}` : "open"}. {ex.bpm} bpm.
              </p>
              {coach.phase === "countin" || coach.phase === "playing" || coach.showing ? (
                <Button size="sm" variant="secondary" onClick={coach.stopClick}>
                  Stop
                </Button>
              ) : (
                <>
                  {coach.mode === "tab" && (
                    <Button
                      size="sm"
                      variant="secondary"
                      aria-pressed={coach.music}
                      onClick={() => {
                        coach.setMusic(!coach.music);
                        setSetup({ music: !coach.music });
                      }}
                    >
                      Music {coach.music ? "on" : "off"}
                    </Button>
                  )}
                  {coach.mode === "tab" && (
                    <Button size="sm" variant="secondary" onClick={coach.fromTop}>
                      Song from the top
                    </Button>
                  )}
                  <Button size="sm" variant="secondary" onClick={() => coach.type("show me")}>
                    Show me
                  </Button>
                  <Button size="sm" onClick={coach.again}>
                    Count me in
                  </Button>
                </>
              )}
            </div>
            {turnLine && <p className="text-[15px] font-semibold">{turnLine}</p>}
            {coach.music && coach.musicNote && <p className="text-sm text-accent">{coach.musicNote}</p>}
          </div>
        )}

        <details className="border-t border-rule pt-3">
          <summary className="cursor-pointer text-[15px] font-semibold text-ink-muted">More</summary>
          <div className="mt-4 flex flex-col gap-5">
            <InputMonitor input={d.input} live={d.status === "live"} />
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (typed.trim()) coach.type(typed.trim());
                setTyped("");
              }}
            >
              <input
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                aria-label="Type instead of talking"
                placeholder="Type instead of talking"
                className="h-10 min-w-0 flex-1 rounded-full border border-rule bg-transparent px-4 text-[15px] outline-none focus-visible:border-accent"
              />
              <Button size="sm" variant="secondary" type="submit">
                Ask
              </Button>
            </form>
            <SwitchRow
              label="I start when I'm ready"
              detail="No automatic count-in. Just play, at your own speed, or say “go” to be counted in."
              checked={coach.onCue}
              onChange={() => {
                coach.setOnCue(!coach.onCue);
                setSetup({ onCue: !coach.onCue });
              }}
            />
            <SwitchRow
              label="Just tell me if it's right"
              detail="One word after each take, then straight into the next."
              checked={coach.verdictOnly}
              onChange={() => {
                coach.setVerdictOnly(!coach.verdictOnly);
                setSetup({ verdictOnly: !coach.verdictOnly });
              }}
            />
            {usage?.liveAllowed && (
              <Button
                size="sm"
                variant="secondary"
                className="self-start"
                disabled={coach.voiceMode === "connecting" || (!live && overCap)}
                onClick={live ? coach.goQuiet : coach.goLive}
              >
                {coach.voiceMode === "connecting" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Radio className="h-4 w-4" />}
                {coach.voiceMode === "connecting" ? "Connecting" : live ? "Go quiet" : "Go live"}
              </Button>
            )}
            {coach.guide && (
              <Button size="sm" variant="plain" className="self-start" onClick={coach.clearGuide}>
                Hide the hand guide
              </Button>
            )}
            <div>
              <h2 className="text-[15px] font-semibold">Conversation</h2>
              <ol className="mt-2 flex max-h-72 flex-col gap-1.5 overflow-y-auto text-sm">
                {coach.log.map((l) => (
                  <li key={l.id} className={cn(l.who === "app" && "text-[12px] text-ink-muted")}>
                    <b>{l.who === "you" ? "You" : l.who === "coach" ? "Coach" : "Measured"}:</b> {l.text}
                  </li>
                ))}
              </ol>
            </div>
            <div>
              <h2 className="text-[15px] font-semibold">Last take, measured</h2>
              <p className="mb-3 mt-1 text-[13px] text-ink-muted">
                {coach.lag.turns
                  ? `Your usual wait (${coach.lag.turns} turns): first words ${sec(coach.lag.firstText)}, first sound ${sec(coach.lag.firstSound)}, count-in ${sec(coach.lag.countIn)}. Last turn: first sound ${sec(coach.lag.last?.firstSound ?? null)}.`
                  : "How long the coach takes to answer shows here."}
              </p>
              <DebugPanel take={coach.lastTake} />
            </div>
            {usage && (
              <p className={cn("text-[13px] tabular-nums", overCap ? "text-accent" : "text-ink-muted")}>
                This session ${coach.sessionUsd.toFixed(2)}
                {usage.monthUsd !== null && ` · this month $${usage.monthUsd.toFixed(2)} of $${usage.capUsd.toFixed(0)}`}
                {overCap && " · limit reached, so live mode and the natural voice are off"}
              </p>
            )}
          </div>
        </details>
      </div>
    );
  }

  // --- a song: its parts and goal once, then how far along it is ------------------------
  const h = coach.mode === "tab" ? coach.plan : null;
  const today = todayHere();
  const title = coach.song?.title ?? "";
  const note = (from: number, text: string) => h?.update((p) => setNote(p, from, text));
  if (h && coach.lessonEnd) {
    return (
      <AfterLesson
        end={coach.lessonEnd}
        view={h.view}
        today={today}
        recap={coach.caption}
        onNote={note}
        onDone={coach.closeLessonEnd}
        onAgain={() => void coach.start({ straight: true })}
      />
    );
  }
  if (h && (!h.view.plan.parts || editing === "parts")) {
    const had = h.view.plan.parts;
    return (
      <PartsEditor
        key={openId}
        title={title}
        song={h.song}
        parts={had}
        onSave={(parts) => {
          h.update((p) => setParts(h.song, p, parts));
          setEditing(had ? "goal" : null);
        }}
        onCancel={had ? () => setEditing("goal") : pickAnother}
      />
    );
  }
  if (h && ((!h.view.plan.goal && !h.view.plan.noGoal) || editing === "goal")) {
    const first = !h.view.plan.goal && !h.view.plan.noGoal;
    return (
      <GoalForm
        // A new form when the parts change under it.
        key={`${openId}|${h.view.parts.map((p) => p.from).join()}`}
        title={title}
        view={h.view}
        today={today}
        onSave={(g) => {
          h.update((p) => setGoal(h.song, p, g, today));
          setEditing(null);
        }}
        onSkip={() => {
          h.update((p) => ({ ...p, goal: null, noGoal: true }));
          setEditing(null);
        }}
        onParts={() => setEditing("parts")}
        onCancel={first ? undefined : () => setEditing(null)}
      />
    );
  }

  const levelChoice = (
    <section className="flex flex-col gap-3">
      <h2 className="text-[17px] font-semibold">Have you played bass before?</h2>
      <Choice options={LEVELS.map((l) => ({ value: l, label: LEVEL_NAME[l] }))} value={setup.level} onChange={(level) => setSetup({ level })} label="How much you have played" />
    </section>
  );
  const bassInput = <DrillInputCard d={d} disabled={false} />;
  const cameraSwitch = (
    <SwitchRow
      label="Let the coach see me"
      detail="Point the camera at both hands. The video stays on this Mac; only a few still pictures are sent when the coach looks."
      checked={setup.cameraOn}
      onChange={() => setSetup({ cameraOn: !setup.cameraOn })}
    />
  );
  // With a song open, what's already set up moves into Options.
  const bassReady = d.status === "live";
  const noSong = coach.mode === "tab" && !h;
  const startRow = (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        disabled={!bassReady || noSong}
        onClick={() => {
          setSetup({ done: true });
          void coach.start();
        }}
      >
        <Play className="h-4 w-4" /> Start lesson
      </Button>
      {(!bassReady || noSong) && <p className="text-sm text-ink-muted">{!bassReady ? "Connect your bass above first." : "Pick a song first."}</p>}
    </div>
  );

  // --- before the lesson: only what's needed to start ----------------------------------
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-7">
      {h ? (
        <SongOverview title={title} view={h.view} today={today} weakSpots={remembered} onChange={() => setEditing("goal")} onNote={note} onBack={pickAnother}>
          {!setup.level && levelChoice}
          {!bassReady && bassInput}
          {startRow}
        </SongOverview>
      ) : (
        <>
          <PageHeader title="Coach" subtitle="Hold your bass and talk. It shows you, listens, and tells you the one thing to fix." />

          {levelChoice}

          <section className="flex flex-col gap-3">
            <h2 className="text-[17px] font-semibold">What do you want to work on?</h2>
            <Choice
              options={[
                { value: "coach", label: "Let the coach pick" },
                { value: "tab", label: "A song" },
              ]}
              value={coach.mode}
              onChange={coach.setMode}
              label="What to work on"
            />
            {coach.mode === "tab" && (
              <div className="flex items-center gap-3">
                <Select<string>
                  aria-label="Song"
                  value={songId}
                  onChange={setSongId}
                  options={[{ value: "", label: songs.length ? "Pick a song" : "No songs yet" }, ...songs.map((s) => ({ value: s.id, label: s.title }))]}
                />
                {(loadingSong || (coach.song && !coach.plan)) && <Loader2 className="h-4 w-4 animate-spin" aria-label="Loading the tab" />}
              </div>
            )}
            {songError && <p className="text-sm text-accent">{songError}</p>}
          </section>

          {bassInput}
          {cameraSwitch}
        </>
      )}
      {deafWarning}
      {camera.error && <p className="text-sm text-accent">{camera.error.replace("Record video", "Let the coach see me")}</p>}

      {!h && startRow}
      {!h && coach.caption && <p className="text-[17px]">{coach.caption}</p>}
      {!support.voice && <p className="text-sm text-accent">This browser has no speech recognition. Use Chrome to talk to the coach; you can still type.</p>}
      {!support.speech && <p className="text-sm text-accent">This browser can't speak replies; they'll show as text.</p>}

      {!h && coach.weakSpots.length > 0 && (
        <section>
          <h2 className="text-[17px] font-semibold">What the coach remembers</h2>
          <ul className="mt-1 list-disc pl-5 text-sm text-ink-muted">
            {coach.weakSpots.map((w, i) => (
              <li key={i}>{w.issue}</li>
            ))}
          </ul>
        </section>
      )}

      <details open={optionsOpen} onToggle={(e) => setOptionsOpen((e.target as HTMLDetailsElement).open)} className="border-t border-rule pt-4">
        <summary className="cursor-pointer text-[15px] font-semibold text-ink-muted">Options</summary>
        <div className="mt-4 flex flex-col gap-6">
          {h && bassReady && bassInput}
          {h && cameraSwitch}
          {h && setup.level && levelChoice}
          <div className="flex flex-wrap items-center gap-3">
            <span className="mr-auto text-sm">The coach's manner</span>
            <Select<Personality>
              aria-label="Personality"
              value={setup.personality}
              onChange={(p) => setSetup({ personality: p })}
              options={PERSONALITIES.map((p) => ({ value: p, label: PERSONALITY_NAME[p] }))}
            />
          </div>
          <SwitchRow
            label="I'm on headphones"
            detail="Anything you say over the coach counts. Without this, short requests like “slower” or “which fret” still do, but it's careful not to mistake its own voice for yours."
            checked={setup.headphones}
            onChange={() => setSetup({ headphones: !setup.headphones })}
          />
          <SwitchRow
            label="Thud on a wrong note"
            detail="A soft low sound the moment a note is wrong or missed. The tab flashes either way."
            checked={setup.slipSound}
            onChange={() => setSetup({ slipSound: !setup.slipSound })}
          />
          {usage?.liveAllowed && (
            <div className="flex flex-wrap items-center gap-3">
              <span className="mr-auto text-sm">Microphone for live mode</span>
              {voiceMic ? (
                <Select<string>
                  aria-label="Microphone for live mode"
                  value={voiceMic.deviceId}
                  onChange={(voiceMicId) => setSetup({ voiceMicId })}
                  options={mics.map((m) => ({ value: m.deviceId, label: m.label }))}
                />
              ) : (
                <span className="text-sm text-accent">Only the bass input was found.</span>
              )}
            </div>
          )}
          <section className="flex flex-col gap-3">
            <h2 className="text-[15px] font-semibold">Your clean notes (helps it hear buzz)</h2>
            <ReferenceNotes input={d.input} live={d.status === "live"} reference={setup.reference} onDone={(reference) => setSetup({ reference })} />
          </section>
          {setup.cameraOn && (
            <section className="flex flex-col gap-3">
              <h2 className="text-[15px] font-semibold">{HAND_CHECKS ? "Mark your frets (helps it check fingers)" : "Your camera"}</h2>
              {cameraView}
            </section>
          )}
        </div>
      </details>
    </div>
  );
}

/** A few choices side by side, one picked. */
function Choice<T extends string>({ options, value, onChange, label }: { options: Array<{ value: T; label: string }>; value: T | null; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn("press h-11 rounded-full px-5 text-[15px] font-semibold", value === o.value ? "bg-ink text-paper" : "bg-ink/[0.07] text-ink")}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
