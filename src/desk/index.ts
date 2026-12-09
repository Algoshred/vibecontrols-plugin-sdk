/**
 * @vibecontrols/plugin-sdk/desk
 *
 * The agent side of the shared desk contract (BOFF-16556; BotManor spec
 * `10-STEWARDS-TECH-SPEC.md` §7; desk contract v3, fluidgrids-specs
 * `product/specs/rpa/contracts/desk-contract-v3.md`). A desk provider plugin
 * (browser, x11, macOS, Windows) implements {@link DeskBackend} and registers
 * it under the `desk` provider kind. The `vibe-plugin-desk` meta wraps every
 * backend in {@link createDeskGuard}, which enforces the rules every provider
 * must follow, once, instead of in each backend:
 *
 * - fencing: the highest fencing token seen per desk wins; lower ones are
 *   refused with `STALE_FENCING_TOKEN`, and a person taking over raises it;
 * - idempotency: a repeated key returns the stored result and does not act;
 * - workspace folder: `shell`, `read_file` and `write_file` stay inside the
 *   configured folder after symlinks are resolved (`OUTSIDE_WORKSPACE_FOLDER`);
 * - timeouts: an action that overruns returns `TIMEOUT` and its signal aborts;
 * - provenance: every result is `UNTRUSTED`, whatever the backend says;
 * - kill switch and local consent: refused before the backend is called;
 * - routing (v3): an action, target kind or selector platform the backend
 *   does not support is refused `UNSUPPORTED_ON_DESK` before it is called;
 * - version 2 callers: a request without `deskContractVersion: 3` never sees a
 *   v3 error code or `error.detail` (contract section 11).
 *
 * {@link DeskGuard.run} adds the script-level rules of the `run` entry
 * (contract section 7): one fence and one idempotency key per job, one script
 * per session, the pre-flight checks in the contract's order, and every action
 * of the script through the same per-action guard.
 *
 * The vocabulary lives in `@vibecontrols/plugin-sdk/desk-types` (browser-safe)
 * and is re-exported here. It is the same one the BotManor server defines
 * (`src/modules/stewards/desk/`). Keep the two in lockstep; do not add a third
 * vocabulary.
 */
import { promises as fs } from "node:fs";
import path from "node:path";

import type {
  DeskAction,
  DeskActionType,
  DeskCapabilities,
  DeskIndicatorState,
  DeskJobError,
  DeskPickPointResult,
  DeskProviderCapabilities,
  DeskProviderRecordInput,
  DeskRecordingState,
  DeskRunAck,
  DeskRunRequest,
  DeskRunStatus,
  DeskSelectorPlatform,
  DeskSubject,
  DeskTarget,
  DeskTargetKind,
  DeskUserInput,
  DeskViewingState,
  DeskWindowBinding,
} from "../desk-types/types.js";
import {
  type DeskActError,
  type DeskActResult,
  type DeskErrorCode,
  DESK_CONTRACT_VERSION,
  DESK_V2_TARGET_KINDS,
  DESK_V3_LIMITS,
  deskResultFor,
} from "../desk-types/vocabulary.js";

export * from "../desk-types/index.js";

/** What a backend returns. The guard forces `provenance` and fills defaults. */
export type DeskBackendResult = Omit<DeskActResult, "provenance">;

/** Paths a backend receives for file and shell actions, already confined. */
export interface ConfinedPaths {
  /** Absolute, symlink-resolved, inside the workspace folder. */
  path?: string;
  cwd?: string;
}

/** Context passed to {@link DeskBackend.act} by the guard or meta manager. */
export interface DeskActContext {
  deskId: string;
  signal: AbortSignal;
  paths: ConfinedPaths;
  /** Optional desktop window binding verified immediately before typing (P2-17c, contract §7.4). */
  expectedWindow?: DeskWindowBinding;
}

/** Options for {@link DeskBackend.pickPoint} native click interception (BOFF-19528). */
export interface DeskPickPointOptions {
  /**
   * Maximum milliseconds to wait for the person's click before resolving to
   * `null`. Wire `desk.pick` clamps this to `DESK_V3_LIMITS.pickTimeoutMinMs..pickTimeoutMaxMs`
   * (1,000..119,000 ms); provider hooks accept positive finite durations up to
   * `pickTimeoutMaxMs` (so tests may use short timeouts).
   */
  timeoutMs: number;
  /** Optional abort signal to cancel the pick early (kill switch, cancel, stop). */
  signal?: AbortSignal;
}

