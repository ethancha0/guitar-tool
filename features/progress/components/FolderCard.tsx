"use client";

/** What the Recordings page says about the player's folder when there is something to do. */

import { useEffect, useState } from "react";
import { Folder, FolderX, Lock } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { chooseFolder, folderLibrary } from "@/features/player/data/playAlong/folder";
import type { FolderState } from "@/features/player/data/playAlong/folderLibrary";
import { thisDevice } from "@/lib/device";

const LATER = "learn-bass.folder-later";

export function FolderCard({ folder }: { folder: FolderState }) {
  const [later, setLater] = useState(true);
  useEffect(() => {
    try {
      setLater(localStorage.getItem(LATER) === "1");
    } catch {
      setLater(false);
    }
  }, []);
  const here = thisDevice();

  if (folder.status === "ask") {
    return (
      <Card
        icon={<Lock className="h-7 w-7" strokeWidth={1.75} />}
        title={`Open your ${folder.name} folder?`}
        detail="The browser checks again after a restart. Choose “Allow on every visit” and it stops asking."
      >
        <Button onClick={() => void folderLibrary()?.open()}>Open folder</Button>
      </Card>
    );
  }
  if (folder.status === "missing") {
    return (
      <Card
        icon={<FolderX className="h-7 w-7 text-accent" strokeWidth={1.75} />}
        title={`Can’t find your ${folder.name} folder`}
        detail="It was moved, renamed or is on a drive that isn’t connected. New takes stay in this browser until it’s back."
      >
        <Button onClick={() => void chooseFolder()}>Find it</Button>
        <Button variant="secondary" onClick={() => void folderLibrary()?.retry()}>
          Try again
        </Button>
      </Card>
    );
  }
  if (folder.status === "none" && !later) {
    return (
      <Card
        icon={<Folder className="h-7 w-7" strokeWidth={1.75} />}
        title={`Keep your takes on ${here}`}
        detail="Pick a folder and every take saves there as a normal video file. Nothing uploads."
        error={folder.error}
      >
        <Button onClick={() => void chooseFolder()}>Choose folder</Button>
        <Button
          variant="secondary"
          onClick={() => {
            setLater(true);
            try {
              localStorage.setItem(LATER, "1");
            } catch {
              /* asked again next time */
            }
          }}
        >
          Not now
        </Button>
      </Card>
    );
  }
  return null;
}

function Card({
  icon,
  title,
  detail,
  error,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  detail: string;
  error?: string | null;
  children: React.ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="flex flex-col items-start gap-x-6 gap-y-4 rounded-lg bg-paper p-5 md:flex-row md:items-center md:px-6"
    >
      <span aria-hidden className="shrink-0">
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="text-xl font-bold tracking-[-0.02em]">{title}</h2>
        <p className="mt-0.5 max-w-xl text-[15px] leading-[22px] text-ink-muted">{detail}</p>
        {error && (
          <p role="alert" className="mt-1 text-[15px] leading-[22px] text-accent">
            {error}
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">{children}</div>
    </section>
  );
}
