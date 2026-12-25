"use client";

/** Beside the timeline: the parts, how they sound and look, and saving them. */

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check, Plus, Trash2, Volume2, VolumeX } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Slider } from "@/components/ui/Slider";
import { SwitchRow } from "@/components/ui/Switch";
import { MAX_NAME_LENGTH } from "@/features/player/data/playAlong/recordings";
import { Segments } from "@/features/progress/components/TakeViewer";
import { cn } from "@/lib/cn";
import {
  activeCuts,
  DB_RANGE,
  MAX_FADE,
  MAX_NUDGE_MS,
  partLength,
  partName,
  removeCut,
  removePart,
  withPart,
  type Edit,
  type EditPart,
} from "../data/edit";
import type { Guide } from "../data/guide";
import { lineUp, pluckTimes } from "../data/lineUp";
import { CEILING_DB, loudestDb } from "../data/mix";
import { framing, type SaveAs } from "../data/save";
import { lanesOf, type Source } from "../data/source";
import type { Saving } from "../data/useSaving";
import { clock } from "./time";

export type PanelTab = "parts" | "sound" | "picture" | "save";

interface PanelProps {
  source: Source;
  edit: Edit;
  part: EditPart;
  guide: Guide | null;
  tab: PanelTab;
  onTab: (t: PanelTab) => void;
  onPart: (id: number) => void;
  onNewPart: () => void;
  onChange: (next: (e: Edit) => Edit, tag?: string | null) => void;
  onSettle: () => void;
  /** Where files go, or null for a download. */
  place: string | null;
  songId: string;
  saving: Saving;
  onSave: (parts: readonly EditPart[], as: SaveAs) => void;
  onCancelSave: () => void;
}

export function EditorPanel(p: PanelProps) {
  const tabs: Array<{ value: PanelTab; label: string }> = [
    { value: "parts", label: "Parts" },
    { value: "sound", label: "Sound" },
    ...(p.source.picture ? [{ value: "picture" as const, label: "Picture" }] : []),
    { value: "save", label: "Save" },
  ];
  return (
    <aside
      aria-label="Edit"
      className="flex flex-col rounded-lg bg-paper p-3.5 md:min-h-0 md:w-[360px] md:shrink-0 md:overflow-y-auto lg:w-[380px] [&_[role=group]>button]:px-2"
    >
      <Segments label="Panel" value={p.tab} options={tabs} onChange={p.onTab} />
      <div className="flex flex-1 flex-col px-1 pt-4">
        {p.tab === "parts" && <Parts {...p} />}
        {p.tab === "sound" && <Sound {...p} />}
        {p.tab === "picture" && <PictureTab {...p} />}
        {p.tab === "save" && <Save {...p} />}
      </div>
    </aside>
  );
}

const Heading = ({ children }: { children: React.ReactNode }) => <h2 className="text-[17px] font-semibold leading-6">{children}</h2>;
const Note = ({ children }: { children: React.ReactNode }) => <p className="mt-0.5 text-sm leading-5 text-ink-muted">{children}</p>;

