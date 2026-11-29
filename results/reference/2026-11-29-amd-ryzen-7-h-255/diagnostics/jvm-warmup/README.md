# Diagnostic: the JVM's warm-up step

A separate experiment on the AMD machine after its five main passes, on the same VM with the same images.
It is not part of the main data: its numbers are not merged with the passes and do not change any
published result. It looks at what happens inside the JVM when Java and Kotlin gain throughput in one step
during the warm-up.

**Result in short.** In each of the 12 logged sessions the step came right after the JVM's first full
garbage collection under load; in each of the 12 control sessions, which wrote no JVM log, it came right
after the container's memory rose by 61–68 MiB at the same point. Until that collection the Serial
collector's young generation kept its start-up size of about 10–12 MiB and collected 110–226 times per
second of load; the collection enlarged it to 76.8 MiB (and the heap to its maximum), and young collections
fell to 18–35 a second. It came after about the same number of requests at 1 and 2 vCPUs (Kotlin
0.77–0.82 million, Java 0.82–0.86 million, nearly all of them calculations), so a slower machine or CPU
limit reaches it later. The time in GC pauses accounts for 45–73% of the gain in a session (median 57–63%
per group); the rest is not accounted for by the measured pauses. No burst of JIT compilations or
deoptimizations and no change in the number of threads coincided with the step. The logs did not change the
behaviour: the control sessions took the step at the same point. These are coincidences in time and an
accounting of pause time; no run changed the young generation's size to test the cause.

## Results

Every number below is in [`data/summary.md`](data/summary.md), generated from the data in this directory.
Rates and shares are per second of load: the 0.5 s gaps between phases are left out.

### Measured

1. **The logs cost little.** Logged against control (median of three passes): the last three windows
   −1.3% to +1.5%, the measured calculation −1.5% to +0.4%, `GET` −3.9% to +2.0%, the p99 at the fixed rate
   −1.4% to +2.5%. The warm-up curves of both variants have the same shape and the step in the same
   window.
2. **The step happened in every session.** The step (the largest rise between windows after the initial
   ramp) was +6% to +18%: into windows 8 (Kotlin) and 9 (Java) at 1 vCPU and windows 3–4 at 2 vCPUs.
   - In the 12 logged sessions it fell into the window right after the first full collection under load,
     or into the same window when that collection came early in it.
   - In the 12 control sessions, where no collection is visible, the container's memory rose by 61–68 MiB
     within three seconds, after the same number of requests as the full collection in the logged
     sessions, and the step followed in the same way.
3. **One full collection, always the same** (logged sessions). Each had exactly one full collection after
   the load began, caused by an allocation failure; afterwards the heap was 247 MiB (the maximum is 256 MiB,
   a quarter of the 1 GiB limit) and the young generation 76.8 MiB. The pause lasted 44–66 ms.
4. **It comes after an amount of calculation work, not after a fixed time.** The full collection came after
   774,000–822,000 requests for Kotlin and 818,000–863,000 for Java, counting from the first request of the
   load, at both CPU limits; all but about 5,000 of them (the `GET` requests of the mixed load) were
   calculations. In time that was 54–58 s after the load began at 2 vCPUs and 100–113 s at 1 vCPU, where the
   throughput is about half as high.
5. **Before and after** (logged sessions). Until that collection the young generation stayed at its size
   after start-up (9.6–11.8 MiB) while the heap's capacity grew by about 20 MiB per window at 1 vCPU (the
   old generation filling). Across the first full collection (the last whole window before it against the
   first whole window after it; median of three passes, and the range of the sessions for the last row):

   | | Kotlin, 2 vCPUs | Kotlin, 1 vCPU | Java, 2 vCPUs | Java, 1 vCPU |
   | --- | ---: | ---: | ---: | ---: |
   | Throughput, after / before | 1.253 | 1.121 | 1.192 | 1.098 |
   | Young collections per second | 219 → 34 | 123 → 19 | 191 → 32 | 110 → 18 |
   | Share of time in GC pauses | 15.0% → 3.0% | 8.4% → 1.6% | 12.8% → 2.7% | 7.0% → 1.4% |
   | Throughput expected from the pauses alone | 1.142 | 1.075 | 1.117 | 1.060 |
   | Share of the gain the pauses account for | 57% (45–58%) | 62% (53–73%) | 59% (55–61%) | 63% (58–66%) |

   The time the JVM needed to bring all threads to a safepoint fell from 0.6–1.1% to 0.05–0.2% of the
   time, which accounts for less than one percentage point more.
