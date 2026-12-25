"use client";

import { useRef, useState } from "react";
import { Download, Upload } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/Dialog";
import { deleteNoBass, importNoBass, NoBassError, recordingAsWav } from "@/features/player/data/noBass";
import { download, fileName } from "@/lib/download";

/** One thing to do with a file: what it is, a word on it, and its buttons. */
function Row({ title, detail, children }: { title: string; detail: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5">
      <div className="min-w-0 flex-1 basis-60">
        <p className="text-[15px] font-medium">{title}</p>
        <p className="text-sm text-ink-muted">{detail}</p>
      </div>
      <div className="flex gap-2">{children}</div>
    </div>
  );
}

/**
 * Files in and out of the cuts page: the cut as sound and as a tab, and what the scripts in
 * scripts/mac-audio make. Loaded files stay in this browser.
 */
export function FilesDialog({
  open,
  onOpenChange,
  songId,
  songTitle,
  hasNoBass,
  noBassOn,
  hasCut,
  onSaveAudio,
  onSaveTab,
  onPrint,
  onSections,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  songId: string;
  songTitle: string;
  hasNoBass: boolean;
  noBassOn: boolean;
  hasCut: boolean;
  onSaveAudio: () => void;
  onSaveTab: () => Promise<void>;
  onPrint: () => void;
  /** Takes the text of a sections file and says what came of it. */
  onSections: (text: string) => string;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null);
  const noBassInput = useRef<HTMLInputElement>(null);
  const sectionsInput = useRef<HTMLInputElement>(null);

  async function run(what: string, job: () => Promise<string> | string) {
    setBusy(what);
    setSaid(null);
    // Lets "Working…" show before the browser is kept busy.
    await new Promise((r) => setTimeout(r, 30));
    try {
      setSaid({ text: await job() });
    } catch (err) {
      if (!(err instanceof NoBassError)) console.error(`[cuts] ${what} failed`, err);
      setSaid({ text: err instanceof NoBassError ? err.message : "That didn’t work. Try again.", bad: true });
    } finally {
      setBusy(null);
    }
  }

  function pick(e: React.ChangeEvent<HTMLInputElement>, what: string, job: (file: File) => Promise<string>) {
    const file = e.target.files?.[0];
    // So the same file can be picked again.
    e.target.value = "";
    if (file) void run(what, () => job(file));
  }

  const loadNoBass = async (file: File) => {
    const { offsetMs } = await importNoBass(songId, file);
    const ms = Math.round(Math.abs(offsetMs));
    return ms ? `Loaded. It was ${ms} ms ${offsetMs > 0 ? "late" : "early"}, which is corrected.` : "Loaded. It lines up with the recording.";
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); setSaid(null); }}>
      <DialogContent className="max-h-[85dvh] gap-4 overflow-y-auto">
        <div className="pr-12">
          <DialogTitle>Files</DialogTitle>
          <DialogDescription>Loaded files stay in this browser. They are never uploaded.</DialogDescription>
        </div>
        <section aria-label="This cut">
          <h3 className="text-[13px] font-semibold text-ink-muted">This cut</h3>
          <div className="divide-y divide-rule">
            <Row title="Audio" detail={noBassOn ? "WAV, without the bass, at normal speed" : "WAV, at normal speed"}>
              <Button variant="secondary" size="sm" disabled={!hasCut || !!busy} onClick={() => void run("audio", () => (onSaveAudio(), "The cut’s audio is saved."))}>
                <Download className="h-4 w-4" /> Save audio
              </Button>
            </Row>
            <Row title="Tab" detail="A Guitar Pro file with every part, or the part shown as a PDF from the print window">
              <Button variant="secondary" size="sm" disabled={!hasCut || !!busy} onClick={() => void run("tab", async () => (await onSaveTab(), "The cut’s tab is saved."))}>
                <Download className="h-4 w-4" /> Save tab
              </Button>
              <Button variant="secondary" size="sm" disabled={!hasCut || !!busy} onClick={onPrint}>
                Print or PDF
              </Button>
            </Row>
          </div>
        </section>
        <section aria-label="This song">
          <h3 className="text-[13px] font-semibold text-ink-muted">This song</h3>
          <div className="divide-y divide-rule">
            <Row title="Recording" detail="For the scripts in scripts/mac-audio, which make the two files below">
              <Button
                variant="secondary"
                size="sm"
                disabled={!!busy}
                onClick={() =>
                  void run("recording", async () => {
                    download(await recordingAsWav(songId), `${fileName(songTitle, "Song")}.wav`);
                    return "The recording is saved.";
                  })
                }
              >
                <Download className="h-4 w-4" /> Save the recording
              </Button>
            </Row>
            <Row title="Recording without the bass" detail={hasNoBass ? "Loaded, for this page and the player’s mixer" : "Made by no-bass.sh"}>
              {hasNoBass && (
                <Button variant="ghost" size="sm" disabled={!!busy} onClick={() => void run("remove", async () => (await deleteNoBass(songId), "Removed from this browser."))}>
                  Remove
                </Button>
              )}
              <Button variant="secondary" size="sm" aria-label={hasNoBass ? "Replace the recording without the bass" : "Load the recording without the bass"} disabled={!!busy} onClick={() => noBassInput.current?.click()}>
                <Upload className="h-4 w-4" /> {hasNoBass ? "Replace" : "Load"}
              </Button>
            </Row>
            <Row title="Sections" detail="Made by find-sections.sh. They come in as drafts, around the sections you have">
              <Button variant="secondary" size="sm" aria-label="Load a sections file" disabled={!!busy} onClick={() => sectionsInput.current?.click()}>
                <Upload className="h-4 w-4" /> Load
              </Button>
            </Row>
          </div>
        </section>
        <p role="status" className={said?.bad ? "min-h-5 text-sm text-accent" : "min-h-5 text-sm text-ink-muted"}>
          {busy ? "Working…" : said?.text}
        </p>
        <input ref={noBassInput} type="file" accept="audio/*,.wav,.flac,.mp3,.m4a" hidden data-testid="no-bass-file" onChange={(e) => pick(e, "no-bass", loadNoBass)} />
        <input ref={sectionsInput} type="file" accept=".json,application/json" hidden data-testid="sections-file" onChange={(e) => pick(e, "sections", async (f) => onSections(await f.text()))} />
      </DialogContent>
    </Dialog>
  );
}
