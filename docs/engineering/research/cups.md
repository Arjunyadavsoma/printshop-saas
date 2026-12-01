# CUPS — Scheduler & Job-Lifecycle Architecture Research (Task 1-c)
- Repository: https://github.com/OpenPrinting/cups
- License: Apache-2.0 (+NOTICE) verified at HEAD cb30cf8 (`LICENSE` = Apache 2.0 text; `NOTICE` = OpenPrinting/Apple/ESP copyright). No COPYING-GPL files at this HEAD — whole tree is Apache-2.0.
- Inspected: depth-1 clone at `/home/z/research/repos/reference/cups` (HEAD `cb30cf8fb93eb153fcde1e271c7091a2f1dac7e6`, 2026-12-01)
- Method: primary evidence read directly from C sources; docs (man pages / openprinting.github.io) used only for cross-checking.

---

## 1. Source files inspected

| File | Lines | Role | Key symbols |
|---|---|---|---|
| `scheduler/main.c` | 2,109 | cupsd entry point, main event loop, SIGCHLD reaper, shutdown | `main()`, `process_children()`, `select_timeout()`, `sigchld_handler` |
| `scheduler/job.c` | 5,749 | Job queue, state machine, retry, filter/backend spawn, persistence | `cupsdCheckJobs()`, `cupsdSetJobState()`, `finalize_job()`, `update_job()`, `start_job()`, `stop_job()`, `cupsdContinueJob()`, `cupsdLoadAllJobs()`, `cupsdLoadJob()`, `load_request_root()` |
| `scheduler/job.h` | 176 | `cupsd_job_s` struct, tuning globals | `JobRetryLimit` (5), `JobRetryInterval` (300s), `JobKillDelay` (300s), `MaxJobTime` (3h) |
| `scheduler/printers.c` | 5,584 | Printer state tracking, reasons, stop/start | `cupsdSetPrinterState()`, `cupsdSetPrinterReasons()`, `cupsdStopPrinter()` |
| `scheduler/ipp.c` | 11,746 | IPP operation handlers: submission, cancel, hold/release, stop/start | `add_job()`, `cancel_job()`, `hold_job()`, `release_job()`, `start_printer()`, `stop_printer()`, `cupsdTimeoutJob()` |
| `scheduler/process.c` | 889 | Child-process spawn/kill, sandbox profiles | `cupsdStartProcess()`, `cupsdEndProcess()`, `cupsdFinishProcess()` |
| `scheduler/cups-exec.c` | 201 | setuid/setgid/sandbox helper exec'd before every filter/backend | `main()` |
| `scheduler/conf.c` | 4,700 | Directive parsing incl. `JobRetryLimit`, `MaxJobTime`, defaults | conf-tables at lines 92–110, defaults at 793–844 |
| `scheduler/server.c` | 195 | `cupsdStartServer()` / `cupsdStopServer()` | shutdown flushing |
| `cups/ipp.h` | 671 | IPP enums: job + printer states | `ipp_jstate_t`, `ipp_pstate_t` |
| `cups/backend.h` | 50 | Backend exit-code contract | `CUPS_BACKEND_OK…CUPS_BACKEND_RETRY_CURRENT` |

---

## 2. Answers to the 10 questions (with file:function citations)

### Q1. Scheduler core — main loop and state movement

The main loop is in **`scheduler/main.c: main()`**, `while (!stop_scheduler)` (line ~690). It is a **single-threaded select() event loop** (`cupsdDoSelect(timeout)`), not a thread pool. Each pass:
- `process_children()` when SIGCHLD set `dead_children` (main.c:696–697, `process_children()` at main.c:1348);
- `cupsdCleanJobs()` when `JobHistoryUpdate` fires (main.c:982);
- **`cupsdCheckJobs()` every ≥10 s** ("Update any pending multi-file documents", main.c:989–993) and immediately after events;
- client-connection processing via `cupsdReadClient()`.

`select_timeout()` (main.c:1593) shortens the poll timeout to the earliest of: `job->cancel_time` ("cancel stuck jobs"), `job->kill_time` ("kill unresponsive jobs"), `job->hold_until` ("release held jobs"), or now+10 when a PENDING job exists ("start pending jobs") — i.e. **the loop wakes precisely for job timers**.

**All job-state movement funnels through one function: `cupsdSetJobState()` (scheduler/job.c:2556)**. It (a) stops processes if leaving PROCESSING, (b) writes the new state into the IPP `job-state` attribute, (c) moves the job between the `Jobs` / `ActiveJobs` / `PrintingJobs` arrays, (d) sets `time-at-processing` / `time-at-completed`, (e) emits job-state events, and (f) marks the job dirty for disk persistence. The job-state enum is `ipp_jstate_t` in **`cups/ipp.h:172–181`** (IPP values 3–9):

