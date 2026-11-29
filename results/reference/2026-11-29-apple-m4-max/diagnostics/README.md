# Diagnostic: the memory metric and the page cache

A check made **after** the five passes, on the same host and images, about one minute long. It is not
part of the measurements; it tests one explanation of a pattern found in them.

## The pattern in the passes

The memory metric is the container's cgroup memory usage minus inactive file-backed page cache, as
`docker stats` shows it. In the passes, idle memory at 2 vCPUs was often much higher than at 1 vCPU for the
same image (`.NET` 91–92 against 22–23 MiB, PHP 163–167 against 64–67 MiB, Python 112–116 against
65–66 MiB in every pass), while the 1-vCPU values hardly varied between passes. Two observations point to
the page cache rather than to the CPU limit:

- Each 1-vCPU session ran right after the same image's 2-vCPU session. File-backed pages are charged to
  the cgroup of the container that first reads them into the page cache, so the 1-vCPU session found the
  image's files already cached and was not charged for them.
- In pass 1, the three backends whose images had been read by a short test run a few minutes earlier
  (Go, Kotlin, Rust) had low idle memory at 2 vCPUs (7, 162, 2 MiB); the five others had high values. In
  later passes the same images had high or low values at 2 vCPUs depending on the pass (for example Java
  200–234 MiB in passes 1–3, 134–147 MiB in passes 4–5), while their 1-vCPU values stayed level.

## The check

[`memory-page-cache.sh`](memory-page-cache.sh) starts the same production image three times in a row,
with the images already in the page cache: 2 vCPUs, then 1 vCPU, then 2 vCPUs again, each time after one
`GET` and one `POST`, and prints the metric with its parts from the Docker API (MiB):

| Image | Run | vCPUs | Metric | Anonymous | File-backed |
| --- | --- | ---: | ---: | ---: | ---: |
| Python | a | 2 | 65.1 | 60.9 | 0.0 |
| Python | b | 1 | 64.9 | 60.9 | 0.0 |
| Python | c | 2 | 65.4 | 61.2 | 0.0 |
| .NET | a | 2 | 24.3 | 10.1 | 11.0 |
| .NET | b | 1 | 22.6 | 9.1 | 10.3 |
| .NET | c | 2 | 24.1 | 10.1 | 11.0 |
| PHP | a | 2 | 69.8 | 44.0 | 21.5 |
| PHP | b | 1 | 63.9 | 39.0 | 21.5 |
| PHP | c | 2 | 71.1 | 46.1 | 21.5 |
| Go | a | 2 | 8.7 | 6.4 | 0.0 |
| Go | b | 1 | 6.7 | 4.4 | 0.0 |
| Go | c | 2 | 6.5 | 4.4 | 0.0 |

"File-backed" is the `file` counter of `memory.stat`, which also counts shared memory. In this check
`active_file` and `inactive_file` were zero for all four images, so the 10–11 MiB of .NET and 21.5 MiB of
PHP were not cached files of the image; most likely they are shared memory (.NET can map its generated code
twice through shared memory, and PHP keeps OPcache in shared memory). With the files cached, the 2-vCPU values were close to the 1-vCPU values of the
passes, not to their 2-vCPU values. The high 2-vCPU values are therefore not explained by the CPU limit. Reading the image's
files into the page cache is the most likely explanation; it fits both observations above, but the passes
did not record the anonymous and file-backed parts, so it is not proven for them.

## Consequences for the published results

- Memory is compared between stacks with the 1-vCPU values, whose cache state was the same for every
  backend and pass. The 2-vCPU values are published as measured, with this note.
- The 2-vCPU cold starts of NestJS, .NET, PHP and Python were slower than their 1-vCPU cold starts. This
  is consistent with the same cause (reading the files from disk), but was not tested.
- The runner now also records the anonymous and file-backed parts of idle memory (`idleAnonBytes`,
  `idleFileBytes`), so future runs can tell them apart.