/** One desk implementation: the browser, x11, macOS or Windows provider. */
export interface DeskBackend {
  /** e.g. "browser", "x11", "macos", "windows". */
  readonly kind: string;
  /** Actions this backend can run. Anything else is refused by the guard. */
  readonly actions: readonly DeskActionType[];
  /**
   * v3: the target kinds and selector platforms this backend resolves, and
   * its actions. A backend without it is a version 2 backend: only `ref`,
   * `point` and `window` targets reach it, and `snapshot` without options.
   */
  capabilities?(): DeskProviderCapabilities;
  /**
   * Run one action. `signal` aborts when the guard's timeout fires. File and
   * shell actions receive the confined paths in `paths`; use those, never the
   * raw `action.path` / `action.cwd`.
   */
  act(action: DeskAction, context: DeskActContext): Promise<DeskBackendResult>;
  /**
   * Optional own-machine hook (BOFF-16567): show or hide the "in control"
   * indicator (`mode` defaults to `"control"`).
   */
  showIndicator?(state: DeskIndicatorState | null): void;
  /**
   * Optional own-machine hook (S-16552a): show or hide the "being viewed"
   * live-view indicator, independent of `showIndicator`.
   */
  showViewing?(state: DeskViewingState | null): void;
  /**
   * Optional own-machine hook (BOFF-19528): show or hide the "being recorded"
   * indicator (e.g. "FluidGrids recording — Stop"), independent of
   * `showIndicator` and `showViewing`.
   */
  showRecording?(state: DeskRecordingState | null): void;
  /**
   * Optional own-machine hook (S-16567): subscribe to coarse local user mouse
   * or keyboard input (never injected/synthetic input). Returns an unsubscribe
   * function.
   */
  onUserInput?(listener: (input: DeskUserInput) => void): () => void;
  /**
   * Optional recorder hook (BOFF-19528): subscribe to detailed local user
   * input (pointer clicks, keys/shortcuts, typed text with OS password-field
   * classification, and foreground window changes), filtering out injected or
   * synthetic events (`LLMHF_INJECTED`, XTEST, CGEventSource). Returns an
   * unsubscribe function.
   */
  onRecordInput?(listener: (event: DeskProviderRecordInput) => void): () => void;
  /**
   * Optional native click picker hook (BOFF-19528): intercept and swallow the
   * person's next mouse click so it does not trigger the target application,
   * returning the screen pixel coordinates (and optional button) or `null` if
   * cancelled or timed out.
   */
  pickPoint?(options: DeskPickPointOptions): Promise<DeskPickPointResult | null>;
}

/** Alias for {@link DeskBackend} used by provider and meta-plugin code. */
export type DeskProvider = DeskBackend;

export interface DeskActRequest {
  deskId: string;
  /** Decimal string on the wire (JSON has no bigint), or a bigint in process. */
  fencingToken: bigint | string;
  idempotencyKey: string;
  timeoutMs: number;
  action: DeskAction;
  /** v3: opt in to the v3 error codes and `error.detail`. Absent: version 2 results. */
  deskContractVersion?: 2 | 3;
}

/** Why a session cannot run a script now (contract section 9). */
export type DeskSessionCheck = { usable: true } | { usable: false; reason: string };

export interface DeskGuardOptions {
  /** The only folder file and shell actions may touch. Must exist. */
  workspaceFolder: string;
  /** Local safety (own machine). Returning false refuses every action. */
  consentGranted?: () => boolean;
  /** Pressed kill switch. Returning true refuses every action. */
  killSwitchEngaged?: () => boolean;
  /** Idempotency entries kept per guard (default 1000). Oldest are dropped first. */
  maxIdempotencyEntries?: number;
  /**
   * `run` only. The machine's local `desk.allow-shell` setting. Absent: off,
   * so a script with shell or file-write steps is refused `SHELL_NOT_ALLOWED`.
   */
  allowShell?: () => boolean;
  /**
   * `run` only. Whether the person at the machine approved this consent
   * subject (contract section 8). Absent: nothing is approved, so every run
   * is refused `CONSENT_REQUIRED`.
   */
  subjectApproved?: (subject: DeskSubject) => boolean;
  /** `run` only. Locked or non-interactive sessions are refused `DESK_UNAVAILABLE`. Absent: usable. */
  sessionCheck?: (deskId: string) => DeskSessionCheck;
  /**
   * `run` only. The desk's capabilities, for the schema hash and the
   * script's requirements. Absent: no schema hash is accepted.
   */
  capabilities?: () => DeskCapabilities;
  /** Milliseconds clock, for durations (default `Date.now`). */
  now?: () => number;
}