6. **The JIT compiler had done most of its work earlier.** C2 compiled 502–760 methods during start-up and
   749–1,193 during the 30 s of mixed load; at 1 vCPU another 296–336 in the first window, whose throughput
   was 44–45% of the plateau, while the compiler shared the only vCPU with the requests. From the third
   window on, no window of any session had more than 40 C2 compilations (the median per window was 0–21), and
   the windows around the step had 0–4 deoptimization traps, like their neighbours. Compilation counts are
   not compilation times; the logs do not show how long each compilation took.
7. **The threads did not change:** 53–55 tasks in the container from the first window to the end.
8. **The p99 at the fixed rate at 1 vCPU was low.** In this diagnostic the fixed-rate phase came after the
   full collection, and Java's and Kotlin's p99 at 1,000 requests per second (1 vCPU) was 0.37–0.38 ms,
   against 0.86–0.94 ms in the main passes on this machine, where that phase came before it.
9. **Main passes, both machines** (tables at the end of [`data/summary.md`](data/summary.md)): in every
   session with a visible step, the container's highest memory sample rose by 62–88 MiB in the window of the
   step or the one before it (Apple at 1 vCPU, AMD at 2 vCPUs: 20 of 20 sessions). On AMD at 1 vCPU, where
   Kotlin's measured phase drifted by +7% to +11% and Java's by +1.5% to +2.9%, the memory rose (by
   61–86 MiB) during the measured calculation phase in all ten sessions, not during the earlier `GET`
   phase. On Apple at 2 vCPUs no window shows such a rise: the memory was already at its final level in the
   first window.
10. **Main passes on AMD at 1 vCPU, before the measured calculation** (from the k6 counts): 1.28–1.35 million
    requests in all, of which 0.69–0.77 million calculations, if the mixed load served as many as in this
    diagnostic (82,000–96,000). So the `GET` phase (0.56–0.60 million requests) did not bring the collection
    forward, while the count of calculations fits the threshold above. On that count, Kotlin reached its
    threshold 3–7 s and Java 14–16 s into the 20 s measured phase.

### Interpretation

- **The step coincides with the enlargement of the young generation.** In all 12 logged sessions the step
  followed the first full collection under load, which enlarged the young generation from about 11 to
  77 MiB; the control sessions and the main passes of both machines show the same coincidence with the
  rise of memory wherever the step was visible. With the small young generation the collector ran 110–226
  times a second, with the large one six times less often. The most likely reading is that the less
  frequent collection is what raises the throughput, but it is a reading of coincidences and of an
  accounting that explains only about 60% of the gain: the same full collection also grew the heap to its
  maximum and compacted the old generation, and these effects were not separated. A run with a fixed young
  generation from the start (for example `-Xmn`) or a larger initial heap, which should remove the step if
  this reading is right, was not made.
- **Why the time differs between machines and CPU limits:** the collection comes after about the same
  number of calculations (item 4), so it comes later where the throughput is lower: at 1 vCPU later than at
  2, on AMD later than on Apple. On Apple at 2 vCPUs it came before the first window, so no such step was
  visible there; on AMD at 1 vCPU it came after the 90 s warm-up of the main protocol, during the measured
  calculation. Item 10 estimates when: early in the phase for Kotlin, which would put about two thirds or
  more of its measured phase after the step (observed drift +7% to +11%), and in its last third for Java,
  which would put only a small part of it after the step (observed +1.5% to +2.9%). The estimate rests on
  two assumptions: the same threshold as in this diagnostic, and as many requests in the mixed load.
