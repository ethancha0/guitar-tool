"use client";

/**
 * Every take in this browser and in the player's folder: search, by song, and one
 * open beside the list. See docs/recording-studio-plan.md, step 8.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Check, Folder, LayoutGrid, List, Pin, Plus, Search } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { useAllSongs } from "@/features/library/data/songStore";
import { folderLibrary, useFolder } from "@/features/player/data/playAlong/folder";
import type { FolderState } from "@/features/player/data/playAlong/folderLibrary";
import { formatBytes, groupBySong, type RecordingMeta } from "@/features/player/data/playAlong/recordingIndex";
import { formatSec, recordingName } from "@/features/player/data/playAlong/recordings";
import { SessionList } from "@/features/sessions/components/SessionList";
import { cn } from "@/lib/cn";
import { thisDevice } from "@/lib/device";
import { findTake, isKind, matchesSearch, sortTakes, type TakeKind, type TakeSort } from "../data/recordingSearch";
import { canShareFiles } from "../data/shareTakes";
import { useLooseLengths } from "../data/thumbs";
import { useRecordingList } from "../data/useRecordingList";
import { ACCEPT, AddFiles } from "./AddFiles";
import { FolderCard } from "./FolderCard";
import { sessionDate } from "./ProgressChart";
import { SharePanel } from "./SharePanel";
import { TakePicture } from "./TakePicture";
import { TakePreview } from "./TakePreview";
import { TakeViewer } from "./TakeViewer";
import { barsText, speedText } from "./takeText";

const KINDS: Array<{ value: TakeKind; label: string }> = [
  { value: "all", label: "All" },
  { value: "video", label: "Videos" },
  { value: "sound", label: "Sound only" },
  { value: "pinned", label: "Pinned" },
];
const SORTS: Array<{ value: TakeSort; label: string }> = [
  { value: "new", label: "Newest" },
  { value: "song", label: "Song" },
  { value: "long", label: "Longest" },
  { value: "big", label: "Largest" },
];
const ALL_SONGS = "";
/** The list and sort last chosen. */
const VIEW = "learn-bass.recordings-view";
/** Songs from the account take a moment; after it, one still unknown has been deleted. */
const SONGS_KNOWN_MS = 8000;
/** The page with room beside the list for the picked take. */
const SIDE_BY_SIDE = "(min-width: 1100px)";

const takesText = (n: number) => `${n} ${n === 1 ? "take" : "takes"}`;

