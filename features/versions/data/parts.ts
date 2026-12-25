/**
 * Part numbers.
 *
 * The rest of the app names a part of a song by its index in the file:
 * recordings are kept by it, and so is the part last looked at. Versions are
 * not in the file, so they get numbers of their own, far above any real part.
 * Easy is always 1000, whichever other versions the song has.
 */

import { LEVELS, type Level } from "./bars";

const FIRST = 1000;

export const partOfLevel = (level: Level): number => FIRST + LEVELS.indexOf(level);

/** The version a part number stands for, or null for a part of the file. */
export const levelOfPart = (part: number): Level | null => LEVELS[part - FIRST] ?? null;
