"use client";

import { useEffect, useState } from "react";
import { FileVideo, Folder, MonitorX } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Select";
import { SwitchRow } from "@/components/ui/Switch";
import { useAllSongs } from "@/features/library/data/songStore";
import { isIPhone, mbPerMinute, VIDEO_QUALITIES, type VideoQuality } from "@/features/player/data/playAlong/cameraQuality";
import { chooseFolder, folderLibrary, useFolder } from "@/features/player/data/playAlong/folder";
import {
  DEFAULT_PLAY_ALONG_SETTINGS,
  loadPlayAlongSettings,
  savePlayAlongSettings,
} from "@/features/player/data/playAlong/playAlongSettings";
import { formatBytes, type RecordingMeta } from "@/features/player/data/playAlong/recordingIndex";
import { FolderCard } from "./FolderCard";

const takesText = (n: number) => `${n} ${n === 1 ? "take" : "takes"}`;
const bytesOf = (list: readonly RecordingMeta[]) => formatBytes(list.reduce((s, t) => s + t.bytes, 0));

export function FolderSettings() {
  const folder = useFolder(true);
  const songs = useAllSongs();
  useEffect(() => folderLibrary()?.knowTitles(songs), [songs]);
  const [quality, setQuality] = useState<VideoQuality>(DEFAULT_PLAY_ALONG_SETTINGS.videoQuality);
  const [iPhone, setIPhone] = useState(false);
  useEffect(() => {
    setQuality(loadPlayAlongSettings().videoQuality);
    setIPhone(isIPhone(navigator.userAgent));
  }, []);

  const { status, takes } = folder;
  const chosen = status === "ready" || status === "ask" || status === "missing";
  if (status === "checking") return <p className="text-ink-muted">Loading…</p>;

  return (
    <div className="flex flex-col gap-5">
      {(status === "ask" || status === "missing") && <FolderCard folder={folder} />}
      <div className="grid items-start gap-5 md:grid-cols-2">
        <div className="flex flex-col gap-5">
          {status === "unsupported" ? (
            <section aria-labelledby="folder-name" className="rounded-lg bg-paper p-5 md:px-[22px]">
              <MonitorX aria-hidden className="h-8 w-8" strokeWidth={1.75} />
              <h2 id="folder-name" className="mt-3 text-xl font-bold tracking-[-0.02em]">
                This browser can’t use a folder
              </h2>
              <p className="mt-1 text-[15px] leading-[22px] text-ink-muted">
                Takes you make here stay in this browser. Open Fretly in Chrome on your Mac to keep them in a folder.
              </p>
            </section>
          ) : (
            <section aria-labelledby="folder-name" className="rounded-lg bg-paper p-5 md:px-[22px]">
              <div className="flex items-center gap-3.5">
                <Folder aria-hidden className="h-8 w-8 shrink-0" strokeWidth={1.75} />
                <div className="min-w-0">
                  <h2 id="folder-name" className="truncate text-xl font-bold tracking-[-0.02em]">
                    {chosen ? folder.name : "No folder chosen"}
                  </h2>
                  <p role="status" className="text-[15px] leading-[21px] text-ink-muted">
                    {status === "ready"
                      ? folder.moving && folder.waiting
                        ? `Moving ${takesText(folder.waiting)} here…`
                        : `Connected. ${takesText(takes.length)}, ${bytesOf(takes)}`
                      : chosen
                        ? "Not connected"
                        : "Takes are kept in this browser"}
                  </p>
                </div>
              </div>
              {!chosen && (
                <p className="mt-3 text-[15px] leading-[22px] text-ink-muted">
                  A new folder called Fretly in Movies is a good place. You can make it right in the chooser.
                </p>
              )}
              {folder.error && (
                <p role="alert" className="mt-3 text-[15px] leading-[22px] text-accent">
                  {folder.error}
                </p>
              )}
              <div className="mt-[18px] flex flex-wrap gap-2">
                <Button variant={chosen ? "secondary" : "default"} onClick={() => void chooseFolder()}>
                  {chosen ? "Choose another folder" : "Choose folder"}
                </Button>
                {chosen && (
                  <Button variant="secondary" onClick={() => void folderLibrary()?.forget()}>
                    Stop using it
                  </Button>
                )}
              </div>
            </section>
          )}

          <section aria-label="Settings" className="rounded-lg bg-paper px-5 md:px-[22px]">
            {status !== "unsupported" && (
              <div className="border-b border-rule py-2.5">
                <SwitchRow
                  label="Save every take here"
                  detail="Off keeps new takes in the browser until you pin them"
                  checked={folder.save === "all"}
                  onChange={() => folderLibrary()?.setSave(folder.save === "all" ? "pinned" : "all")}
                />
              </div>
            )}
            <div className="flex min-h-[72px] items-center justify-between gap-4 py-2.5">
              <div className="min-w-0">
                <p className="text-sm">Video quality</p>
                <p className="text-[13px] leading-[18px] text-ink-muted">
                  {iPhone
                    ? "The best this iPhone gives, up to 4K"
                    : `About ${mbPerMinute(quality)} MB a minute with the original sound`}
                </p>
              </div>
              {!iPhone && (
                <Select
                  aria-label="Video quality"
                  value={quality}
                  options={VIDEO_QUALITIES.map((q) => ({ value: q, label: q }))}
                  onChange={(videoQuality) => {
                    setQuality(videoQuality);
                    savePlayAlongSettings({ ...loadPlayAlongSettings(), videoQuality });
                  }}
                />
              )}
            </div>
          </section>
        </div>

        {status === "ready" && <Inside name={folder.name} takes={takes} />}
      </div>
    </div>
  );
}

function Inside({ name, takes }: { name: string; takes: readonly RecordingMeta[] }) {
  const dirs = new Map<string, RecordingMeta[]>();
  for (const t of takes) {
    const dir = t.folder?.dir ?? "";
    dirs.set(dir, [...(dirs.get(dir) ?? []), t]);
  }
  const songs = [...dirs].sort(([a], [b]) => a.localeCompare(b));
  const example = (takes.find((t) => !t.loose) ?? takes[0])?.folder;
  const row = "flex min-h-11 items-center gap-2.5 py-1.5 text-[15px] leading-5";
  return (
    <section aria-labelledby="inside" className="rounded-lg bg-paper p-5 md:px-[22px]">
      <h2 id="inside" className="mb-2 text-[17px] font-semibold leading-6">
        What’s inside
      </h2>
      <ul>
        <li className={row}>
          <Folder aria-hidden className="h-5 w-5 shrink-0" strokeWidth={1.75} />
          <strong className="font-semibold">{name}</strong>
        </li>
        {songs.map(([dir, list]) => (
          <li key={dir}>
            {dir && (
              <div className={`${row} pl-7`}>
                <Folder aria-hidden className="h-5 w-5 shrink-0" strokeWidth={1.75} />
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{dir.replaceAll("/", " › ")}</span>
                <span className="text-right text-sm text-ink-muted">
                  {takesText(list.length)}, {bytesOf(list)}
                </span>
              </div>
            )}
            {example && dir === example.dir && (
              <div className={`${row} pl-14 text-ink-muted`}>
                <FileVideo aria-hidden className="h-5 w-5 shrink-0" strokeWidth={1.75} />
                <span className="min-w-0 [overflow-wrap:anywhere]">{example.file}</span>
              </div>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-3 border-t border-rule pt-4 text-[15px] leading-[22px] text-ink-muted">
        Drop a video from your phone into a song’s folder and it shows up in Recordings. Beside each video are its
        original sound (.wav) and a small .json file: keep them, they hold the take together.
      </p>
    </section>
  );
}