```c
typedef enum ipp_jstate_e               // Job states
{
  IPP_JSTATE_PENDING = 3,               // Job is waiting to be printed
  IPP_JSTATE_HELD,                      // Job is held for printing
  IPP_JSTATE_PROCESSING,                // Job is currently printing
  IPP_JSTATE_STOPPED,                   // Job has been stopped
  IPP_JSTATE_CANCELED,                  // Job has been canceled
  IPP_JSTATE_ABORTED,                   // Job has aborted due to error
  IPP_JSTATE_COMPLETED                  // Job has completed successfully
} ipp_jstate_t;
```

Transition triggers (all call `cupsdSetJobState` unless noted): submission (`add_job()` ipp.c:1888–1957), scheduler scan (`cupsdCheckJobs()` job.c:217), backend exit classification (`finalize_job()` job.c:3122), user ops (`cancel_job()`, `hold_job()`, `release_job()`, `cupsdRestartJob()`), admin ops (`cupsdStopAllJobs()`, `cupsdStopPrinter()`), timers (`kill_time`/`cancel_time` in `cupsdCheckJobs`), and restart recovery (`cupsdLoadJob()`).

### Q2. Job lifecycle — pending → processing → terminal

- **PENDING on submit**: `add_job()` (ipp.c:1951–1957) sets initial state PENDING ("none" reason), or HELD if `job-hold-until` specified, printer is `holding_new_jobs`, Create-Job pending files (`MultipleOperationTimeout`), or a PIN (15 s).
- **PENDING → PROCESSING**: `cupsdCheckJobs()` finds an idle printer and calls `start_job()` (job.c:4921), which sets `IPP_JSTATE_PROCESSING` + printer `IPP_PSTATE_PROCESSING`, binds `job->printer = printer; printer->job = job;` (job.c:4976–4977), arms `cancel_time = now + MaxJobTime` (default 3 h, job.c:4981–4982) and calls `cupsdContinueJob()` to spawn processes.
- **PROCESSING → COMPLETED**: when all filters and the backend have exited and EOF is seen on the status pipe, `update_job()` (job.c:5201, end-of-job block at 5593–5634) calls `finalize_job(job, 1)`. `finalize_job()` maps `job->status == 0` (backend exited 0) → `IPP_JSTATE_COMPLETED`, reason `job-completed-successfully` (job.c:3214–3223).
- **PROCESSING → STOPPED/ABORTED/CANCELED/HELD/PENDING**: `finalize_job()`'s exit-code switch (job.c:3242–3605), detailed in Q6.
- **On filter/backend failure**: classification happens in two places: `process_children()` (main.c:1400–1461) records raw wait-status into `job->status` (positive = filter, **negative = backend**), preferring crashes (WIFSIGNALED) and backend status over filter status; `finalize_job()` then interprets it. Retry is **policy-driven** (`printer-error-policy`: `retry-job`, `retry-current-job`, `abort-job`, `stop-printer`, default) with hard limits `JobRetryLimit` (default **5**) and `JobRetryInterval` (default **300 s**) — job.h:133–135, conf.c:793–795. The IPP attribute `job-retryable` does **not** exist in this codebase (grep: 0 hits) — retryability is decided by the *backend exit code* plus *error policy*, not a job attribute.

### Q3. Queue handling & job assignment

`cupsdCheckJobs()` (job.c:217–422) is the dispatcher. Ordering: `ActiveJobs` array is sorted by `compare_active_jobs()` = **priority desc, then job-id asc** (job.c:2928–2943) → FIFO within priority. For each PENDING job with no printer assigned:

```c
if (job->state_value == IPP_JSTATE_PENDING && !NeedReload &&
    (!Sleeping || ACPower) && !DoingShutdown && !job->printer) { ... }
...
if (!printer->job && printer->state == IPP_PSTATE_IDLE)
{
  cupsArraySave(ActiveJobs);
  start_job(job, printer);          // job.c:409-418
  cupsArrayRestore(ActiveJobs);
}
```

**What prevents double assignment:** (1) jobs only start when `!job->printer` (job has no owner), (2) a printer only takes a job when `!printer->job` (printer has exactly **one** job slot — strict serial printing per device), (3) the binding `job->printer = printer; printer->job = job;` is atomic within the single-threaded loop. This single-slot-per-printer invariant is the queue-level mutex; `cupsdFindAvailablePrinter()` picks an idle member for printer *classes* (job.c:372). Destination selection at submit time is by target printer/class URI (`cupsdValidateDest`), *not* scheduler choice; the scheduler only re-picks within a class.

### Q4. Printer status tracking

