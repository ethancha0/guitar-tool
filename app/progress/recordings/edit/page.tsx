import { Suspense } from "react";
import { EditorPage } from "@/features/studio/components/EditorPage";

export default function EditRecordingPage() {
  return (
    // It reads the address: which take.
    <Suspense fallback={<p className="p-8 text-ink-muted">Loading…</p>}>
      <EditorPage />
    </Suspense>
  );
}