- **The JVM's high p99 at 1 vCPU on AMD** fits the same picture: in the main passes the fixed-rate phase ran
  while the young generation was still small, and frequent pauses delay some requests. The diagnostic did
  not measure a fixed-rate phase before the enlargement, so this was not tested directly.
- **Why the young generation stays small:** under a 1 GiB limit the JVM picks the Serial collector and
  starts with a heap of 1/64 of the memory (16 MiB); during start-up its young generation settles at about
  10–12 MiB. In these logs the young generation kept that size, while the old generation grew, until the
  first full collection under load. These are the JVM's defaults, which the study keeps for every runtime.

### Not explained

- **About 40% of the gain** (27–55% in a session) is not accounted for by the pause times and safepoint
  times in the logs. Candidates, none measured: the other effects of the full collection (a compacted old
  generation, a larger heap), the cost to the application of collecting a hundred or more times a second
  (caches, promotion of short-lived objects into the old generation), or work the logs do not show.
- **The small rise on Apple at 2 vCPUs** (+4% to +9% into the second window) is not this mechanism: the
  memory did not rise at that point. No logs were taken on Apple.
- **Drops below the plateau at 2 vCPUs.** In this diagnostic two of the twelve 2-vCPU sessions had a
  measured calculation more than 5% below their last windows (Kotlin control in pass 2, −6.9%; Java logged
  in pass 3, −5.9%), as Kotlin had in three main passes. In the logged one, that phase had no full
  collection, the same pause share as the windows before it, no burst of compilations or deoptimizations
  and the same number of threads; the JVM used about the same CPU but needed about 8% more of it per
  request. In the main passes the low Kotlin phases came with 4–7% more CPU time per request and, in pass 1,
  with less CPU used (1.73 of 2 cores against 1.83–1.93 in the windows before). The logs do not explain
  either symptom.

## What it means for the published results

- The main results stay as published: the diagnostic does not replace any value, and the protocol's
  flags stand.
- **AMD, 1 vCPU, Java and Kotlin:** the fixed-rate phase and the `GET` phase were measured before the
  enlargement, and the calculation phase while it happened: early in the phase for Kotlin, late for Java.
  The sessions of this diagnostic, on the same machine with the same images, measured these values after the
  enlargement: `GET` 7–9% higher than the main passes (Kotlin 41,151–41,235 against 38,524 requests per
  second; Java 42,218–42,315 against 38,922), Java's calculation about 7% higher (12,023–12,076 against
  11,195) and Kotlin's 1–2% higher (12,865–12,907 against 12,691), while their windows before the step
  matched the main passes within 2%. These main-pass values therefore describe the JVM partly or wholly
  before the enlargement, unlike on Apple, where it came within the warm-up; comparisons of Java and Kotlin
  at 1 vCPU on AMD, and of these values between the machines, carry that difference. The diagnostic's
  values are not merged with the main passes.
- **The protocol's drift flag** (±5%) did not catch Java at 1 vCPU on AMD (+1.5% to +2.9%), whose measured
  phase was mostly before the enlargement: an unflagged measured phase is not proof of a steady state.
- A warm-up of a fixed time does not put every JVM in the same state on every machine: what decides is the
  amount of work. A protocol that wants the JVM after its first full collection could warm up until a fixed
  number of calculations, or check the heap's size before measuring.

## The question

In the main passes, Java's and Kotlin's calculation throughput rose in one step from one 10 s window to
the next and then stayed level: by 6–10% into window 4 on Apple at 1 vCPU and by 8–21% into window 3 or 4 on
AMD at 2 vCPUs (largest rise after the initial ramp, per pass). Within a machine and CPU limit the step fell
into the same window in nearly every pass, but into different windows on the two machines; on the AMD
machine at 1 vCPU, Kotlin had not taken the step after the 90 s warm-up, so its measured phase was 7–11%
above its last windows in every pass (drift flags). At 2 vCPUs on AMD, Kotlin's measured phase was 6–12% below its own plateau in
three passes. Which runtime events coincide with these changes?