/** What a script needs, as the engine computes it from the script (P2-03a). */
export interface DeskRunRequirements {
  actions?: readonly DeskActionType[];
  targetKinds?: readonly DeskTargetKind[];
  selectorPlatforms?: readonly DeskSelectorPlatform[];
  /** The script has shell or file-write steps. */
  needsShell?: boolean;
}

export interface DeskRunStep {
  /** The script step this action belongs to. */
  stepId: string;
  /** This action's timeout; never longer than what is left of the job's. */
  timeoutMs?: number;
}

/** What a script executor gets: the job, its signal and the guarded `act`. */
export interface DeskRunContext {
  readonly request: DeskRunRequest;
  /** Aborts on cancel, the kill switch and the job's deadline. */
  readonly signal: AbortSignal;
  /** The job's current fencing token (it changes when a paused job is resumed). */
  fencingToken(): bigint;
  /** True when the session's fence rose above the job's token: a takeover or pause on input. */
  fenced(): boolean;
  /**
   * The one-time secret reference a `secret_fill` step uses now: the run's
   * `secretRefs` entry for the step, or the fresh one a hand back delivered
   * after a takeover interrupted that step (contract section 10.1).
   * Undefined when the step has none.
   */
  secretRef(stepId: string): string | undefined;
  /** One action through the per-action guard, with the job's token and the run's shell rule. */
  act(action: DeskAction, step: DeskRunStep): Promise<DeskActResult>;
}

export interface DeskRunOutcome {
  status: DeskRunStatus;
  outputs?: Record<string, unknown>;
  error?: DeskJobError;
  failedStep?: string;
  stepCount: number;
}

/** The job's end, as the `finished` event reports it. */
export interface DeskRunResult extends DeskRunOutcome {
  jobId: string;
  durationMs: number;
}

/** Runs one script. Provided by the desk meta with the engine's desk driver (P2-04a). */
export type DeskScriptExecutor = (context: DeskRunContext) => Promise<DeskRunOutcome>;

export interface DeskRunHandle {
  ack: DeskRunAck;
  /** The job's end; null when the run was refused. A replay returns the first job's promise. */
  finished: Promise<DeskRunResult> | null;
}

export interface DeskGuard {
  act(request: DeskActRequest): Promise<DeskActResult>;
  /** A person took over (or the lease moved): every token below `token` is now stale. */
  raiseFence(deskId: string, token: bigint | string): void;
  /** The highest token seen for a desk, or null before the first call. */
  fenceOf(deskId: string): bigint | null;
  /**
   * v3: run a whole script as one job (contract section 7). Answers at once;
   * the job runs on. A repeated idempotency key of an accepted run returns
   * its first answer with `replay: true` and the same `finished`. A refused
   * run is not stored and does not raise the session's fence: a retry with
   * the same key is checked again.
   */
  run(
    request: DeskRunRequest,
    executor: DeskScriptExecutor,
    requirements?: DeskRunRequirements,
  ): Promise<DeskRunHandle>;
  /** v3: stop a job between actions; it finishes `cancelled` within 10 seconds. False when no such job runs. */
  cancel(jobId: string): boolean;
  /**
   * v3: hand a paused job back. `token` must be the session's highest fence
   * and above the job's. `secretRefs` (at most one entry) replaces the spent
   * reference of the interrupted `secret_fill` step (contract section 10.1);
   * it is applied only when the resume is accepted.
   */
  resume(
    jobId: string,
    token: bigint | string,
    secretRefs?: ReadonlyArray<{ stepId: string; ref: string }>,
  ): { ok: true } | { ok: false; error: DeskActError };
  /** v3: the kill switch was pressed. Every running job stops now and finishes `failed` with `KILL_SWITCH`. */
  killRuns(): number;
  /** v3: the job running on a session, or null. */
  runningJob(deskId: string): string | null;
}

const fail = (
  code: DeskErrorCode,
  message: string,
  detail?: Record<string, unknown>,
): DeskActResult => ({
  ok: false,
  provenance: "UNTRUSTED",
  error: detail ? { code, message, detail } : { code, message },
});

function toToken(value: bigint | string): bigint | null {
  if (typeof value === "bigint") return value >= 0n ? value : null;
  if (!/^\d{1,30}$/.test(value)) return null;
  return BigInt(value);
}

/**
 * Resolve `input` inside `root`, following symlinks on every existing
 * component. Returns null when the result escapes the root. `root` must
 * already be a realpath.
 */
