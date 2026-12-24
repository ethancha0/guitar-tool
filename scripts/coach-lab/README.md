# Is the coach fair?

Fifteen made-up students, each with one known mistake, play through the coach's own matcher and
verdict. The lab prints how often the coach tells them the truth, then plays whole lessons and
counts repeated sentences and waiting. Free, about 2 seconds, no key or browser.

```bash
BENCH_REPO=$PWD node --no-warnings --experimental-transform-types \
  --import ./scripts/bass-bench/register.mjs scripts/coach-lab/run.mjs
```

**To play with it yourself**, open `/coach/lab` (`npm run dev`, or any Vercel preview; the live site
hides it). Pick a student or drag the notes, and the verdict changes as you go. "Copy this take"
puts it on the clipboard as text, to paste to whoever fixes it. The page and the script share their students
(`features/coach/data/labStudents.ts`). The page plays fewer takes, so its numbers differ by a few points.

Run it before and after changing `match.ts`, `takeSummary.ts` or the tempo rules. Tune on the
plain run. Add `--final` (other exercises, tempos and dice) once, at the end: if only the plain
run got better, the change fits the lab and not the player. To score another checkout, point
`BENCH_REPO` at it.

- **fair**: the verdict was one that is true for this student.
- **blamed**: every note was right, and the coach said otherwise (wrong, missed, extra, stopped).
- **slowed**: every note was right, and the tempo went down.

**What it can't tell you:** the notes are made up, so nothing here tests the sound, the mic, Claude's
words or how a lesson feels. "ALL" depends on which students are in the list, so compare it
only with itself. Which verdicts are fair is our choice (`want`): 30 ms of wobble should be
"clean" for a beginner. How steady a real beginner is, only recordings can say.

## Where it stood on 24 Dec

| | Tuning set | Final set |
| --- | --- | --- |
| Fair, all students | 75% (69% before that day's fixes) | 71% |
| Right notes, told otherwise | 28% | 32% |
| Right notes, slowed down | 17% | 17% |
| Holds one note a beat too long: fair | 10% | 3% |
| Comes in a beat late: fair | 6% | 0% |
| Ordinary beginner: clean | 67% | 60% |
| Shaky beginner: the same sentence again | 5.2 of 9 | 6.0 of 9 |
| Waiting per take, against playing | 9 to 15 s, against 3 to 6 s | 10 to 16 s, against 5 to 8 s |

Waiting is speaking, the 1.5 s pause and the count-in. Claude's thinking time comes on top.
