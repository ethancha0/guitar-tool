"use client";

/**
 * alphaTab's worker/worklet scripts must be same-origin, so its runtime assets (script,
 * worker, worklet, music font) are copied to `public/alphatab` and served locally. See README.
 */
export const ALPHATAB_ASSETS = "/alphatab";

/**
 * alphaTab draws at CSS-pixel scale, so on a phone a staff sized for a 1000px
 * sheet leaves fret numbers around 7px tall. Enlarging the notation (and
 * letting alphaTab reflow fewer bars per system) is what makes the tab
 * readable at arm's length — see the Songsterr mobile layout.
 */
export const MOBILE_NOTATION_SCALE = 1.35;
/**
 * alphaTab's Gourlay spacing springs are tuned for a wide sheet, so on a phone
 * a bar of eighth notes stretches across the whole width and a system holds one
 * bar. Weakening the springs packs the notes tighter *without* shrinking the
 * glyphs, which is how Songsterr fits two bars per row at a comparable size.
 */
export const MOBILE_STRETCH_FORCE = 0.55;

/**
 * Loads alphaTab so it can start its workers from this build. Turbopack rewrites
 * `import.meta.url` inside alphaTab's ESM build so it fails to recognise itself as a browser
 * module, then falls back to a classic worker that `importScripts()` an ES module and
 * silently hangs. Force the module-worker code path and point its worker/worklet lookups at
 * the copies we serve from `public/alphatab`.
 */
export async function loadAlphaTab() {
  const alphaTab = await import("@coderline/alphatab");
  const NativeURL = window.URL;
  const env = alphaTab.Environment as unknown as { webPlatform: number };
  env.webPlatform = alphaTab.WebPlatform.BrowserModule;
  Object.defineProperty(alphaTab.Environment, "alphaTabUrl", {
    configurable: true,
    get() {
      return function alphaTabUrl(relative: string, base: string) {
        if (typeof relative === "string" && /alphaTab\.(worker|worklet)/.test(relative)) {
          return new NativeURL(
            `${ALPHATAB_ASSETS}/${relative.replace(/^\.?\//, "")}`,
            window.location.origin,
          );
        }
        return new NativeURL(relative, base);
      };
    },
  });
  return alphaTab;
}

/**
 * What to hand `api.print`: the colours for white paper. alphaTab prints with the ones on
 * screen, so a dark sheet would come out as pale ink.
 */
export function paperSettings(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  alphaTab: any,
  onPaper: { inkColor: string; staffLineColor: string; barNumberColor: string },
) {
  const color = (hex: string) => alphaTab.model.Color.fromJson(hex);
  return {
    display: {
      resources: {
        mainGlyphColor: color(onPaper.inkColor),
        secondaryGlyphColor: color(onPaper.inkColor),
        scoreInfoColor: color(onPaper.inkColor),
        staffLineColor: color(onPaper.staffLineColor),
        barSeparatorColor: color(onPaper.staffLineColor),
        barNumberColor: color(onPaper.barNumberColor),
      },
    },
  };
}