`ipp_pstate_t` (cups/ipp.h:319–321): `IPP_PSTATE_IDLE=3`, `PROCESSING`, `STOPPED`. Updates flow through **`cupsdSetPrinterState()`** (printers.c:2749): sets `p->state`, adds/removes the `paused` printer-state-reason, fires `CUPSD_EVENT_PRINTER_STOPPED`/`PRINTER_STATE` events, and rewrites the `printer-stopped` job-state-reason on all PENDING jobs for that printer (printers.c:2800–2806). A queue STOPS when: admin Pause-Printer (`stop_printer()` ipp.c:11300 → `cupsdStopPrinter()`); a backend exits `CUPS_BACKEND_STOP` (finalize_job job.c:3470–3497); backend FAILED under the default error policy while PROCESSING (job.c:3383–3397); a filter emits `STATE: paused` (update_job job.c:5328–5332). `cupsdStopPrinter()` also requeues the in-flight job: `cupsdSetJobState(p->job, IPP_JSTATE_PENDING, … "Job stopped due to printer being paused.")` (printers.c:2845–2847). **Effects of printer-state=stopped:** `cupsdCheckJobs` skips start (requires `IPP_PSTATE_IDLE`); pending jobs get reason `printer-stopped`; class routing treats a stopped class as unavailable (job.c:367–368). Filters can also stream rich reasons (`+marker-low`, `-connecting-to-device`, …) via `cupsdSetPrinterReasons()` (printers.c:2610).

### Q5. Backend execution & isolation

Exec chain: `cupsd` → (`cups-exec`) → filters → (`cups-exec`) → backend. `cupsdContinueJob()` (job.c:492) resolves the filter chain via `mimeFilter2()` (job.c:614), builds argv (`printer, job-id, user, title, copies, options, filename`) and env (`DEVICE_URI`, `PRINTER`, `CONTENT_TYPE`, `AUTH_INFO_REQUIRED`, …), chains filters with pipes (job.c:1128–1239), then spawns the backend `$ServerBin/backend/<scheme>` with `argv[0] = sanitized device URI` (job.c:1248–1288):

```c
snprintf(command, sizeof(command), "%s/backend/%s", ServerBin, scheme);
...
pid = cupsdStartProcess(command, argv, envp, ..., backroot,
                        job->bprofile, job, &(job->backend));
```

`cupsdStartProcess()` (process.c:458) wraps everything in `cups-exec [-g gid] [-n nice] [-u uid] profile cmd argv…` when a profile exists, uses `posix_spawn` with `POSIX_SPAWN_SETPGROUP` (own process group so `kill(-pid)` hits the whole tree), wires stdin/stdout/stderr (errfd = status pipe), backchannel fd 3 and side-channel fd 4. **Isolation:** filters run as the unprivileged `User`/`RunUser` uid; a backend runs as root only if cupsd is root and the binary is not group/world-writable (`backroot`, job.c:1260–1265); on macOS every child gets a per-job `sandbox_init` profile (`cupsdCreateProfile()` process.c:70, `cups-exec.c:147–175`) — job files are the only readable spool entries (process.c:292–299). `_cupsFileCheck` rejects world-writable programs before exec (process.c:512). Backends talk back over: exit code (classification), stderr status pipe (`PAGE:`, `STATE:`, `ATTR:`, `JOBSTATE:` prefixes parsed in `update_job()`), and CUPS back/side channels.

### Q6. Error reporting & classification

Exit codes are a **stable contract** in `cups/backend.h:24–34` (`CUPS_BACKEND_OK=0 … RETRY_CURRENT=7`). The scheduler decodes them in `finalize_job()` (job.c:3242–3580):

```c
exit_code = -job->status;              // backend status stored negated
if (WIFEXITED(exit_code)) exit_code = WEXITSTATUS(exit_code);
else { reasons = "cups-backend-crashed"; exit_code = job->status; }
```