export async function confineToFolder(root: string, input: string): Promise<string | null> {
  if (!input || input.includes("\0")) return null;
  const candidate = path.resolve(root, input);
  // Walk up to the nearest existing ancestor and realpath it, so a symlinked
  // parent cannot point outside; the missing tail is appended unchanged.
  let existing = candidate;
  const tail: string[] = [];
  for (;;) {
    try {
      const real = await fs.realpath(existing);
      const resolved = path.join(real, ...tail);
      const rel = path.relative(root, resolved);
      if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))) {
        return resolved;
      }
      return null;
    } catch {
      const parent = path.dirname(existing);
      if (parent === existing) return null;
      tail.unshift(path.basename(existing));
      existing = parent;
    }
  }
}

/** Every target an action names: its `target`, and a `snapshot` scope target. */
function targetsOf(action: DeskAction): DeskTarget[] {
  const targets: DeskTarget[] = [];
  if ("target" in action && action.target) targets.push(action.target);
  if (action.type === "snapshot" && action.scope && "target" in action.scope) {
    targets.push(action.scope.target);
  }
  return targets;
}

function hasSnapshotOptions(action: DeskAction): boolean {
  return (
    action.type === "snapshot" &&
    (action.scope !== undefined ||
      action.depth !== undefined ||
      action.attributes !== undefined ||
      action.maxNodes !== undefined)
  );
}

/** Steps a script may only run with `allowShell` (contract section 7.1, DR5b). */
const SHELL_ACTIONS: ReadonlySet<DeskActionType> = new Set(["shell", "write_file"]);

interface RunningJob {
  jobId: string;
  deskId: string;
  token: bigint;
  controller: AbortController;
  /** Why the job's signal aborted: the code its pending action reports. */
  abortCode: DeskErrorCode | null;
  cancelled: boolean;
  steps: Set<string>;
  /** The deadline and, after `cancel`, the clean-up bound. Cleared when the job settles. */
  timers: Array<ReturnType<typeof setTimeout>>;
  /**
   * Backend calls of this job still running. An aborted call returns at once,
   * but the provider may still be driving the screen, so the session stays
   * busy until these finish (or the clean-up bound passes).
   */
  inFlight: number;
  /** The current one-time secret reference of each `secret_fill` step, by step id. */
  secretRefs: Map<string, string>;
  /** Called when a backend call of this job ends. */
  callEnded(): void;
  settle(outcome: DeskRunOutcome): void;
}

/** What an action of a stopped job reports: one answer per reason, in flight or not. */
function stoppedResult(job: RunningJob): DeskActResult {
  return job.cancelled && job.abortCode === null
    ? fail("DESK_UNAVAILABLE", "the job was cancelled", { reason: "cancelled" })
    : fail(job.abortCode ?? "TIMEOUT", "the job was stopped");
}

/** A positive, finite timeout, or undefined. */
function positiveMs(value: number | undefined): number | undefined {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : undefined;
}

interface StoredRun {
  ack: DeskRunAck;
  finished: Promise<DeskRunResult> | null;
}

