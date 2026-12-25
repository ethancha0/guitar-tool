# Phones: looping, sliders and volume

All three broke in ways a desktop browser's phone view does not show. Checked in
the iOS 27 simulator with real touches (25 December 2026).

- **Picking bars** (`useTouchBarSelect.ts`): hold a bar 0.35 s, then drag; near the
  top or bottom edge the score scrolls. alphaTab's own drag selection listens to
  the mouse only. It uses touch events because only cancelling `touchmove` stops
  the scroll, and it cancels `touchend` because the click that follows would make
  alphaTab drop the range.
- **Bar numbers** (`LoopBars` in `LoopControl.tsx`): a row of their own above the
  scrubber. Their text stays 16px: iOS zooms the page into smaller inputs.
- **Sliders** (`components/ui/Slider.tsx`): iOS moves a native range only when the
  finger lands on its thumb. The slider handles touch itself: a drag from anywhere
  moves the thumb by the same distance, a tap jumps. The mouse is left to the browser.
- **The recording's volume** (`useMediaLevel` in `audioEngine.ts`): iOS ignores
  `audio.volume`, but reading it straight back returns the new value; it is 1 again
  a moment later. The old check read at once and so never switched to the gain node.
  The probe must stay delayed. `?webaudio-volume=1` forces that path on a desktop.

Not checked: Android, and by ear on a real iPhone.