Full table in §4. Additional classification facts from source: `process_children()` ignores SIGTERM/SIGKILL/SIGPIPE statuses (they are the scheduler's own kill signals, main.c:1423–1424, 1539–1550); signal-death (crash) is always logged and preferred over plain exit codes (main.c:1441–1444); filter error (`job->status > 0`) → job STOPPED with reason `cups-filter-crashed` (WIFSIGNALED) or `job-completed-with-errors` (job.c:3582–3605); mid-multi-file backend failure → immediate `IPP_JSTATE_ABORTED` CUPSD_JOB_FORCE "Canceling multi-file job due to backend failure." (main.c:1453–1459). Note exit codes >100 from `cups-exec` mean setup failure (errno+100, cups-exec.c:132/142/188).

### Q7. Job completion evidence

"Completed" = **backend exit status 0** (`job->status == 0`) — job.c:3220–3223 (`if (!job->status) reasons="job-completed-successfully"`). Page count is *not* the completion trigger; it is accounting evidence streamed by filters/backends over the stderr status pipe as `PAGE: <page> <copies>` / `PAGE: total N` lines, parsed in `update_job()` (job.c:5239–5309) into `job-impressions-completed` / `job-media-sheets-completed`; `finalize_job()` writes the final `total %d` to page_log (job.c:3192–3193). The real per-job completion sequence is in `update_job()` job.c:5593–5634: EOF on status pipe AND all filter pids reaped AND backend pid reaped → `finalize_job(job, 1)` → `cupsdSetJobState(...)` → `cupsdSetPrinterState(idle)` → detach `job->printer = NULL; printer->job = NULL;` (job.c:3654–3655) → `cupsdCheckJobs()` to start the next job. There is no dedicated `cupsdFinishJob`; the equivalent is `finalize_job()` + `update_job()`.

### Q8. Retry & cancellation behavior

- **`JobRetryLimit` = 5, `JobRetryInterval` = 300 s** defaults (job.h:133–136; conf.c:793–795, directive table conf.c:92–94). Applied in `finalize_job()` for `CUPS_BACKEND_RETRY` and FAILED+`retry-job`-policy/fax (job.c:3331–3365, 3523–3564): `job->tries++`; if `tries > JobRetryLimit` → **ABORTED** ("Job aborted after %d unsuccessful attempts.", reason `aborted-by-system`) — this is CUPS's dead-letter; else → **HELD** with `hold_until = now + JobRetryInterval` (auto-release by `cupsdCheckJobs` job.c:272–307), reason `resources-are-not-ready`. `JobRetryLimit <= 0` = infinite retries.
- **`CUPS_BACKEND_RETRY_CURRENT`** → PENDING immediately, same printer (job.c:3567–3579).
- **Cancellation paths:** `cancel_job()` (ipp.c:3521–3715) → `cupsdSetJobState(CANCELED, purge?)` after owner validation and terminal-state guard (cannot cancel a CANCELED/ABORTED/COMPLETED job, ipp.c:3673–3697); `cupsdCancelJobs()` bulk (job.c:179); stuck-job auto-cancel via `cancel_time`/`job-cancel-after`/`MaxJobTime` (job.c:254–266); printer-stopped requeue (printers.c:2846); shutdown `cupsdStopAllJobs()` (job.c:2811). Leaving PROCESSING with CUPSD_JOB_DEFAULT → `stop_job()` sends SIGTERM, arms `kill_time = now + JobKillDelay` (300 s) for SIGKILL escalation (job.c:5138–5158); FORCE kills immediately and clears `job->status` so a user kill is never misread as a backend failure (job.c:5160–5167). PENDING/HELD cancels are state changes only; the "processing-to-stop-point" reason marks jobs still draining processes (job.c:2638–2639).

### Q9. Long-running execution & timeouts (watchdogs)

Four layered timers, all evaluated in `cupsdCheckJobs()` / armed by `start_job()` / `stop_job()`, and all surfaced to `select_timeout()`:
1. **`cancel_time`** — stuck-job watchdog: `start_job()` arms `now + MaxJobTime` (default **3 h**, conf.c:844) or `job-cancel-after`; when it fires, `cupsdCheckJobs()` CANCELEDs the job ("Canceling stuck job after %d seconds", job.c:254–266). The backend reason `connecting-to-device` resets/defers it (job.c:5337–5361).
2. **`kill_time`** — unresponsive-child escalation: SIGTERM grace of `JobKillDelay` (default `DEFAULT_TIMEOUT` = 300 s, cupsd.h:80) then `stop_job(FORCE)` → SIGKILL (job.c:241–248).
3. **`hold_until` / `MaxHoldTime`** — held-job release; indefinite holds get auto-cancel timer when `MaxHoldTime > 0` (job.c:2391–2401).
4. **`pending_timeout`** — incomplete job creation (Create-Job without Send-Document) expires via `MultipleOperationTimeout` (job.c:276–307; `cupsdTimeoutJob()` ipp.c:655).
There is **no per-byte or per-page progress watchdog** — activity detection is timer-based only; `job-media-progress` (0–100) is display-only (job.c:5400–5415).

### Q10. Process isolation & crash recovery

- **Startup scan:** `main()` → `cupsdStartServer()` → `cupsdLoadAllJobs()` (job.c:1561): loads `CacheDir/job.cache` if fresh, else **scans the spool dir** `load_request_root()` (job.c:4712) for `c#####` control files (one IPP-serialized attribute set per job, written by `cupsdSaveJob()` job.c:2278–2326, atomic via `.O` backup), and `d#####-NNN` document files. NextJobId = max+1.
- **Processing jobs are demoted, never resumed blind:** on load, `cupsdLoadJob()` (job.c:1928–1932) forces any `IPP_JSTATE_PROCESSING` → `IPP_JSTATE_PENDING` — after a cupsd crash the job is re-run from the first file (page-level resume is *not* attempted). Terminal jobs (≥ CANCELED) go to history; only ≤ STOPPED enter `ActiveJobs` (job.c:4781–4784).
- **Orphaned children:** filters/backends are in their own process groups and die with their pipes (SIGPIPE) or keep running harmlessly; cupsd does not adopt them — the new cupsd instance simply restarts the job. A stale `cupsd` PID is detected via `StateDir/cupsd.pid` parent-death signaling (`service_checkin`); `process_children()` uses `waitpid(-1, …, WNOHANG)`.
- **Clean shutdown:** SIGTERM → `stop_scheduler`; main.c:1145–1150 calls `cupsdFreeAllJobs()` → `cupsdStopAllJobs(CUPSD_JOB_FORCE, 0)` (SIGKILL children) → `cupsdSaveAllJobs()` → delete from memory. State survives in the `c#####` files; on restart everything PENDING resumes automatically (`cupsdCheckJobs()` at main.c:676).

---

## 3. The complete CUPS job state machine (from source)

```mermaid
stateDiagram-v2
    [*] --> PENDING : add_job() ipp.c:1953 (no hold, printer accepting)
    [*] --> HELD : add_job() job-hold-until / holding_new_jobs / Create-Job / PIN (ipp.c:1904-1950)

    PENDING --> PROCESSING : start_job() via cupsdCheckJobs() — printer IDLE & !printer->job (job.c:409-417, 4961)
    HELD --> PENDING : hold_until expired / Release-Job / release_job() (job.c:272-307, ipp.c:9225)
    PENDING --> HELD : Hold-Job / job-hold-until set (ipp.c:8322, 10662)

    PROCESSING --> COMPLETED : finalize_job() backend exit 0 (job.c:3216-3223)
    PROCESSING --> PENDING : backend RETRY_CURRENT; FAILED under class/retry-current-job policy; printer paused mid-job (cupsdStopPrinter); cupsdStopAllJobs; cupsdLoadJob restart demotion (job.c:3574, 3300, 3316; printers.c:2846; job.c:1930)
    PROCESSING --> HELD : backend RETRY (tries++ ≤ JobRetryLimit, hold_until=now+300s); backend AUTH_REQUIRED; backend HOLD; FAILED under retry-job/fax policy (job.c:3356-3361, 3506-3509, 3428-3466)
    PROCESSING --> STOPPED : filter error (job->status > 0); pipe/spawn failures in start_job/cupsdContinueJob (job.c:3590, 5034, 5057, 5086)
    PROCESSING --> ABORTED : tries > JobRetryLimit ("aborted after N attempts"); FAILED under abort-job policy; multi-file backend failure; destination gone; no files (job.c:3344, 3371, main.c:1455, job.c:3382/4941)
    PROCESSING --> CANCELED : Cancel-Job; backend CANCEL; stuck-job timer cancel_time (ipp.c:3703, job.c:3407, job.c:264)

    STOPPED --> PENDING : Restart-Job / cupsdRestartJob() (job.c:2194-2202)
    PENDING --> ABORTED : destination printer/class gone (cupsdCheckJobs, job.c:382)
    HELD --> CANCELED : MaxHoldTime expiry of indefinite hold (job.c:254-266 via cancel_time)

    COMPLETED --> [*]
    CANCELED --> [*] : history expiry cupsdCleanJobs() (job.c:430-484)
    ABORTED --> [*] : history expiry / purge
```

Terminal set (never re-enter the active queue): CANCELED, ABORTED, COMPLETED. PENDING/HELD/STOPPED are "active" (queued); PROCESSING implies a live process tree and printer binding.

---

## 4. Backend exit-code classification table (from `cups/backend.h` + `finalize_job()` job.c:3282–3605)

| Exit | Constant | Meaning | Scheduler action (if job was heading to COMPLETED) | Retryable? |
|---|---|---|---|---|
| 0 | `CUPS_BACKEND_OK` | Job completed | `IPP_JSTATE_COMPLETED`, reason `job-completed-successfully` | n/a (success) |
| 1 | `CUPS_BACKEND_FAILED` (also `default:` and any unknown code) | Generic failure — **error-policy driven** | class queue → PENDING (retry other printer, `resources-are-not-ready`); policy `retry-current-job` → PENDING same printer; policy `retry-job` or fax → `tries++` → HELD for `JobRetryInterval` (300 s) or ABORTED after `JobRetryLimit` (5); policy `abort-job` → ABORTED; **default policy while PROCESSING → job PENDING + printer STOPPED** | Only via policy; bounded by JobRetryLimit |
| 2 | `CUPS_BACKEND_AUTH_REQUIRED` | Needs credentials | `IPP_JSTATE_HELD` (hold `auth-info-required`), reason `cups-held-for-authentication` | By human intervention only |
| 3 | `CUPS_BACKEND_HOLD` | Hold job | `IPP_JSTATE_HELD` indefinitely (`indefinite` hold-until; account-* reasons keep their reason) | Manual release |
| 4 | `CUPS_BACKEND_STOP` | Device/queue broken | **printer → `IPP_PSTATE_STOPPED`**, job → PENDING (`resources-are-not-ready`); ignored if job already CANCELED/ABORTED | No — queue halted |
| 5 | `CUPS_BACKEND_CANCEL` | Job must not print | `IPP_JSTATE_CANCELED`, reason `canceled-at-device` | No (terminal) |
| 6 | `CUPS_BACKEND_RETRY` | Temporary failure | `tries++` → HELD `hold_until = now + JobRetryInterval`; `tries > JobRetryLimit` → ABORTED `aborted-by-system` | **Yes — bounded** (5× / 300 s) |
| 7 | `CUPS_BACKEND_RETRY_CURRENT` | Immediate retry, same printer | `IPP_JSTATE_PENDING` (no delay, no tries increment), reason `none` | **Yes — unbounded** (no counter!) |
| signal | (crash, WIFSIGNALED) | Backend crashed | reason `cups-backend-crashed`; falls into FAILED/default branch → error policy (typically printer STOPPED) | Via policy |
| >100 | `cups-exec` setup errno | setuid/sandbox/exec failed | treated as filter/backend failure → STOPPED/FAILED path | No |

Filter failures (positive `job->status`): exit ≠ 0 → job `IPP_JSTATE_STOPPED`, reason `job-completed-with-errors`; signal death → `cups-filter-crashed` (job.c:3582–3605). Scheduler-initiated SIGTERM/SIGKILL/SIGPIPE are never errors (main.c:1423).

---

## 5. Applicability to Printelyx

### 5.1 State mapping

| CUPS state | SaaS queue state | PrintEXE local status | Notes |
|---|---|---|---|
| PENDING (3) | dispatcher-gated pending list entry | Pending (downloaded/queued in SQLCipher, not yet spooled) | CUPS sorts by priority+id; Printelyx: single FIFO per shop is enough |
| HELD (4) | (new) `retry_wait` / `held` with `available_at` timestamp | Pending with `not_before` | CUPS model: retry backoff = hold with `hold_until`; adoption fills Printelyx's missing retry-wait state |
| PROCESSING (5) | claimed/in-flight (MOBILE lease today; PC needs same) | Printing / Spooling | CUPS guarantees exclusivity via `printer->job` slot + `job->printer` |
| STOPPED (6) | (new) `paused` (job-level, manual restart needed) | Failed-recoverable | CUPS uses STOPPED for filter errors; distinct from ABORTED |
| CANCELED (7) | canceled | Canceled | CUPS refuses cancel of terminal jobs — idempotency guard |
| ABORTED (8) | failed-terminal (dead-letter after max attempts) | Failed | CUPS ABORTED = "system gave up after JobRetryLimit" |
| COMPLETED (9) | completed (receipt accepted) | Printed | Evidence = backend exit 0 + page accounting |
| — (CUPS has none) | **UncertainSpooled** | UncertainSpooled | Genuinely novel in Printelyx; CUPS's nearest analog: backend killed by scheduler (status cleared, job PENDING) — but CUPS *does* blindly requeue; see 5.2 |

Printer states: `IPP_PSTATE_IDLE/PROCESSING/STOPPED` ≙ PrintEXE printer health (online-idle / printing / stopped-unhealthy). `cupsdSetPrinterReasons` keyword lists (`paused`, `marker-low`, `connecting-to-device`, `offline-report`) ≙ structured health reasons worth copying as a reasons array.

### 5.2 Adopt / adapt / reject

| Concern | CUPS mechanism (source) | Recommendation |
|---|---|---|
| **G-3: PC job delivery lacks exclusive claim** | `cupsdCheckJobs()`: start only if `!job->printer && printer->state == IDLE`; bind `printer->job = job` (job.c:353–418, 4976–4977) | **Adopt (adapt)**: express the exclusive slot in PostgreSQL — `UPDATE jobs SET status='claimed', lease_owner=$agent, lease_expires_at=now()+interval WHERE id=$1 AND status='pending'` — a conditional UPDATE is the SQL analog of the single-threaded "slot check". Extend the existing MOBILE lease to PC agents; per-printer serial slot = at most one non-terminal claimed job per shop printer. |
| **G-6: no PC lease/in-progress semantics** | PROCESSING is durable: state persisted to `c#####` on change (`cupsdSetJobState` → dirty), `time-at-processing` recorded; watchdog timers `cancel_time`/`kill_time` bound it | **Adopt**: give PC claims the same lease-renew + expiry the MOBILE path has; server-side `lease_expires_at` reclaims abandoned PROCESSING jobs. CUPS's restart demotion (below) tells you what to do on expiry. |
| **Uncertain outcome (UncertainSpooled)** | CUPS kills unresponsive jobs (SIGTERM→SIGKILL) and **requeues PENDING** (job.c:241–248, 2831) — unsafe for physical media. But: `process_children` clears `job->status` on force-kill so kill ≠ backend failure, and multi-file backend failure is ABORTED, not retried (main.c:1453) | **Adapt**: keep Printelyx's rule (uncertain physical outcome never auto-reprints). CUPS's insight to adopt: *distinguish who killed the job* (scheduler kill vs device-reported failure) — map scheduler/agent-initiated aborts mid-spool to `UncertainSpooled`, device-reported failures to retryable `Failed`. Never map kill-during-processing to retryable. |
| **Max-attempt / dead-letter policy** | `JobRetryLimit=5`, `JobRetryInterval=300s`, `tries++` only on RETRY/FAILED-retry-job; over limit → ABORTED `aborted-by-system` (job.c:3331–3348) | **Adopt directly**: per-job `attempt_count`, max 5, 300 s backoff, then terminal `failed` (dead-letter) with reason; log "Job aborted after N unsuccessful attempts". Caution from source: `RETRY_CURRENT` skips the counter — in Printelyx *every* requeue should increment the counter to avoid an infinite loop. |
| **Hung-job detection** | `MaxJobTime` (3 h) → `cancel_time` → CANCELED; `JobKillDelay` (300 s) SIGTERM→SIGKILL escalation; `job-cancel-after` per-job override; `select_timeout()` wakes for the earliest timer | **Adopt**: two-tier timeout on the SaaS lease — soft (lease expiry → reclaim, e.g. 90–300 s of no renew) and hard (max in-flight time, e.g. 30–60 min for big PDFs) — and a PrintEXE-local watchdog on SumatraPDF/GDI spool calls. Store deadline server-side, like `cancel_time`. |
| **Crash recovery of nonterminal jobs** | On restart, `cupsdLoadJob()` demotes PROCESSING → PENDING and reprints from file 1 (job.c:1928–1932); persistence = per-job control file written on every state change | **Adapt, do NOT copy blindly**: cupsd can safely requeue because re-printing a job it *knows* never reached the device is acceptable in office printing; Printelyx's constraint (physical marketplace, duplicate paper) forbids blind requeue. Adopt the *shape*: durable state written on every transition + startup scan of nonterminal jobs — but on PrintEXE restart, nonterminal jobs must go to `UncertainSpooled` (verify physical result, e.g. page-count/journal audit) rather than auto-requeue. CUPS's "never resume mid-job, restart the unit of work" is right; only the default disposition differs. |
| Exit-code contract | 8-code enum as a *stable interface* between backend and scheduler (backend.h) | **Adopt the pattern**: Printelyx should define its own small, closed enum of PrintEXE receipt outcomes (ok, failed-retryable, failed-terminal, auth-needed, device-stopped, uncertain, canceled-at-device) with a server-side mapping table mirroring §4 — one classifier function, like `finalize_job`. |
| Queue-stop on device failure | `CUPS_BACKEND_STOP` → printer STOPPED + job PENDING (queue halts, later jobs not attempted) | **Adopt**: printer health `stopped` should gate claims for that shop printer; jobs stay pending rather than churning attempts (fail-fast, protects the attempt budget of other jobs). |
| Retry reason taxonomy | job-state-reasons keywords: `resources-are-not-ready`, `aborted-by-system`, `cups-backend-crashed`, `canceled-at-device`, `job-completed-with-errors`, `processing-to-stop-point` | **Adopt (adapt)**: a reasons field on Printelyx jobs/shop-printers makes receipts idempotent-debuggable and mirrors CUPS observability at near-zero cost. |
| Single "finalize" chokepoint | `cupsdSetJobState()` is the only state mutator; `finalize_job()` is the only exit-code interpreter | **Adopt**: one server-side transition function with validation (terminal states are sinks; CUPS even rejects cancel-on-terminal, ipp.c:3673) — this is the "server-side state machine" Printelyx already wants, plus a single classifier for agent receipts. |
| Page/impression accounting | `PAGE:` lines → `job-impressions-completed`, logged `total N` at finalize | **Adapt (optional)**: PrintEXE could report pages printed in receipts as marketplace evidence (billing/reconciliation); not required for the state machine. |

### 5.3 What must be built that CUPS does not have
1. **Distributed exclusivity** — CUPS is one process with in-memory arrays; Printelyx needs row-level conditional updates (or `SELECT … FOR UPDATE SKIP LOCKED`) in PostgreSQL for claim/release/pullback. Same invariant, different mechanism.
2. **UncertainSpooled as a first-class terminal-ish state** with operator resolution path.
3. **Agent-side persistence contract** — CUPS persists in its own spool; Printelyx must treat the PrintEXE SQLCipher queue + SaaS row as a two-phase unit (receipt idempotency already present; add lease idempotency for PC).

---

## 6. What should NOT be copied

- **The whole IPP/HTTP protocol stack** (`cups/ipp.c`, `http.c`, `scheduler/client.c`, `ipp.c` handlers) — Printelyx already has REST/Next.js APIs; IPP wire format adds nothing.
- **Filters, MIME type conversion, drivers, PPDs** (`scheduler/filter.c`, `mime.c`, `filter/*`, `ppdc/*`, raster machinery) — PrintEXE prints PDFs via SumatraPDF; no conversion pipeline needed.
- **Spool directory & file formats** (`RequestRoot` `c#####`/`d#####-NNN`, `job.cache`, `printers.conf`) — PostgreSQL is the store. (The *write-on-every-transition* discipline is worth copying; the file format is not.)
- **Class/queue routing & browsing** (`classes.c`, `dirsvc.c`, DNSSD) — single-shop-printer model has no printer pools.
- **macOS sandbox profiles / `cups-exec` setuid dance** (`HAVE_SANDBOX_H` code in process.c) — PrintEXE is a user-session Windows agent.
- **Signal-based process control** (SIGTERM/SIGKILL escalation, process groups) — no child processes on the SaaS side; on PrintEXE keep OS-level process kill for SumatraPDF only.
- **In-memory array "databases"** (`cups_array_t` of jobs/printers with dirty flags) — replaced by SQL.
- **Banners, quotas, classifications, notifiers, subscriptions, CGI web UI** — out of scope for the marketplace.
- **Unbounded immediate retry (`CUPS_BACKEND_RETRY_CURRENT`)** — design flaw for a paid-print context: no attempt counter; Printelyx must count every attempt.

## 7. Dependencies & complexity (zero new infra)

Everything adopted is **control-flow and schema logic expressible in the existing stack**: PostgreSQL columns (`status`, `attempt_count`, `available_at`, `lease_owner`, `lease_expires_at`, `state_reason`, `printer_health`, `deadline_at`), conditional `UPDATE`s for claims, a Vercel cron / dispatcher tick as the analog of the 10-second `cupsdCheckJobs()` cadence (or fully event-driven on receipts), and a single server-side transition+classification module mirroring `cupsdSetJobState`/`finalize_job` (~300–500 lines including tests). PrintEXE gains a local watchdog timer + nonterminal-job triage on restart. **No new services, queues, or libraries are required.** Estimated complexity: SaaS state-machine refactor = the dominant cost; per-agent changes are small.

## 8. Security implications

- CUPS runs filters as an unprivileged uid and backends as root only when the binary passes permission checks (`_cupsFileCheck`, process.c:512–514) — the Printelyx analog: PC agents must never execute downloaded content themselves beyond the fixed SumatraPDF/GDI path, and **SHA-256 verification before spool (already specified) is the counterpart of CUPS's program-permission checks**.
- Presigned PDF URLs = capability tokens; keep short TTLs (CUPS's `Timeout` on idle clients, main.c:1017–1024, is the same hygiene).
- The claim/release protocol must be **idempotent and owner-checked** like `cancel_job()`'s `validate_user()` + terminal-state guard (ipp.c:3661–3697) — a stale or duplicated receipt must not resurrect or double-transition a job.
- Never trust agent-reported "completed" alone for billing: CUPS trusts backend exit 0, but its backends are locally audited; Printelyx should treat receipts as claims from a semi-trusted edge (validate transitions server-side, log `job-impressions-completed`-style evidence).
- Reason strings from agents flow into user-visible state (CUPS sanitizes PPD keyword values, job.c:5511–5518) — escape/length-limit agent-provided reasons in receipts.
- Lease expiry reclaim must be atomic (conditional UPDATE) or two agents can print the same job — the exact double-print G-3/G-6 exist to prevent.

## 9. License notes

- CUPS at HEAD cb30cf8 is **Apache-2.0** (`LICENSE`; `NOTICE` lists OpenPrinting 2020–2025, Apple 2007–2019, Easy Software Products 1997–2007; MD5 code is the only embedded third-party notice — Aladdin Enterprises — and is irrelevant to scheduler logic).
- This report documents **independent reimplementation of semantics** (state machine, retry policy, exit-code taxonomy) — no CUPS source is copied into Printelyx. Apache-2.0 would even permit code reuse with attribution, but the architecture differences (C/POSIX single daemon vs Next.js+SQL+Win32 agent) make semantic adoption the only realistic path. If any code were ever vendored (e.g., an exit-code constant table), retain the Apache-2.0 NOTICE attribution; the constant *values* (0–7) are an interface specification, not copyrightable expression.
- Recommended citation in Printelyx design docs: "job lifecycle semantics modeled on OpenPrinting CUPS scheduler (Apache-2.0), scheduler/job.c `cupsdSetJobState`/`finalize_job`, backend exit-code contract cups/backend.h."