## Set-up

[`jvm-warmup.mjs`](jvm-warmup.mjs), driven by [`run.sh`](run.sh) on the AMD VM (as root, in tmux), uses the
runner's own modules: the same k6 script and image, CPU pinning (backend on vCPUs 2–3 or 2, k6 on 4–11),
1 GiB limit, cgroup slice, quiet-machine check, the oracle check of all 16 request bodies and the byte-for-byte
check of every response.

- **Sessions:** Kotlin and Java, each at 2 vCPUs and then at 1 vCPU, in a fresh container.
- **Longer warm-up:** 30 s of mixed load, then **21 windows of 10 s** of calculations (240 s of load instead
  of 90 s), then the measured phases of the main protocol (the fixed rate for 30 s, `GET` for 15 s, the
  calculation for 20 s). Phases are 0.5 s apart.
- **Logged and control:** every session ran twice, in separate containers:
  - *logged*: `JAVA_TOOL_OPTIONS` (the images are unchanged) adds unified JVM logs to files in a
    bind-mounted directory: `gc*` at info (every collection, its cause, pause and the generations' sizes),
    `safepoint` (time to reach and time at every safepoint) and `os+thread` (thread starts) at info, and
    `jit+compilation` and `deoptimization` at debug (every compilation with its tier, every method made not
    entrant, every deoptimization trap); exact options in [`data/meta.json`](data/meta.json);
  - *control*: the same container, the same bind mount, no `JAVA_TOOL_OPTIONS`.
- **Passes:** three, with the order of logged and control alternating ([`data/meta.json`](data/meta.json) has
  the plan): 24 sessions in all.
- **Recorded besides k6:** once a second from the Docker API, the container's CPU time, memory
  (`memory.current`, `inactive_file`, `anon`, `file`) and number of tasks (threads); the container's own
  output; the start time of every k6 phase, so the JVM's log times (UTC, milliseconds) can be placed in the
  windows.
- **Background:** the same system timers as in the main run were stopped and started again afterwards; the
  host monitor recorded the activity outside the benchmark ([`data/host-activity.tsv`](data/host-activity.tsv)).

## Analysis

[`analyze.mjs`](analyze.mjs) reads the sessions and logs and writes [`data/summary.md`](data/summary.md) (the
tables quoted here), [`data/windows.csv`](data/windows.csv) (one row per session and interval, with every
count) and [`data/analysis.json`](data/analysis.json):

```bash
node results/reference/2026-11-29-amd-ryzen-7-h-255/diagnostics/jvm-warmup/analyze.mjs \
  results/reference/2026-11-29-amd-ryzen-7-h-255/diagnostics/jvm-warmup/data \
  results/reference/2026-11-29-amd-ryzen-7-h-255 results/reference/2026-11-29-apple-m4-max
```

The last two arguments add the tables of the main passes of each machine.

- **Per interval** (start-up, then the load window of the mixed load, of every window and of every measured
  phase):
  requests per second; young and full collections and the time spent in their pauses; the young
  generation's and the heap's capacity after the last collection; safepoints (time with all threads
  stopped, time to reach them); C1 and C2 compilations, methods made not entrant, deoptimization traps;
  threads; CPU.
- **The step:** the largest rise between two consecutive windows once the curve has left its initial ramp
  (the earlier window at 80% or more of the plateau, the median of the last three windows).
- **Full collections after the load began**, with the number of requests served before each (from the k6
  counts), and **the largest rise of the container's memory** within three seconds, which is visible in the
  control runs too.
- **A test of one explanation:** if only the time spent in GC pauses changed, the throughput would change by
  (1 − pause share after) / (1 − pause share before); this is compared with the observed change across the
  first full collection, per session. It assumes that every request stops during a pause (true for the
  Serial collector) and nothing else changes; a share near 100% would support the explanation, a lower one
  leaves the rest open.
- **The cost of the logs:** logged against control, the median of the three passes.

The 10 s windows limit the time resolution: an event inside a window shows as a partial change of that
window.