function Parts({ source, edit, part, onPart, onNewPart, onChange, onSettle }: PanelProps) {
  const many = edit.parts.length > 1;
  const cuts = activeCuts(part);
  return (
    <>
      <Heading>Parts to keep</Heading>
      <Note>Each one is saved as its own file.</Note>
      <ul className="mt-3 flex flex-col gap-2">
        {edit.parts.map((x, i) => {
          const on = x.id === part.id;
          return (
            <li key={x.id} className={cn("rounded-md bg-ink/[0.05] p-2 dark:bg-ink/[0.08]", on && many && "ring-2 ring-ink")} onFocusCapture={() => !on && onPart(x.id)}>
              <div className="flex items-center gap-2">
                <Input
                  value={x.name}
                  maxLength={MAX_NAME_LENGTH}
                  placeholder={many ? `Part ${i + 1}` : "Name (optional)"}
                  aria-label={`Name of part ${i + 1}`}
                  onChange={(e) => {
                    const name = e.target.value;
                    onChange((ed) => withPart(ed, x.id, (y) => ({ ...y, name })), `name${x.id}`);
                  }}
                  onBlur={onSettle}
                  className="h-10 min-w-0 flex-1 bg-paper dark:bg-paper"
                />
                {many && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${partName(edit, x)}`}
                    onClick={() => onChange((ed) => removePart(ed, x.id, source.range))}
                  >
                    <Trash2 className="h-[18px] w-[18px]" strokeWidth={1.75} />
                  </Button>
                )}
              </div>
              <button
                type="button"
                onClick={() => onPart(x.id)}
                className="mt-1 flex min-h-8 w-full items-center justify-between rounded-sm px-2 text-sm focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-accent"
              >
                <span>
                  {clock(x.from)} to {clock(x.to)}
                </span>
                <span className="text-ink-muted">{clock(partLength(x))} long</span>
              </button>
            </li>
          );
        })}
      </ul>
      <Button variant="secondary" onClick={onNewPart} className="mt-3 w-full">
        <Plus className="h-4 w-4" strokeWidth={2.25} />
        New part from the playhead
      </Button>
      {cuts.length > 0 && (
        <div className="mt-6">
          <Heading>Cut out</Heading>
          <ul className="mt-1">
            {cuts.map((c) => (
              <li key={c.index} className="flex min-h-12 items-center justify-between border-b border-rule text-sm last:border-b-0">
                <span>
                  {clock(c.from)} to {clock(c.to)}
                </span>
                <Button
                  variant="plain"
                  size="sm"
                  aria-label={`Put back ${clock(c.from)} to ${clock(c.to)}`}
                  onClick={() => onChange((ed) => withPart(ed, part.id, (y) => removeCut(y, c.index)))}
                >
                  Put back
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="mt-auto hidden pt-6 text-[13px] leading-[19px] text-ink-muted md:block">
        <p>
          <Key>Space</Key> play, <Key>I</Key> start here, <Key>O</Key> end here, <Key>X</Key> cut out, <Key>N</Key> new part
        </p>
      </div>
    </>
  );
}

const Key = ({ children }: { children: string }) => (
  <kbd className="rounded-[5px] bg-ink/[0.08] px-1.5 py-0.5 font-sans font-semibold text-ink dark:bg-ink/[0.14]">{children}</kbd>
);

const dbText = (db: number) => (db > 0 ? `+${db} dB` : db < 0 ? `−${-db} dB` : "0 dB");

function Volume({
  label,
  db,
  on,
  onDb,
  onOn,
  onSettle,
}: {
  label: string;
  db: number;
  on: boolean;
  onDb: (db: number) => void;
  onOn: () => void;
  onSettle: () => void;
}) {
  return (
    <div className="flex min-h-12 items-center gap-2.5 text-[15px]">
      <Button variant="ghost" size="icon" className="-ml-2.5" aria-label={`${label} on`} aria-pressed={on} onClick={onOn}>
        {on ? <Volume2 className="h-5 w-5" strokeWidth={1.75} /> : <VolumeX className="h-5 w-5 text-ink-muted" strokeWidth={1.75} />}
      </Button>
      <span className="w-12 shrink-0">{label}</span>
      <Slider
        min={DB_RANGE.min}
        max={DB_RANGE.max}
        step={1}
        value={db}
        disabled={!on}
        aria-label={`${label} volume`}
        aria-valuetext={dbText(db)}
        onChange={(e) => onDb(Number(e.target.value))}
        onPointerUp={onSettle}
        onBlur={onSettle}
      />
      <span className="w-14 shrink-0 text-right text-sm text-ink-muted">{on ? dbText(db) : "Off"}</span>
    </div>
  );
}

function Sound({ source, edit, part, guide, onChange, onSettle }: PanelProps) {
  const isTake = source.kind === "take";
  const hasSong = isTake && !!source.song;
  const loudest = useLoudest(source, edit, part);
  const set = (patch: Partial<Edit>, tag: string) => onChange((e) => ({ ...e, ...patch }), tag);
  const [told, setTold] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const nudge = (ms: number) => {
    setTold(null);
    onChange((e) => ({ ...e, nudgeMs: Math.max(-MAX_NUDGE_MS, Math.min(MAX_NUDGE_MS, e.nudgeMs + ms)) }), "nudge");
  };
  const auto = async () => {
    if (!isTake || !guide) return;
    setListening(true);
    // Let the button say so first: listening takes a second or two.
    await new Promise((r) => setTimeout(r, 30));
    const got = lineUp(pluckTimes(source.take.samples, source.sampleRate), guide.notes);
    setListening(false);
    if (!got.ok) {
      setTold(
        got.reason === "few"
          ? "There are too few notes here to line up by. Use Earlier and Later."
          : "Your notes and the written ones don’t match well enough. Use Earlier and Later.",
      );
      return;
    }
    setTold(`Lined up by ${got.notes} notes.`);
    set({ nudgeMs: got.laterMs }, "auto");
    onSettle();
  };

  if (!isTake && !source.hasSound) return <p className="text-[15px] text-ink-muted">This video has no sound.</p>;
  return (
    <>
      <Heading>Volume</Heading>
      <div className="mt-1">
        {hasSong && (
          <Volume
            label="Song"
            db={edit.songDb}
            on={edit.songOn}
            onDb={(songDb) => set({ songDb }, "songDb")}
            onOn={() => set({ songOn: !edit.songOn }, "songOn")}
            onSettle={onSettle}
          />
        )}
        <Volume
          label={isTake ? "Bass" : "Sound"}
          db={edit.bassDb}
          on={edit.bassOn}
          onDb={(bassDb) => set({ bassDb }, "bassDb")}
          onOn={() => set({ bassOn: !edit.bassOn }, "bassOn")}
          onSettle={onSettle}
        />
      </div>
      <p role="status" className="min-h-5 text-[13px] leading-[19px] text-ink-muted">
        {loudest === null || !Number.isFinite(loudest)
          ? ""
          : loudest > CEILING_DB
            ? "Too loud in places. Saved files are held down there, but turning a volume down sounds better."
            : `Loudest moment: ${dbText(Math.round(loudest))}`}
      </p>
      {isTake && !hasSong && <Note>Open the song in the player once to mix it with your bass here.</Note>}

      {isTake && (
        <div className="mt-3 border-t border-rule pt-2">
          <SwitchRow
            label="Clean bass"
            detail={source.clean ? "Evens out loud and soft notes, cuts hum" : "Getting it ready…"}
            checked={edit.clean}
            onChange={() => set({ clean: !edit.clean }, "clean")}
          />
        </div>
      )}

      {hasSong && (
        <div className="mt-4">
          <Heading>Line up with the song</Heading>
          <Note>Moves all of your bass. The timing between your notes stays as you played it.</Note>
          <div className="mt-3 flex items-center justify-between gap-2">
            <Button variant="secondary" onClick={() => nudge(-5)} disabled={edit.nudgeMs <= -MAX_NUDGE_MS}>
              Earlier
            </Button>
            <output className="text-[15px] font-semibold">
              {edit.nudgeMs === 0 ? "As played" : `${Math.abs(edit.nudgeMs)} ms ${edit.nudgeMs > 0 ? "later" : "earlier"}`}
            </output>
            <Button variant="secondary" onClick={() => nudge(5)} disabled={edit.nudgeMs >= MAX_NUDGE_MS}>
              Later
            </Button>
          </div>
          <Button variant="secondary" className="mt-2 w-full" disabled={!guide?.notes.length || listening} onClick={() => void auto()}>
            {listening ? "Listening…" : "Line up for me"}
          </Button>
          <p role="status" className="mt-2 text-[13px] leading-[19px] text-ink-muted">
            {told ?? (guide && !guide.notes.length ? "The song has to be lined up with its tab first." : "")}
          </p>
        </div>
      )}

      <div className="mt-4">
        <Heading>Fades</Heading>
        <Note>{source.picture ? "Sound and picture, at the ends of every part." : "At the ends of every part."}</Note>
        {(
          [
            ["fadeIn", "In"],
            ["fadeOut", "Out"],
          ] as const
        ).map(([k, label]) => (
          <label key={k} className="flex min-h-12 items-center gap-3 text-[15px]">
            <span className="w-8 shrink-0">{label}</span>
            <Slider
              min={0}
              max={MAX_FADE}
              step={0.25}
              value={edit[k]}
              aria-label={`Fade ${label.toLowerCase()}`}
              aria-valuetext={edit[k] ? `${edit[k]} seconds` : "Off"}
              onChange={(e) => set({ [k]: Number(e.target.value) }, k)}
              onPointerUp={onSettle}
              onBlur={onSettle}
            />
            <span className="w-14 shrink-0 text-right text-sm text-ink-muted">{edit[k] ? `${edit[k]} s` : "Off"}</span>
          </label>
        ))}
      </div>
    </>
  );
}

/** How loud the part gets, measured on the real mix. Null while it isn't known. */
function useLoudest(source: Source, edit: Edit, part: EditPart): number | null {
  const [db, setDb] = useState<number | null>(null);
  const { bassDb, songDb, bassOn, songOn, clean, nudgeMs } = edit;
  useEffect(() => {
    // An hour of someone's video isn't worth reading for this.
    if (source.kind !== "take") return setDb(null);
    let gone = false;
    const t = setTimeout(() => {
      loudestDb({ lanes: lanesOf(source, edit, "mix"), part, fades: { fadeIn: 0, fadeOut: 0 }, sampleRate: source.sampleRate, channels: 2 })
        .then((v) => !gone && setDb(v))
        .catch(() => undefined);
    }, 400);
    return () => {
      gone = true;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, part, bassDb, songDb, bassOn, songOn, clean, nudgeMs]);
  return db;
}

function PictureTab({ source, edit, onChange, onSettle }: PanelProps) {
  const picture = source.picture!;
  const canCrop = framing(picture, { tall: true, cropX: 0.5 }).cropped;
  const { outWidth, outHeight, cropped } = framing(picture, edit);
  return (
    <>
      <Heading>Shape</Heading>
      <div className="mt-3">
        <Segments
          label="Shape"
          value={edit.tall ? "tall" : "wide"}
          options={[
            { value: "wide", label: "As filmed" },
            { value: "tall", label: "Tall 9:16" },
          ]}
          onChange={(v) => onChange((e) => ({ ...e, tall: v === "tall" }))}
        />
      </div>
      <p className="mt-2.5 text-sm leading-5 text-ink-muted">
        {edit.tall && !canCrop
          ? "This video is already tall, so nothing is cropped."
          : cropped
            ? `For Reels, TikTok and Shorts. Saves at ${outWidth} × ${outHeight}.`
            : `Saves at ${outWidth} × ${outHeight}.`}
      </p>
      {cropped && (
        <label className="mt-5 block">
          <Heading>What shows</Heading>
          <Note>Drag the picture, or use the slider.</Note>
          <span className="mt-2 flex items-center gap-3 text-sm text-ink-muted">
            Left
            <Slider
              min={0}
              max={1}
              step={0.01}
              value={edit.cropX}
              aria-label="What shows, from left to right"
              aria-valuetext={`${Math.round(edit.cropX * 100)}% from the left`}
              onChange={(e) => {
                const cropX = Number(e.target.value);
                onChange((ed) => ({ ...ed, cropX }), "cropX");
              }}
              onPointerUp={onSettle}
              onBlur={onSettle}
            />
            Right
          </span>
        </label>
      )}
    </>
  );
}

function Save({ source, edit, place, songId, saving, onSave, onCancelSave }: PanelProps) {
  const isTake = source.kind === "take";
  const hasSong = isTake && !!source.song;
  const kinds: Array<{ value: SaveAs; label: string; detail: string }> = [
    ...(source.picture ? [{ value: "video" as const, label: "Video", detail: "MP4 with the finished sound" }] : []),
    ...(hasSong ? [{ value: "mix" as const, label: "Mix", detail: "Song and bass in one 24-bit WAV" }] : []),
    ...(isTake
      ? [{ value: "bass" as const, label: "Bass only", detail: `24-bit WAV${edit.clean ? ", with Clean bass" : ""}` }]
      : source.hasSound
        ? [{ value: "mix" as const, label: "Sound only", detail: "24-bit WAV" }]
        : []),
    ...(hasSong ? [{ value: "tracks" as const, label: "Separate tracks", detail: "Two WAVs that start together, for GarageBand" }] : []),
  ];
  const [wanted, setAs] = useState<SaveAs>(kinds[0]?.value ?? "bass");
  const as = kinds.some((k) => k.value === wanted) ? wanted : (kinds[0]?.value ?? "bass");
  const [left, setLeft] = useState<ReadonlySet<number>>(new Set());
  const parts = edit.parts.filter((p) => !left.has(p.id));
  const files = parts.length * (as === "tracks" ? 2 : 1);
  const busy = saving.state === "busy";
  const count = (n: number) => `${n} ${n === 1 ? "file" : "files"}`;
  const done = useRef<HTMLParagraphElement>(null);

  return (
    <>
      <Heading>Save finished copies</Heading>
      <Note>{place ? `Goes in ${place}. ` : "Goes to your downloads. "}Your original stays as it is.</Note>
      <div role="radiogroup" aria-label="Save as" className="mt-2">
        {kinds.map((k) => (
          <button
            key={k.label}
            type="button"
            role="radio"
            aria-checked={as === k.value}
            disabled={busy}
            onClick={() => setAs(k.value)}
            className="flex min-h-[58px] w-full items-center gap-3 border-b border-rule py-1.5 text-left last:border-b-0 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-accent disabled:opacity-50"
          >
            <span aria-hidden className={cn("h-[22px] w-[22px] shrink-0 rounded-full border-2 border-ink/25", as === k.value && "border-[7px] border-ink")} />
            <span>
              <span className="block text-[15px] font-semibold leading-5">{k.label}</span>
              <span className="block text-[13px] leading-[18px] text-ink-muted">{k.detail}</span>
            </span>
          </button>
        ))}
      </div>

      {edit.parts.length > 1 && (
        <div role="group" aria-label="Parts to save" className="mt-4">
          <Heading>Parts</Heading>
          {edit.parts.map((x) => {
            const on = !left.has(x.id);
            return (
              <button
                key={x.id}
                type="button"
                role="checkbox"
                aria-checked={on}
                disabled={busy}
                onClick={() => {
                  const next = new Set(left);
                  if (!next.delete(x.id)) next.add(x.id);
                  setLeft(next);
                }}
                className="flex min-h-11 w-full items-center gap-3 !px-0 text-left text-[15px] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-accent disabled:opacity-50"
              >
                <span aria-hidden className={cn("grid h-[22px] w-[22px] shrink-0 place-items-center rounded-[7px] border-2 border-ink/25", on && "border-ink bg-ink text-paper")}>
                  {on && <Check className="h-4 w-4" strokeWidth={3} />}
                </span>
                <span className="min-w-0 flex-1 truncate">{partName(edit, x)}</span>
                <span className="text-sm text-ink-muted">{clock(partLength(x))}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className="mt-auto pt-6">
        {saving.state === "busy" ? (
          <div role="status">
            <div className="flex items-center justify-between text-[15px]">
              <span className="font-semibold">
                {saving.files > 1 ? `Saving ${saving.file} of ${saving.files}…` : "Saving…"} {Math.round(saving.done * 100)}%
              </span>
              <Button variant="ghost" size="sm" onClick={onCancelSave} className="-mr-2">
                Cancel
              </Button>
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-track">
              <div className="h-full rounded-full bg-ink" style={{ width: `${((saving.file - 1 + saving.done) / saving.files) * 100}%` }} />
            </div>
            <p className="mt-2 text-[13px] leading-[19px] text-ink-muted">Keep this tab open.</p>
          </div>
        ) : (
          <>
            {saving.state === "failed" && (
              <p role="alert" className="mb-3 text-[15px] leading-[21px] text-accent">
                {saving.message}
                {saving.files > 0 && ` ${count(saving.files)} before it ${saving.files === 1 ? "is" : "are"} saved.`}
              </p>
            )}
            {saving.state === "done" && (
              <p ref={done} role="status" className="mb-3 text-[15px] leading-[21px]">
                Saved {count(saving.files)} {saving.where ? `in ${saving.where}.` : "to your downloads."}{" "}
                {saving.where && (
                  <Link href={`/progress/recordings?song=${encodeURIComponent(songId)}`} className={buttonVariants({ variant: "plain", size: "sm", className: "h-auto !px-0" })}>
                    See {saving.files === 1 ? "it" : "them"}
                  </Link>
                )}
              </p>
            )}
            <Button className="h-12 w-full" disabled={!files || !kinds.length} onClick={() => onSave(parts, as)}>
              {!files ? "Pick a part" : files === 1 ? (as === "video" ? "Save video" : "Save file") : `Save ${files} ${as === "video" ? "videos" : "files"}`}
            </Button>
          </>
        )}
      </div>
    </>
  );
}