export function createDeskGuard(backend: DeskBackend, options: DeskGuardOptions): DeskGuard {
  const fences = new Map<string, bigint>();
  const completed = new Map<string, DeskActResult>();
  const runs = new Map<string, StoredRun>();
  const jobs = new Map<string, RunningJob>();
  const busy = new Map<string, string>();
  const maxEntries = options.maxIdempotencyEntries ?? 1000;
  const now = options.now ?? Date.now;
  let rootPromise: Promise<string> | null = null;
  const root = () => (rootPromise ??= fs.realpath(options.workspaceFolder));

  const bounded = <V>(map: Map<string, V>, key: string, value: V) => {
    map.set(key, value);
    while (map.size > maxEntries) {
      const oldest = map.keys().next().value;
      if (oldest === undefined) break;
      map.delete(oldest);
    }
  };

  // Replays return the stored outcome WITHOUT the screenshot: holding up to
  // `maxEntries` PNGs per desk would cost hundreds of MB. A caller that needs
  // the screen after a replay asks for a fresh `screenshot`.
  const remember = (key: string, result: DeskActResult) => {
    const { screenshotPng: _dropped, ...kept } = result;
    bounded(completed, key, kept);
  };

  async function confine(action: DeskAction): Promise<ConfinedPaths | DeskActResult> {
    if (action.type === "read_file" || action.type === "write_file") {
      const p = await confineToFolder(await root(), action.path);
      if (!p) {
        return fail("OUTSIDE_WORKSPACE_FOLDER", "path is outside the workspace folder");
      }
      return { path: p };
    }
    if (action.type === "shell") {
      const cwd = await confineToFolder(await root(), action.cwd ?? ".");
      if (!cwd) {
        return fail(
          "OUTSIDE_WORKSPACE_FOLDER",
          "working directory is outside the workspace folder",
        );
      }
      return { cwd };
    }
    return {};
  }

  function hasOwnTrue(value: object | undefined, key: string): boolean {
    if (!value) return false;
    const desc = Object.getOwnPropertyDescriptor(value, key);
    return desc !== undefined && "value" in desc && desc.value === true;
  }

  /** v3 routing: refuse what the backend cannot do before it is called (DR5). */
  function route(action: DeskAction): DeskActResult | null {
    if (!backend.actions.includes(action.type)) {
      return fail("UNSUPPORTED_ON_DESK", `this ${backend.kind} desk cannot ${action.type}`);
    }
    const targets = targetsOf(action);
    const needsWindowBinding = action.type === "type" && action.expectedWindow !== undefined;
    if (targets.length === 0 && !hasSnapshotOptions(action) && !needsWindowBinding) return null;
    let caps: DeskProviderCapabilities | undefined;
    try {
      caps = backend.capabilities?.();
    } catch {
      return fail("DESK_OFFLINE", `the ${backend.kind} desk did not report its capabilities`);
    }
    if (needsWindowBinding && !hasOwnTrue(caps, "enforcesExpectedWindow")) {
      return fail(
        "UNSUPPORTED_ON_DESK",
        `this ${backend.kind} desk cannot enforce expectedWindow on type`,
      );
    }
    if (!caps && hasSnapshotOptions(action)) {
      return fail("UNSUPPORTED_ON_DESK", `this ${backend.kind} desk has no snapshot options`);
    }
    const kinds: readonly DeskTargetKind[] = caps?.targetKinds ?? DESK_V2_TARGET_KINDS;
    for (const target of targets) {
      if (!kinds.includes(target.by)) {
        return fail(
          "UNSUPPORTED_ON_DESK",
          `this ${backend.kind} desk cannot resolve a ${target.by} target`,
        );
      }
      if (target.by === "selector" && !caps?.selectorPlatforms.includes(target.platform)) {
        return fail(
          "UNSUPPORTED_ON_DESK",
          `this ${backend.kind} desk cannot resolve a ${target.platform} selector`,
        );
      }
    }
    return null;
  }

  /**
   * Run one action after the token and idempotency checks. `parent` is a
   * running job: when its signal aborts, the action in flight aborts too and
   * reports the job's abort code.
   */
  async function execute(request: DeskActRequest, parent?: RunningJob): Promise<DeskActResult> {
    if (options.killSwitchEngaged?.()) {
      return fail("KILL_SWITCH", "the kill switch is engaged");
    }
    if (options.consentGranted && !options.consentGranted()) {
      return fail("LOCAL_CONSENT_OFF", "remote control is off on this machine");
    }
    // Snapshot the action and any window binding before awaiting path
    // confinement so in-process mutation cannot diverge check from dispatch.
    const rawAction = request.action;
    const expectedWindow =
      rawAction.type === "type" && rawAction.expectedWindow !== undefined
        ? { ...rawAction.expectedWindow }
        : undefined;
    const action: DeskAction =
      rawAction.type === "type" && expectedWindow !== undefined
        ? { ...rawAction, expectedWindow }
        : { ...rawAction };
    const refused = route(action);
    if (refused) return refused;
    let paths: ConfinedPaths | DeskActResult;
    try {
      paths = await confine(action);
    } catch {
      return fail("DESK_OFFLINE", "the workspace folder is not available");
    }
    if ("ok" in paths) return paths;
    // The job may have stopped while the paths were resolved.
    if (parent?.controller.signal.aborted) return stoppedResult(parent);

    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onParentAbort: (() => void) | undefined;
    const stopped = new Promise<DeskActResult>((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve(fail("TIMEOUT", `action did not finish in ${request.timeoutMs}ms`));
      }, request.timeoutMs);
      if (parent) {
        onParentAbort = () => {
          controller.abort();
          resolve(stoppedResult(parent));
        };
        parent.controller.signal.addEventListener("abort", onParentAbort, { once: true });
      }
    });
    try {
      const actContext: DeskActContext = {
        deskId: request.deskId,
        signal: controller.signal,
        paths,
      };
      if (expectedWindow !== undefined) {
        actContext.expectedWindow = expectedWindow;
      }
      const call = backend.act(action, actContext);
      if (parent) {
        parent.inFlight += 1;
        const ended = () => parent.callEnded();
        void call.then(ended, ended);
      }
      return await Promise.race([
        call.then((r): DeskActResult => ({ ...r, provenance: "UNTRUSTED" })),
        stopped,
      ]);
    } catch (err) {
      return fail("DESK_OFFLINE", err instanceof Error ? err.message : "desk backend failed");
    } finally {
      clearTimeout(timer);
      if (parent && onParentAbort) {
        parent.controller.signal.removeEventListener("abort", onParentAbort);
      }
    }
  }

  async function act(request: DeskActRequest): Promise<DeskActResult> {
    const token = toToken(request.fencingToken);
    if (token === null) {
      return fail("STALE_FENCING_TOKEN", "malformed fencing token");
    }
    if (!request.idempotencyKey) {
      return fail("DESK_OFFLINE", "idempotencyKey is required");
    }
    if (!Number.isFinite(request.timeoutMs) || request.timeoutMs <= 0) {
      return fail("TIMEOUT", "timeoutMs must be positive");
    }
    const highest = fences.get(request.deskId);
    if (highest !== undefined && token < highest) {
      return fail("STALE_FENCING_TOKEN", `fencing token ${token} is below ${highest}`);
    }
    fences.set(request.deskId, token);

    // Results are stored as the desk answered and shaped per caller on the
    // way out, so a version 2 replay of a key a v3 caller used still gets
    // the version 2 shape.
    const key = `${request.deskId}\u0000${request.idempotencyKey}`;
    const stored = completed.get(key);
    if (stored) return deskResultFor(stored, request.deskContractVersion);

    const result = await execute(request);
    remember(key, result);
    return deskResultFor(result, request.deskContractVersion);
  }

  function raiseFence(deskId: string, value: bigint | string) {
    const token = toToken(value);
    if (token === null) return;
    const highest = fences.get(deskId);
    if (highest === undefined || token > highest) fences.set(deskId, token);
  }

  /**
   * The first two pre-flight checks of contract section 7.1: the kill switch,
   * then remote control. They come before the fence and before an idempotent
   * replay, so a machine whose owner stopped it answers `KILL_SWITCH` or
   * `LOCAL_CONSENT_OFF` whatever else is wrong with the request. A replay is
   * refused too while either is on; the job's own `finished` result still
   * reports how it ended.
   */
  function ownerStop(): DeskActError | null {
    if (options.killSwitchEngaged?.()) {
      return { code: "KILL_SWITCH", message: "the kill switch is engaged" };
    }
    if (options.consentGranted && !options.consentGranted()) {
      return { code: "LOCAL_CONSENT_OFF", message: "remote control is off on this machine" };
    }
    return null;
  }

  /** The pre-flight checks of contract section 7.1 that follow the fence. */
  function admit(
    request: DeskRunRequest,
    requirements: DeskRunRequirements,
    runAllowShell: boolean,
  ): DeskActError | null {
    const refuse = (code: DeskErrorCode, message: string, detail?: Record<string, unknown>) =>
      detail ? { code, message, detail } : { code, message };
    if (!options.subjectApproved?.(request.subject)) {
      return refuse(
        "CONSENT_REQUIRED",
        `${request.subject.subjectKind} ${request.subject.subjectRef} is not approved on this machine`,
      );
    }
    const busyJobId = busy.get(request.deskId);
    if (busyJobId !== undefined) {
      return refuse("DESK_UNAVAILABLE", "another script is running on this session", {
        busyJobId,
      });
    }
    if (jobs.has(request.jobId)) {
      return refuse("DESK_UNAVAILABLE", "this job is already running", {
        busyJobId: request.jobId,
      });
    }
    const session = options.sessionCheck?.(request.deskId) ?? { usable: true };
    if (!session.usable) {
      return refuse("DESK_UNAVAILABLE", "the session cannot run a script now", {
        reason: session.reason,
      });
    }
    let caps: DeskCapabilities | undefined;
    try {
      caps = options.capabilities?.();
    } catch {
      return refuse("DESK_OFFLINE", "the desk did not report its capabilities");
    }
    if (!caps?.scriptSchemaHashes.includes(request.schemaHash)) {
      return refuse("UNSUPPORTED_ON_DESK", "this desk does not accept the script's schema", {
        schemaHash: request.schemaHash,
      });
    }
    const missing = (needed: readonly string[] | undefined, offered: readonly string[]) =>
      (needed ?? []).filter((item) => !offered.includes(item));
    const unsupported = {
      actions: missing(requirements.actions, caps.actions),
      targetKinds: missing(requirements.targetKinds, caps.targetKinds),
      selectorPlatforms: missing(requirements.selectorPlatforms, caps.selectorPlatforms),
    };
    if (Object.values(unsupported).some((list) => list.length > 0)) {
      return refuse("UNSUPPORTED_ON_DESK", "this desk cannot run every step of the script", {
        ...unsupported,
      });
    }
    if (requirements.needsShell && !runAllowShell) {
      return refuse(
        "SHELL_NOT_ALLOWED",
        request.allowShell
          ? "shell and file writes are switched off on this machine"
          : "the run does not allow shell or file writes",
      );
    }
    return null;
  }

  function start(
    request: DeskRunRequest,
    token: bigint,
    executor: DeskScriptExecutor,
    runAllowShell: boolean,
  ): Promise<DeskRunResult> {
    const startedAt = now();
    const deadline = startedAt + request.timeoutMs;
    let resolveFinished!: (result: DeskRunResult) => void;
    const finished = new Promise<DeskRunResult>((resolve) => {
      resolveFinished = resolve;
    });
    let settled = false;
    let drainTimer: ReturnType<typeof setTimeout> | undefined;
    const releaseSession = () => {
      clearTimeout(drainTimer);
      if (busy.get(job.deskId) === job.jobId) busy.delete(job.deskId);
    };

    const job: RunningJob = {
      jobId: request.jobId,
      deskId: request.deskId,
      token,
      controller: new AbortController(),
      abortCode: null,
      cancelled: false,
      steps: new Set(),
      timers: [],
      inFlight: 0,
      secretRefs: new Map((request.secretRefs ?? []).map((entry) => [entry.stepId, entry.ref])),
      callEnded() {
        job.inFlight -= 1;
        if (settled && job.inFlight === 0) releaseSession();
      },
      settle(outcome) {
        if (settled) return;
        settled = true;
        for (const t of job.timers) clearTimeout(t);
        jobs.delete(job.jobId);
        if (!job.controller.signal.aborted) job.controller.abort();
        // One script per session: the session stays busy while a provider
        // call of this job is still running, at most for the clean-up bound.
        if (job.inFlight === 0) {
          releaseSession();
        } else {
          drainTimer = setTimeout(releaseSession, DESK_V3_LIMITS.cancelGraceMs);
        }
        // A cancelled job finishes `cancelled` whatever the executor returns,
        // unless the kill switch stopped it.
        const final: DeskRunOutcome =
          job.cancelled && job.abortCode === null && outcome.status !== "cancelled"
            ? { status: "cancelled", stepCount: outcome.stepCount }
            : outcome;
        resolveFinished({
          ...final,
          jobId: job.jobId,
          durationMs: Math.max(0, now() - startedAt),
        });
      },
    };
    jobs.set(job.jobId, job);
    busy.set(job.deskId, job.jobId);

    let seq = 0;
    const context: DeskRunContext = {
      request,
      signal: job.controller.signal,
      fencingToken: () => job.token,
      fenced: () => (fences.get(job.deskId) ?? job.token) > job.token,
      secretRef: (stepId) => job.secretRefs.get(stepId),
      async act(action, step) {
        job.steps.add(step.stepId);
        if (job.controller.signal.aborted) return stoppedResult(job);
        if (SHELL_ACTIONS.has(action.type) && !runAllowShell) {
          return fail("SHELL_NOT_ALLOWED", `the run does not allow ${action.type}`);
        }
        const highest = fences.get(job.deskId);
        if (highest !== undefined && job.token < highest) {
          return fail("STALE_FENCING_TOKEN", `fencing token ${job.token} is below ${highest}`);
        }
        const left = deadline - now();
        if (left <= 0) return fail("TIMEOUT", "the job's time is up");
        return execute(
          {
            deskId: job.deskId,
            fencingToken: job.token,
            idempotencyKey: `${request.idempotencyKey}\u0001${++seq}`,
            timeoutMs: Math.min(
              positiveMs(step.timeoutMs) ?? positiveMs(request.stepTimeoutMs) ?? left,
              left,
            ),
            action,
            deskContractVersion: DESK_CONTRACT_VERSION,
          },
          job,
        );
      },
    };

    job.timers.push(
      setTimeout(() => {
        job.abortCode = "TIMEOUT";
        job.controller.abort();
        job.settle({
          status: "failed",
          error: { code: "TIMEOUT", message: `the job did not finish in ${request.timeoutMs}ms` },
          stepCount: job.steps.size,
        });
      }, request.timeoutMs),
    );

    void Promise.resolve()
      .then(() => executor(context))
      .then(
        (outcome) => job.settle(outcome),
        (err: unknown) =>
          job.settle({
            status: "failed",
            error: {
              code: "DESK_OFFLINE",
              message: err instanceof Error ? err.message : "the script runner failed",
            },
            stepCount: job.steps.size,
          }),
      );

    return finished;
  }

  async function run(
    request: DeskRunRequest,
    executor: DeskScriptExecutor,
    requirements: DeskRunRequirements = {},
  ): Promise<DeskRunHandle> {
    const refused = (error: DeskActError): DeskRunHandle => ({
      ack: { jobId: request.jobId, accepted: false, error },
      finished: null,
    });
    const token = toToken(request.fencingToken);
    if (token === null) {
      return refused({ code: "STALE_FENCING_TOKEN", message: "malformed fencing token" });
    }
    if (!request.idempotencyKey) {
      return refused({ code: "DESK_OFFLINE", message: "idempotencyKey is required" });
    }
    if (
      !Number.isInteger(request.timeoutMs) ||
      request.timeoutMs < DESK_V3_LIMITS.runTimeoutMinMs ||
      request.timeoutMs > DESK_V3_LIMITS.runTimeoutMaxMs
    ) {
      return refused({ code: "TIMEOUT", message: "timeoutMs is outside the allowed range" });
    }
    // Contract section 7.1 order: kill switch, remote control, fence, then
    // the rest in admit(). The checks above only reject a malformed request.
    const stop = ownerStop();
    if (stop) return refused(stop);
    const highest = fences.get(request.deskId);
    if (highest !== undefined && token < highest) {
      return refused({
        code: "STALE_FENCING_TOKEN",
        message: `fencing token ${token} is below ${highest}`,
      });
    }

    const key = `${request.deskId}\u0000${request.idempotencyKey}`;
    const stored = runs.get(key);
    if (stored) return { ack: { ...stored.ack, replay: true }, finished: stored.finished };

    const runAllowShell = request.allowShell && (options.allowShell?.() ?? false);
    const refusal = admit(request, requirements, runAllowShell);
    // A refused run neither raises the fence (it must not fence out the job
    // that holds the session) nor is stored: nothing ran, so a retry with the
    // same key is checked again once the session is free or consent given.
    if (refusal) return refused(refusal);
    fences.set(request.deskId, token);
    const answer: StoredRun = {
      ack: { jobId: request.jobId, accepted: true },
      finished: start(request, token, executor, runAllowShell),
    };
    bounded(runs, key, answer);
    return answer;
  }

  function cancel(jobId: string): boolean {
    const job = jobs.get(jobId);
    if (!job) return false;
    if (job.cancelled) return true;
    job.cancelled = true;
    job.controller.abort();
    // The executor stops between actions and runs its clean-up block; the job
    // finishes `cancelled` within the grace time whatever it does.
    job.timers.push(
      setTimeout(
        () => job.settle({ status: "cancelled", stepCount: job.steps.size }),
        DESK_V3_LIMITS.cancelGraceMs,
      ),
    );
    return true;
  }

  function resume(
    jobId: string,
    value: bigint | string,
    secretRefs: ReadonlyArray<{ stepId: string; ref: string }> = [],
  ): { ok: true } | { ok: false; error: DeskActError } {
    const job = jobs.get(jobId);
    if (!job)
      return { ok: false, error: { code: "DESK_UNAVAILABLE", message: "no such running job" } };
    if (
      secretRefs.length > DESK_V3_LIMITS.resumeSecretRefs ||
      secretRefs.some((entry) => !entry.stepId || !entry.ref)
    ) {
      return {
        ok: false,
        error: {
          code: "DESK_OFFLINE",
          message: `a hand back carries at most ${DESK_V3_LIMITS.resumeSecretRefs} fresh secret reference, with its step`,
        },
      };
    }
    const token = toToken(value);
    const highest = fences.get(job.deskId);
    if (token === null || highest === undefined || token !== highest || token <= job.token) {
      return {
        ok: false,
        error: {
          code: "STALE_FENCING_TOKEN",
          message: "the token is not the session's highest fence",
        },
      };
    }
    job.token = token;
    for (const entry of secretRefs) job.secretRefs.set(entry.stepId, entry.ref);
    return { ok: true };
  }

  function killRuns(): number {
    const running = [...jobs.values()];
    for (const job of running) {
      job.abortCode = "KILL_SWITCH";
      job.controller.abort();
      job.settle({
        status: "failed",
        error: { code: "KILL_SWITCH", message: "the kill switch is engaged" },
        stepCount: job.steps.size,
      });
    }
    return running.length;
  }

  return {
    act,
    raiseFence,
    fenceOf: (deskId) => fences.get(deskId) ?? null,
    run,
    cancel,
    resume,
    killRuns,
    runningJob: (deskId) => busy.get(deskId) ?? null,
  };
}
