"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import { Button, type ButtonProps } from "@/components/ui/Button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/Dialog";
import { formatBytes } from "@/features/player/data/playAlong/recordingIndex";
import { sessionDate } from "@/features/progress/components/ProgressChart";
import type { Session } from "../data/session";
import { deleteSession } from "../data/sessionStore";

/** Always asks: there is no Trash to get it back from. */
export function DeleteSession({
  session,
  disabled,
  onDeleted,
  onBefore,
  size = "icon",
}: { session: Session; disabled?: boolean; onDeleted?: () => void; onBefore?: () => void } & Pick<ButtonProps, "size">) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const n = session.clips.length;
  const remove = async () => {
    setBusy(true);
    setError(null);
    onBefore?.();
    try {
      await deleteSession(session.id);
      setOpen(false);
      onDeleted?.();
    } catch (err) {
      console.warn("[session] could not delete", err);
      setError("This session couldn’t be deleted. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(on) => !busy && setOpen(on)}>
      <DialogTrigger asChild>
        <Button variant="secondary" size={size} disabled={disabled} aria-label="Delete session" title="Delete session">
          <Trash2 className="h-[18px] w-[18px]" strokeWidth={1.75} />
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-[340px]" showClose={false}>
        <DialogHeader>
          <DialogTitle>Delete this session?</DialogTitle>
          <DialogDescription>
            {session.songTitle}, {sessionDate(session.startedAt, true)}
          </DialogDescription>
        </DialogHeader>
        <p className="text-[15px] leading-[22px]">
          This frees {formatBytes(session.bytes)}.{" "}
          {n ? `The ${n === 1 ? "clip" : `${n} clips`} you saved from it ${n === 1 ? "stays" : "stay"}.` : "You haven’t saved any clips from it."} This
          can’t be undone.
        </p>
        {error && (
          <p role="alert" className="text-sm text-accent">
            {error}
          </p>
        )}
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary" disabled={busy}>
              Keep it
            </Button>
          </DialogClose>
          <Button onClick={() => void remove()} disabled={busy} className="bg-accent text-white dark:text-paper">
            Delete
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