export function RecordingsBrowser() {
  const folder = useFolder();
  const { recordings, loading, failed } = useRecordingList({ watch: true });
  const songs = useAllSongs();
  const params = useSearchParams();
  const songId = params.get("song") ?? ALL_SONGS;
  const openKey = params.get("take");

  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<TakeKind>("all");
  const [view, setView] = useView();
  const [selected, setSelected] = useState<string | null>(null);
  const [sharing, setSharing] = useState<ReadonlySet<string> | null>(null);
  const [canShare, setCanShare] = useState(false);
  const wide = useMedia(SIDE_BY_SIDE);
  const [adding, setAdding] = useState<readonly File[] | null>(null);
  const filePicker = useRef<HTMLInputElement>(null);
  useEffect(() => setCanShare(canShareFiles()), []);

  useEffect(() => folderLibrary()?.knowTitles(songs), [songs]);
  const songsNow = useRef(songs);
  songsNow.current = songs;
  useEffect(() => {
    const t = setTimeout(() => folderLibrary()?.knowTitles(songsNow.current, true), SONGS_KNOWN_MS);
    return () => clearTimeout(t);
  }, []);

  const titles = useMemo(() => new Map(songs.map((s) => [s.id, s.title])), [songs]);
  const titleOf = useCallback(
    (id: string) => titles.get(id) ?? folderLibrary()?.titleOf(id) ?? "A song no longer here",
    [titles],
  );

  const lengths = useLooseLengths(recordings);
  const takes = useMemo(
    () => (lengths.size ? recordings.map((r) => (r.loose ? { ...r, sec: lengths.get(r.key) ?? 0 } : r)) : recordings),
    [recordings, lengths],
  );

  const go = (change: { song?: string; take?: string | null }, how: "push" | "replace") => {
    const next = new URLSearchParams(window.location.search);
    for (const [k, v] of Object.entries(change)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    const q = next.toString();
    window.history[how === "push" ? "pushState" : "replaceState"](null, "", q ? `?${q}` : window.location.pathname);
  };
  /** Back closes a take that was opened here; one opened by a link just closes. */
  const pushed = useRef(false);
  const open = (t: RecordingMeta) => {
    setSelected(t.key);
    pushed.current = true;
    go({ take: t.key }, "push");
  };
  const close = () => {
    if (pushed.current) window.history.back();
    else go({ take: null }, "replace");
    pushed.current = false;
  };

  const found = useMemo(() => takes.filter((t) => matchesSearch(t, titleOf(t.songId), query)), [takes, titleOf, query]);
  const shown = useMemo(
    () =>
      sortTakes(
        found.filter((t) => isKind(t, kind) && (songId === ALL_SONGS || t.songId === songId)),
        view.sort,
        titleOf,
      ),
    [found, kind, songId, view.sort, titleOf],
  );
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of found) if (isKind(t, kind)) m.set(t.songId, (m.get(t.songId) ?? 0) + 1);
    return m;
  }, [found, kind]);
  const songList = [...new Set([...takes.map((t) => t.songId), ...(songId === ALL_SONGS ? [] : [songId])])]
    .map((id) => ({ value: id, label: titleOf(id) }))
    .sort((a, b) => a.label.localeCompare(b.label));

  const viewing = findTake(takes, openKey);
  const picked = findTake(shown, selected) ?? shown[0] ?? null;

  if (loading) return <Frame>{<p className="text-ink-muted">Loading…</p>}</Frame>;

  // Any song can get files, not only those with takes.
  const addTo = [...new Set([...songs.map((s) => s.id), ...songList.map((s) => s.value)])]
    .map((id) => ({ value: id, label: titleOf(id) }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const canAdd = folder.status === "ready" && addTo.length > 0;
  const dropping = (e: React.DragEvent) => canAdd && !adding && !openKey && e.dataTransfer.types.includes("Files");

  const tapped = (t: RecordingMeta) => {
    if (sharing) {
      const next = new Set(sharing);
      if (!next.delete(t.key)) next.add(t.key);
      setSharing(next);
    } else if (wide) setSelected(t.key);
    else open(t);
  };

  return (
    <Frame
      onDragOver={(e) => dropping(e) && e.preventDefault()}
      onDrop={(e) => {
        if (!dropping(e)) return;
        e.preventDefault();
        setAdding([...e.dataTransfer.files]);
      }}
      place={<Place folder={folder} takes={takes} />}
      add={
        canAdd && (
          <>
            <Button variant="secondary" onClick={() => filePicker.current?.click()}>
              <Plus className="h-4 w-4" strokeWidth={2.25} />
              Add files
            </Button>
            <input
              ref={filePicker}
              type="file"
              multiple
              accept={ACCEPT}
              hidden
              onChange={(e) => {
                const files = [...(e.target.files ?? [])];
                // The same file can be picked again.
                e.target.value = "";
                if (files.length) setAdding(files);
              }}
            />
          </>
        )
      }
      search={
        takes.length > 0 && (
          <label className="relative block w-full md:w-[340px]">
            <Search aria-hidden className="pointer-events-none absolute left-4 top-3 h-5 w-5 text-ink-muted" strokeWidth={2} />
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search recordings"
              placeholder="Search song, name or date"
              className="bg-paper pl-11 dark:bg-paper"
            />
          </label>
        )
      }
    >
      <FolderCard folder={folder} />
      <Moving folder={folder} />
      {failed && (
        <p role="alert" className="text-[15px] text-accent">
          The takes in this browser couldn’t be read. Reload to try again.
        </p>
      )}

      <SessionList songId={songId} titleOf={(id) => titles.get(id) ?? ""} />

      {!takes.length ? (
        // A folder that isn’t open may well hold some.
        !failed && folder.status !== "ask" && folder.status !== "missing" && <NothingYet />
      ) : (
        <div className="flex items-start gap-7">
          <nav aria-label="Songs" className="hidden w-[210px] shrink-0 flex-col gap-0.5 lg:flex">
            <h2 className="mb-1 px-3.5 text-sm font-semibold leading-[44px] text-ink-muted">Songs</h2>
            {[{ value: ALL_SONGS, label: "All songs" }, ...songList].map((s) => (
              <button
                key={s.value}
                type="button"
                aria-pressed={songId === s.value}
                onClick={() => go({ song: s.value }, "replace")}
                className={cn(
                  "flex min-h-11 items-center justify-between gap-2.5 rounded-md px-3.5 py-2 text-left text-[15px] hover:bg-ink/[0.045] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-accent",
                  songId === s.value && "bg-ink/[0.07] font-semibold dark:bg-ink/[0.11]",
                )}
              >
                <span className="min-w-0 [overflow-wrap:anywhere]">{s.label}</span>
                <span className="text-sm font-normal text-ink-muted">
                  {s.value === ALL_SONGS ? [...counts.values()].reduce((a, b) => a + b, 0) : (counts.get(s.value) ?? 0)}
                </span>
              </button>
            ))}
          </nav>

          <div className="min-w-0 flex-1">
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <Select
                aria-label="Song"
                value={songId}
                options={[{ value: ALL_SONGS, label: "All songs" }, ...songList]}
                onChange={(id) => go({ song: id }, "replace")}
                className="max-w-full lg:hidden"
              />
              <div role="group" aria-label="Show" className="-mx-4 flex max-w-[100vw] gap-1.5 overflow-x-auto px-4 py-1 md:mx-0 md:px-0">
                {KINDS.map((k) => (
                  <button
                    key={k.value}
                    type="button"
                    aria-pressed={kind === k.value}
                    onClick={() => setKind(k.value)}
                    className={cn(
                      "press h-11 shrink-0 rounded-full bg-ink/[0.07] px-4 text-[15px] font-semibold focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-accent dark:bg-ink/[0.11]",
                      kind === k.value && "bg-ink text-paper dark:bg-ink",
                    )}
                  >
                    {k.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2 md:ml-auto">
                <Select aria-label="Sort by" value={view.sort} options={SORTS} onChange={(sort) => setView({ ...view, sort })} />
                <div role="group" aria-label="View" className="flex rounded-full bg-ink/[0.07] p-0.5 dark:bg-ink/[0.11]">
                  {(
                    [
                      ["grid", "Pictures", LayoutGrid],
                      ["list", "List", List],
                    ] as const
                  ).map(([value, label, Icon]) => (
                    <button
                      key={value}
                      type="button"
                      aria-label={label}
                      aria-pressed={view.layout === value}
                      onClick={() => setView({ ...view, layout: value })}
                      className={cn(
                        "press grid h-10 w-11 place-items-center rounded-full focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-accent",
                        view.layout === value && "bg-segment shadow-sm",
                      )}
                    >
                      <Icon className="h-5 w-5" strokeWidth={1.75} />
                    </button>
                  ))}
                </div>
                {canShare && !wide && !sharing && (
                  <Button variant="secondary" onClick={() => setSharing(new Set())} className="px-4">
                    Select
                  </Button>
                )}
              </div>
            </div>

            {!shown.length ? (
              <div className="rounded-lg bg-paper px-6 py-14 text-center">
                <p className="mb-3.5 text-[17px] font-semibold">No takes match</p>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setQuery("");
                    setKind("all");
                    go({ song: ALL_SONGS }, "replace");
                  }}
                >
                  Show everything
                </Button>
              </div>
            ) : view.layout === "list" ? (
              <TakeTable takes={shown} titleOf={titleOf} picked={sharing ?? (wide && picked ? new Set([picked.key]) : null)} onTap={tapped} />
            ) : view.sort === "song" && songId === ALL_SONGS ? (
              <div className="flex flex-col gap-7">
                {groupBySong(shown).map((g) => (
                  <section key={g.songId} aria-label={titleOf(g.songId)}>
                    <h2 className="mb-2.5 truncate px-1 text-xl font-bold tracking-[-0.02em]">
                      {titles.has(g.songId) ? (
                        <Link href={`/player/${g.songId}`} className="hover:underline">
                          {titleOf(g.songId)}
                        </Link>
                      ) : (
                        titleOf(g.songId)
                      )}
                    </h2>
                    <TakeGrid takes={g.takes} sharing={sharing} picked={wide ? picked : null} onTap={tapped} />
                  </section>
                ))}
              </div>
            ) : (
              <TakeGrid
                takes={shown}
                titleOf={songId === ALL_SONGS ? titleOf : undefined}
                sharing={sharing}
                picked={wide ? picked : null}
                onTap={tapped}
              />
            )}
            {shown.length > 0 && shown.length < takes.length && (
              <p role="status" className="mt-4 px-1 text-sm text-ink-muted">
                {shown.length} of {takesText(takes.length)}
              </p>
            )}
            {/* Room for the panel over the end of the list. */}
            {sharing && <div className="h-44" />}
          </div>

          {/* Two players at once would sound together. */}
          {wide && picked && !viewing && (
            <div className="sticky top-0 w-[330px] shrink-0">
              <TakePreview
                meta={picked}
                songTitle={titleOf(picked.songId)}
                folderName={folder.name}
                onOpen={() => open(picked)}
              />
            </div>
          )}
        </div>
      )}

      {sharing && (
        <SharePanel
          picked={takes.filter((t) => sharing.has(t.key))}
          titleOf={titleOf}
          onDone={() => setSharing(null)}
        />
      )}
      {adding && <AddFiles files={adding} songs={addTo} startSong={songId || picked?.songId || ALL_SONGS} onClose={() => setAdding(null)} />}
      {viewing && (
        <TakeViewer
          meta={viewing}
          songTitle={titleOf(viewing.songId)}
          folderName={folder.name}
          others={takes.filter((t) => t.video && t.songId === viewing.songId)}
          onPick={(t) => {
            setSelected(t.key);
            go({ take: t.key }, "replace");
          }}
          onClose={close}
        />
      )}
    </Frame>
  );
}

function Frame({
  place,
  search,
  add,
  children,
  ...drop
}: {
  place?: React.ReactNode;
  search?: React.ReactNode;
  add?: React.ReactNode;
  children: React.ReactNode;
} & Pick<React.HTMLAttributes<HTMLDivElement>, "onDragOver" | "onDrop">) {
  return (
    <div className="flex flex-col gap-6" {...drop}>
      {(place || search || add) && (
        <div className="-mt-2 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          {place}
          <div className="flex w-full flex-wrap items-center gap-2 md:w-auto">
            {add}
            {search}
          </div>
        </div>
      )}
      {children}
    </div>
  );
}

/** Where takes are kept, and the way to its settings. */
function Place({ folder, takes }: { folder: FolderState; takes: readonly RecordingMeta[] }) {
  const inFolder = takes.filter((t) => t.folder);
  const here = thisDevice();
  const total = (list: readonly RecordingMeta[]) =>
    list.length ? `${takesText(list.length)}, ${formatBytes(list.reduce((s, t) => s + t.bytes, 0))}` : "";
  return (
    <Link
      href="/progress/recordings/folder"
      className="inline-flex min-h-11 items-center gap-2.5 rounded-md text-[15px] hover:underline focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-accent"
    >
      <Folder aria-hidden className="h-5 w-5 shrink-0" strokeWidth={1.75} />
      {folder.status === "ready" ? (
        <span>
          <strong className="font-semibold">{folder.name}</strong> folder on {here}{" "}
          <span className="ml-1 text-ink-muted">{total(inFolder)}</span>
        </span>
      ) : folder.status === "ask" || folder.status === "missing" ? (
        <span>
          <strong className="font-semibold">{folder.name}</strong> folder{" "}
          <span className="ml-1 text-ink-muted">Not connected</span>
        </span>
      ) : (
        <span>
          Kept in this browser <span className="ml-1 text-ink-muted">{total(takes)}</span>
        </span>
      )}
    </Link>
  );
}

function Moving({ folder }: { folder: FolderState }) {
  if (folder.status !== "ready") return null;
  if (folder.error && !folder.moving) {
    return (
      <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-paper py-2.5 pl-5 pr-2.5">
        <p className="text-[15px] leading-[21px]">
          {folder.waiting > 0 && (
            <strong className="font-semibold">
              {folder.waiting === 1 ? "1 take is" : `${folder.waiting} takes are`} only in this browser.{" "}
            </strong>
          )}
          <span className="text-ink-muted">{folder.error}</span>
        </p>
        <Button onClick={() => void folderLibrary()?.retry()}>Move to folder</Button>
      </div>
    );
  }
  if (!folder.moving || !folder.waiting) return null;
  return (
    <p role="status" className="rounded-lg bg-paper px-5 py-3.5 text-[15px] leading-[21px]">
      Moving {takesText(folder.waiting)} to your {folder.name} folder…
    </p>
  );
}

function NothingYet() {
  return (
    <div className="rounded-[28px] bg-paper px-6 py-16 text-center">
      <p className="text-xl font-bold tracking-[-0.02em]">No recordings yet</p>
      <p className="mx-auto mb-5 mt-2 max-w-sm text-[15px] leading-[22px] text-ink-muted">
        Open a song and press Record. Each take shows up here.
      </p>
      <Link href="/library" className={buttonVariants()}>
        Open library
      </Link>
    </div>
  );
}

function TakeGrid({
  takes,
  titleOf,
  sharing,
  picked,
  onTap,
}: {
  takes: readonly RecordingMeta[];
  /** Left out where the song is already said. */
  titleOf?: (songId: string) => string;
  sharing: ReadonlySet<string> | null;
  picked: RecordingMeta | null;
  onTap: (t: RecordingMeta) => void;
}) {
  return (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(156px,1fr))] gap-3 md:grid-cols-[repeat(auto-fill,minmax(200px,1fr))]">
      {takes.map((t) => {
        const on = sharing ? sharing.has(t.key) : t.key === picked?.key;
        return (
          <li key={t.key} className="min-w-0">
            <button
              type="button"
              aria-pressed={sharing || picked ? on : undefined}
              onClick={() => onTap(t)}
              className={cn(
                "press block w-full rounded-lg bg-paper p-2 pb-3 text-left [--press-scale:1.02] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-accent",
                on && "ring-[3px] ring-ink",
              )}
            >
              <span className="relative block">
                <TakePicture take={t} className="aspect-video rounded-md" />
                {t.sec > 0 && (
                  <span className="absolute bottom-1.5 right-1.5 rounded-full bg-black/70 px-2 py-0.5 text-[12px] font-semibold text-white">
                    {formatSec(t.sec)}
                  </span>
                )}
                {sharing && (
                  <span
                    aria-hidden
                    className={cn(
                      "absolute left-1.5 top-1.5 grid h-7 w-7 place-items-center rounded-full border-2 border-white bg-black/40 text-white",
                      on && "border-transparent bg-ink text-paper",
                    )}
                  >
                    {on && <Check className="h-4 w-4" strokeWidth={3} />}
                  </span>
                )}
              </span>
              <span className="mt-2 flex items-center gap-1.5 px-1.5 text-[15px] font-semibold leading-5">
                <span className="truncate">{recordingName(t)}</span>
                {t.pinned && <Pin aria-label="Pinned" className="h-3.5 w-3.5 shrink-0 text-ink-muted" strokeWidth={2.25} />}
              </span>
              <span className="block truncate px-1.5 text-[13px] leading-[18px] text-ink-muted">
                {[titleOf?.(t.songId), sessionDate(t.recordedAt), titleOf ? null : barsText(t), speedText(t)]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function TakeTable({
  takes,
  titleOf,
  picked,
  onTap,
}: {
  takes: readonly RecordingMeta[];
  titleOf: (songId: string) => string;
  picked: ReadonlySet<string> | null;
  onTap: (t: RecordingMeta) => void;
}) {
  const head = "border-b border-rule px-2 py-3 font-semibold text-ink-muted";
  const cell = "border-b border-rule px-2 py-0.5";
  return (
    <div className="overflow-x-auto rounded-lg bg-paper">
      <table className="w-full border-separate border-spacing-0 text-sm leading-5 [&_tbody_tr:last-child>*]:border-b-0">
        <thead>
          <tr>
            <th scope="col" className={cn(head, "pl-[18px] text-left")}>Name</th>
            <th scope="col" className={cn(head, "text-left max-md:hidden")}>Song</th>
            <th scope="col" className={cn(head, "text-left")}>Date</th>
            <th scope="col" className={cn(head, "text-right")}>Length</th>
            <th scope="col" className={cn(head, "pr-[18px] text-right max-md:hidden")}>Size</th>
          </tr>
        </thead>
        <tbody>
          {takes.map((t) => (
            <tr key={t.key} className={cn(picked?.has(t.key) && "bg-ink/[0.07] dark:bg-ink/[0.11]")}>
              <th scope="row" className={cn(cell, "text-left font-normal")}>
                <button
                  type="button"
                  aria-pressed={picked ? picked.has(t.key) : undefined}
                  onClick={() => onTap(t)}
                  className="min-h-11 w-full rounded-md px-2.5 text-left focus-visible:outline focus-visible:outline-[3px] focus-visible:-outline-offset-2 focus-visible:outline-accent"
                >
                  <span className="flex items-center gap-1.5 font-semibold">
                    <span className="[overflow-wrap:anywhere]">{recordingName(t)}</span>
                    {t.pinned && <Pin aria-label="Pinned" className="h-3.5 w-3.5 shrink-0 text-ink-muted" strokeWidth={2.25} />}
                  </span>
                  <span className="block text-[13px] text-ink-muted md:hidden">{titleOf(t.songId)}</span>
                </button>
              </th>
              <td className={cn(cell, "max-md:hidden")}>{titleOf(t.songId)}</td>
              <td className={cn(cell, "whitespace-nowrap")}>{sessionDate(t.recordedAt)}</td>
              <td className={cn(cell, "text-right max-md:pr-4")}>{t.sec > 0 ? formatSec(t.sec) : "–"}</td>
              <td className={cn(cell, "whitespace-nowrap pr-[18px] text-right max-md:hidden")}>{formatBytes(t.bytes)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface View {
  layout: "grid" | "list";
  sort: TakeSort;
}

function useView(): [View, (v: View) => void] {
  const [view, setView] = useState<View>({ layout: "grid", sort: "new" });
  useEffect(() => {
    try {
      const v = JSON.parse(localStorage.getItem(VIEW) ?? "null");
      if (!v) return;
      setView({
        layout: v.layout === "list" ? "list" : "grid",
        sort: SORTS.some((s) => s.value === v.sort) ? v.sort : "new",
      });
    } catch {
      /* the usual view */
    }
  }, []);
  return [
    view,
    (v) => {
      setView(v);
      try {
        localStorage.setItem(VIEW, JSON.stringify(v));
      } catch {
        /* only until a reload */
      }
    },
  ];
}

function useMedia(query: string): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const m = window.matchMedia(query);
    const read = () => setOn(m.matches);
    read();
    m.addEventListener("change", read);
    return () => m.removeEventListener("change", read);
  }, [query]);
  return on;
}
