/**
 * @vibecontrols/plugin-sdk/desk/testing
 *
 * The shared desk contract suite (spec 18 §8 item 4; desk contract v3 §3).
 * The same cases run against every desk: the SDK guard over the in-memory
 * backend here, each provider plugin, and BotManor's `FakeDesk`. A desk is
 * driven through a small {@link DeskContractSubject} adapter, so the suite
 * works for the agent's `DeskBackend` and for BotManor's lease-based
 * `DeskProvider` alike.
 *
 * Runner-agnostic: cases throw an `Error` on failure and never import a test
 * framework. Register them with your runner:
 *
 * ```ts
 * import { describe, it } from "bun:test";
 * import { runDeskContractSuite } from "@vibecontrols/plugin-sdk/desk/testing";
 *
 * describe("desk contract", () => {
 *   runDeskContractSuite(() => makeSubject(), (name, fn) => it(name, fn));
 * });
 * ```
 */
import type {
  DeskAction,
  DeskActionType,
  DeskIndicatorState,
  DeskPickPointResult,
  DeskProviderRecordInput,
  DeskRecordingState,
  DeskTarget,
} from "../desk-types/types.js";
import {
  parseDeskPickPointResult,
  parseDeskProviderCapabilities,
  parseDeskProviderRecordInput,
} from "../desk-types/validators.js";
import {
  DESK_ACTION_TYPES,
  DESK_CONTRACT_VERSION,
  DESK_ERROR_CODES,
  type DeskActResult,
  isDeskErrorCode,
  resolveDeskFieldSecret,
} from "../desk-types/vocabulary.js";
import { type DeskBackend, type DeskGuardOptions, createDeskGuard } from "./index.js";
import {
  type MemoryDeskBackend,
  createMemoryDeskBackend,
  isDeskTreeSnapshot,
} from "./memory-backend.js";

export {
  createMemoryDeskBackend,
  defaultMemoryDeskFixtures,
  isDeskTreeSnapshot,
} from "./memory-backend.js";
export type {
  MemoryDeskBackend,
  MemoryDeskFixtures,
  MemoryDeskNode,
  MemoryDeskOptions,
} from "./memory-backend.js";

/** One desk as the contract suite drives it. Each case gets a fresh subject. */
export interface DeskContractSubject {
  /**
   * Run one action as the current holder, opted in to contract v3
   * (`deskContractVersion: 3`). After {@link takeOver} the holder's old
   * token is still used, which the desk must refuse.
   */
  act(action: DeskAction, options: { idempotencyKey: string }): Promise<DeskActResult>;
  /** A person takes over: the session's fence rises above the current holder's token. */
  takeOver(): Promise<void>;
  /** Actions that reached the desk (replays do not count). */
  actionCount(): number;
  supports(type: DeskActionType): boolean;
  /** A target that resolves to exactly one element, and one that resolves to none. */
  targets: { one: DeskTarget; none: DeskTarget };
  /** The desk answers `snapshot` options with the `desk-tree-v1` format. */
  treeSnapshots: boolean;
}

export interface DeskContractCase {
  name: string;
  run(subject: DeskContractSubject): Promise<void>;
}

function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(`desk contract: ${message}`);
}

let keys = 0;
const nextKey = () => `contract-${++keys}`;

/** One valid action per type, against the subject's known target. */
function sampleAction(type: DeskActionType, t: DeskTarget): DeskAction {
  switch (type) {
    case "screenshot":
    case "snapshot":
    case "list_windows":
      return { type };
    case "click":
    case "invoke":
      return { type, target: t };
    case "type":
      return { type, target: t, text: "hello" };
    case "secret_fill":
      return { type, target: t, secretRef: "ref-1", expectedOrigin: "https://example.test" };
    case "key":
      return { type, keys: ["Enter"] };
    case "scroll":
      return { type, dx: 0, dy: 100 };
    case "navigate":
      return { type, url: "https://example.test/" };
    case "focus_window":
      return { type, app: "notepad.exe" };
    case "shell":
      return { type, command: "echo hi", timeoutMs: 1000 };
    case "read_file":
      return { type, path: "a.txt", maxBytes: 10 };
    case "write_file":
      return { type, path: "a.txt", content: "x" };
    case "find":
      return { type, target: t };
    case "get":
      return { type, target: t, what: "name" };
    case "set_value":
      return { type, target: t, value: "v" };
    case "toggle":
    case "expand":
    case "highlight":
      return { type, target: t };
    case "select":
      return { type, target: t };
    case "open_app":
      return { type, app: "notepad.exe" };
    case "close_app":
      return { type, app: "notepad.exe" };
    case "window_state":
      return { type, app: "notepad.exe", state: "maximized" };
  }
}

const codeOf = (result: DeskActResult) => result.error?.code;

export const deskContractCases: readonly DeskContractCase[] = [
  {
    name: "labels every result UNTRUSTED",
    async run(s) {
      const r = await s.act({ type: "screenshot" }, { idempotencyKey: nextKey() });
      check(r.ok, `screenshot failed: ${codeOf(r) ?? "no code"}`);
      check(r.provenance === "UNTRUSTED", "provenance must be UNTRUSTED");
    },
  },
  {
    name: "refuses a target that matches nothing with TARGET_NOT_FOUND and detail.matches = 0",
    async run(s) {
      const type: DeskActionType = s.supports("invoke") ? "invoke" : "click";
      const r = await s.act({ type, target: s.targets.none }, { idempotencyKey: nextKey() });
      check(!r.ok, "an action on a missing target must fail");
      check(r.provenance === "UNTRUSTED", "provenance must be UNTRUSTED");
      check(codeOf(r) === "TARGET_NOT_FOUND", `expected TARGET_NOT_FOUND, got ${codeOf(r)}`);
      check(r.error?.detail?.["matches"] === 0, "detail.matches must be 0");
    },
  },
  {
    name: "answers only with contract error codes",
    async run(s) {
      for (const type of DESK_ACTION_TYPES) {
        if (!s.supports(type)) continue;
        const r = await s.act(sampleAction(type, s.targets.none), { idempotencyKey: nextKey() });
        check(
          r.error === undefined || isDeskErrorCode(r.error.code),
          `${type} answered ${String(r.error?.code)}, which is not in DESK_ERROR_CODES`,
        );
      }
    },
  },
  {
    name: "replays a repeated idempotency key without acting again",
    async run(s) {
      const action: DeskAction = { type: "click", target: s.targets.one };
      const key = nextKey();
      const first = await s.act(action, { idempotencyKey: key });
      check(first.ok, `click failed: ${codeOf(first) ?? "no code"}`);
      const before = s.actionCount();
      const again = await s.act(action, { idempotencyKey: key });
      check(s.actionCount() === before, "a replay must not act again");
      check(
        again.ok === first.ok && codeOf(again) === codeOf(first),
        "a replay returns the stored result",
      );
    },
  },
  {
    name: "refuses the old token after a takeover",
    async run(s) {
      const ok = await s.act({ type: "screenshot" }, { idempotencyKey: nextKey() });
      check(ok.ok, "screenshot before the takeover failed");
      await s.takeOver();
      const before = s.actionCount();
      const stale = await s.act({ type: "screenshot" }, { idempotencyKey: nextKey() });
      check(
        codeOf(stale) === "STALE_FENCING_TOKEN",
        `expected STALE_FENCING_TOKEN, got ${codeOf(stale)}`,
      );
      check(s.actionCount() === before, "a fenced-out action must not reach the desk");
    },
  },
  {
    name: "keeps the version 2 snapshot shape when no option is given",
    async run(s) {
      const r = await s.act({ type: "snapshot" }, { idempotencyKey: nextKey() });
      check(r.ok, "snapshot failed");
      check(!isDeskTreeSnapshot(r.snapshot), "a snapshot without options must not change format");
    },
  },
  {
    name: "answers snapshot options with the desk-tree-v1 format",
    async run(s) {
      if (!s.treeSnapshots) return;
      const r = await s.act({ type: "snapshot", maxNodes: 1 }, { idempotencyKey: nextKey() });
      check(r.ok, "snapshot with options failed");
      check(isDeskTreeSnapshot(r.snapshot), "expected the desk-tree-v1 format");
      check(r.snapshot.nodes.length <= 1, "maxNodes must bound the result");
    },
  },
  {
    name: "find returns one match for a unique target and none for a missing one",
    async run(s) {
      if (!s.supports("find")) return;
      const one = await s.act(
        { type: "find", target: s.targets.one },
        { idempotencyKey: nextKey() },
      );
      check(one.ok, "find failed");
      check(one.matches?.length === 1, `expected 1 match, got ${one.matches?.length}`);
      const m = one.matches[0];
      check(
        m !== undefined && typeof m.ref === "string" && typeof m.role === "string" && !!m.bounds,
        "a match has ref, role and bounds",
      );
      const none = await s.act(
        { type: "find", target: s.targets.none },
        { idempotencyKey: nextKey() },
      );
      check(none.ok && none.matches?.length === 0, "zero matches is ok with an empty list");
    },
  },
  {
    name: "get, highlight and list_windows return their result fields",
    async run(s) {
      if (s.supports("get")) {
        const r = await s.act(
          { type: "get", target: s.targets.one, what: "name" },
          { idempotencyKey: nextKey() },
        );
        check(r.ok && r.value !== undefined, "get returns value");
      }
      if (s.supports("highlight")) {
        const r = await s.act(
          { type: "highlight", target: s.targets.one, durationMs: 1 },
          { idempotencyKey: nextKey() },
        );
        check(r.ok && r.matches?.length === 1, "highlight returns the highlighted match");
      }
      if (s.supports("list_windows")) {
        const r = await s.act({ type: "list_windows" }, { idempotencyKey: nextKey() });
        check(r.ok && Array.isArray(r.windows), "list_windows returns windows");
      }
    },
  },
  {
    name: "refuses an action it does not support with UNSUPPORTED_ON_DESK",
    async run(s) {
      const type = DESK_ACTION_TYPES.find((t) => !s.supports(t));
      if (type === undefined) return;
      const r = await s.act(sampleAction(type, s.targets.one), { idempotencyKey: nextKey() });
      check(codeOf(r) === "UNSUPPORTED_ON_DESK", `expected UNSUPPORTED_ON_DESK, got ${codeOf(r)}`);
    },
  },
];

/** Register every contract case with a test runner. */
export function runDeskContractSuite(
  makeSubject: () => DeskContractSubject | Promise<DeskContractSubject>,
  register: (name: string, fn: () => Promise<void>) => void,
): void {
  for (const contractCase of deskContractCases) {
    register(contractCase.name, async () => contractCase.run(await makeSubject()));
  }
}

/** A subject over a backend wrapped in the SDK guard, as `vibe-plugin-desk` wraps providers. */
export function guardContractSubject(
  backend: DeskBackend,
  options: DeskGuardOptions & {
    targets?: DeskContractSubject["targets"];
    treeSnapshots?: boolean;
  },
): DeskContractSubject {
  const deskId = "contract-desk";
  const token = 1n;
  let count = 0;
  // Count the calls that reach the backend; replays and refusals never do.
  const counted: DeskBackend = {
    kind: backend.kind,
    actions: backend.actions,
    act: (action, context) => {
      count += 1;
      return backend.act(action, context);
    },
  };
  if (backend.capabilities) {
    const capabilities = backend.capabilities.bind(backend);
    counted.capabilities = () => capabilities();
  }
  const guard = createDeskGuard(counted, options);
  return {
    act: (action, { idempotencyKey }) =>
      guard.act({
        deskId,
        fencingToken: token,
        idempotencyKey,
        timeoutMs: 5_000,
        action,
        deskContractVersion: DESK_CONTRACT_VERSION,
      }),
    async takeOver() {
      guard.raiseFence(deskId, token + 1n);
    },
    actionCount: () => count,
    supports: (type) => backend.actions.includes(type),
    targets: options.targets ?? {
      one: { by: "ref", ref: "n3" },
      none: { by: "ref", ref: "missing" },
    },
    treeSnapshots: options.treeSnapshots ?? backend.capabilities !== undefined,
  };
}

/**
 * Differences between a server's copy of the desk vocabulary and this SDK's.
 * BotManor runs it in a unit test (the two are kept in lockstep, spec 18 §8).
 * `serverOnlyErrorCodes` are codes the server raises itself and a desk never
 * returns (BotManor's `DESK_EXPIRED`).
 */
export function deskVocabularyDifferences(server: {
  actionTypes: readonly string[];
  errorCodes: readonly string[];
  serverOnlyErrorCodes?: readonly string[];
}): string[] {
  const problems: string[] = [];
  const same = (a: readonly string[], b: readonly string[]) =>
    a.length === b.length && a.every((v, i) => v === b[i]);
  if (!same(server.actionTypes, DESK_ACTION_TYPES)) {
    problems.push(
      `action types differ: server [${server.actionTypes.join(", ")}], SDK [${DESK_ACTION_TYPES.join(", ")}]`,
    );
  }
  const serverOnly = new Set(server.serverOnlyErrorCodes ?? []);
  const shared = server.errorCodes.filter((code) => !serverOnly.has(code));
  if (!same(shared, DESK_ERROR_CODES)) {
    problems.push(
      `error codes differ: server [${shared.join(", ")}], SDK [${DESK_ERROR_CODES.join(", ")}]`,
    );
  }
  return problems;
}

// ---------------------------------------------------------------------------
// Additive native recording, click-picker, and indicator contract suite (BOFF-19528)
// ---------------------------------------------------------------------------

/**
 * Adapter for providers implementing the optional BOFF-19528 hooks
 * (`onRecordInput`, `pickPoint`, `showRecording`, `showIndicator` recording
 * mode). Cases for any hook a provider omits pass as no-ops.
 */
export interface DeskRecordContractSubject {
  backend: DeskBackend;
  /** Emit a simulated local input event through the provider's native watcher. */
  emitLocalInput?(event: DeskProviderRecordInput): void | Promise<void>;
  /** Complete an active `pickPoint` request with a click (or `null` for cancel). */
  completePick?(result: DeskPickPointResult | null): void | Promise<void>;
  /** Observe the current recording indicator state, when testable. */
  currentRecordingIndicator?(): DeskRecordingState | null;
  /** Observe the current unified indicator state, when testable. */
  currentIndicator?(): DeskIndicatorState | null;
}

export interface DeskRecordContractCase {
  name: string;
  run(subject: DeskRecordContractSubject): Promise<void>;
}

export const deskRecordContractCases: readonly DeskRecordContractCase[] = [
  {
    name: "onRecordInput emits valid DeskProviderRecordInput events and stops after unsubscribe",
    async run(s) {
      if (!s.backend.onRecordInput) return;
      check(
        typeof s.emitLocalInput === "function",
        "providers implementing onRecordInput must supply emitLocalInput() in DeskRecordContractSubject",
      );
      const received: DeskProviderRecordInput[] = [];
      const unsubscribe = s.backend.onRecordInput((event) => {
        received.push(event);
      });
      check(typeof unsubscribe === "function", "onRecordInput must return an unsubscribe function");
      const sampleEvents: DeskProviderRecordInput[] = [
        {
          kind: "pointer",
          x: -120,
          y: 240,
          button: "left",
          count: 2,
          at: "2026-12-09T00:00:00.000Z",
        },
        { kind: "key", keys: ["ctrl", "s"], at: "2026-12-09T00:00:01.000Z" },
        {
          kind: "text",
          text: "hunter2",
          fieldSecret: "secret",
          at: "2026-12-09T00:00:02.000Z",
        },
        {
          kind: "window",
          app: "notepad.exe",
          title: "Untitled - Notepad",
          processName: "notepad",
          at: "2026-12-09T00:00:03.000Z",
        },
      ];
      try {
        for (const ev of sampleEvents) await s.emitLocalInput(ev);
        check(
          received.length === sampleEvents.length,
          `expected ${sampleEvents.length} record input events, got ${received.length}`,
        );
        for (const ev of received) {
          const parsed = parseDeskProviderRecordInput(ev);
          check(
            parsed.ok,
            `emitted record input failed validation: ${parsed.ok ? "" : parsed.error}`,
          );
        }
        const textEv = received.find((ev) => ev.kind === "text");
        check(
          textEv !== undefined && resolveDeskFieldSecret(textEv) === "secret",
          "text event must preserve authoritative password-field classification",
        );
      } finally {
        unsubscribe();
        // Unsubscribing twice must be a safe no-op.
        unsubscribe();
      }
      await s.emitLocalInput({ kind: "key", keys: ["Enter"] });
      check(
        received.length === sampleEvents.length,
        "onRecordInput must not emit events after unsubscribe",
      );
    },
  },
  {
    name: "pickPoint resolves coordinates on click and null on abort, timeout, or cancel",
    async run(s) {
      if (!s.backend.pickPoint) return;
      const aborted = await s.backend.pickPoint({
        timeoutMs: 5_000,
        signal: AbortSignal.abort(),
      });
      check(aborted === null, "pickPoint must resolve null when signal is already aborted");

      const timedOut = await s.backend.pickPoint({ timeoutMs: 25 });
      check(timedOut === null, "pickPoint must resolve null when timed out");

      if (!s.completePick) return;
      const clickController = new AbortController();
      const pendingClick = s.backend.pickPoint({
        timeoutMs: 2_000,
        signal: clickController.signal,
      });
      try {
        await s.completePick({ x: 320, y: 180, button: "left" });
        const picked = await pendingClick;
        check(picked !== null, "pickPoint must resolve non-null when user clicks");
        const parsed = parseDeskPickPointResult(picked);
        check(parsed.ok, `pickPoint result invalid: ${parsed.ok ? "" : parsed.error}`);
        check(picked.x === 320 && picked.y === 180, "pickPoint must return clicked coordinates");
      } finally {
        clickController.abort();
        await pendingClick.catch(() => null);
      }

      const cancelController = new AbortController();
      const pendingCancel = s.backend.pickPoint({
        timeoutMs: 2_000,
        signal: cancelController.signal,
      });
      try {
        await s.completePick(null);
        const cancelled = await pendingCancel;
        check(cancelled === null, "pickPoint must resolve null on cancel");
      } finally {
        cancelController.abort();
        await pendingCancel.catch(() => null);
      }
    },
  },
  {
    name: "showRecording displays and clears the recording indicator without throwing",
    async run(s) {
      if (!s.backend.showRecording) return;
      check(
        typeof s.currentRecordingIndicator === "function",
        "providers implementing showRecording must expose currentRecordingIndicator() to certify observable recording-indicator state",
      );
      const state: DeskRecordingState = {
        recordingId: "rec-contract-1",
        label: "FluidGrids recording — Stop",
        since: "2026-12-09T00:00:00.000Z",
        holderKind: "workflow",
      };
      const assertRecordingVisible = (phase: string) => {
        const current = s.currentRecordingIndicator?.() ?? null;
        check(
          current !== null &&
            current.recordingId === state.recordingId &&
            current.label === state.label &&
            current.holderKind === state.holderKind,
          `showRecording must remain active during ${phase}`,
        );
      };
      let unsub: (() => void) | undefined;
      try {
        s.backend.showRecording(state);
        assertRecordingVisible("activation");
        if (s.backend.onRecordInput) {
          unsub = s.backend.onRecordInput(() => {});
          assertRecordingVisible("active record subscription");
        }
        if (s.backend.showIndicator) {
          s.backend.showIndicator({
            stewardId: "s-1",
            stewardName: "Control session",
            since: "2026-12-09T00:00:00.000Z",
          });
          assertRecordingVisible("showIndicator update");
          s.backend.showIndicator(null);
          assertRecordingVisible("showIndicator(null) clear");
        }
        if (s.backend.showViewing) {
          s.backend.showViewing({
            since: "2026-12-09T00:00:00.000Z",
            viewers: ["person"],
          });
          assertRecordingVisible("showViewing update");
          s.backend.showViewing(null);
          assertRecordingVisible("showViewing(null) clear");
        }
      } finally {
        const cleanups: Array<() => void> = [
          () => unsub?.(),
          () => s.backend.showIndicator?.(null),
          () => s.backend.showViewing?.(null),
          () => s.backend.showRecording?.(null),
        ];
        for (const fn of cleanups) {
          try {
            fn();
          } catch {
            // Attempt every teardown step independently so showRecording(null) always runs.
          }
        }
      }
      check(
        s.currentRecordingIndicator() === null,
        "showRecording(null) must clear the recording state",
      );
    },
  },
  {
    name: "showIndicator supports recording mode additively alongside control mode",
    async run(s) {
      if (!s.backend.showIndicator) return;
      const state: DeskIndicatorState = {
        stewardId: "workflow:invoices",
        stewardName: "FluidGrids recording — Stop",
        since: "2026-12-09T00:00:00.000Z",
        holderKind: "workflow",
        mode: "recording",
      };
      try {
        s.backend.showIndicator(state);
        if (s.currentIndicator) {
          const current = s.currentIndicator();
          check(
            current !== null && current.mode === "recording",
            "showIndicator must preserve recording mode rather than dropping it",
          );
        }
      } finally {
        s.backend.showIndicator(null);
      }
      if (s.currentIndicator) {
        check(s.currentIndicator() === null, "showIndicator(null) must clear the indicator state");
      }
    },
  },
  {
    name: "capabilities flags match implemented native record, pick, and indicator hooks",
    async run(s) {
      if (!s.backend.capabilities) return;
      const caps = s.backend.capabilities();
      const parsed = parseDeskProviderCapabilities(caps);
      check(parsed.ok, `capabilities failed validation: ${parsed.ok ? "" : parsed.error}`);
      if (caps.nativeRecordInput === true) {
        check(
          typeof s.backend.onRecordInput === "function",
          "nativeRecordInput: true requires onRecordInput()",
        );
        check(
          caps.recordingIndicator === true && typeof s.backend.showRecording === "function",
          "nativeRecordInput: true requires recordingIndicator: true and showRecording()",
        );
      }
      if (caps.nativePickPoint === true) {
        check(
          typeof s.backend.pickPoint === "function",
          "nativePickPoint: true requires pickPoint()",
        );
      }
      if (caps.recordingIndicator === true) {
        check(
          typeof s.backend.showRecording === "function",
          "recordingIndicator: true requires showRecording()",
        );
      }
    },
  },
];

/** Register every optional BOFF-19528 native record/pick/indicator contract case. */
export function runDeskRecordContractSuite(
  makeSubject: () => DeskRecordContractSubject | Promise<DeskRecordContractSubject>,
  register: (name: string, fn: () => Promise<void>) => void,
): void {
  for (const contractCase of deskRecordContractCases) {
    register(contractCase.name, async () => contractCase.run(await makeSubject()));
  }
}

/** Build a {@link DeskRecordContractSubject} backed by {@link MemoryDeskBackend}. */
export function memoryRecordContractSubject(
  backend: MemoryDeskBackend = createMemoryDeskBackend({
    capabilities: {
      nativeRecordInput: true,
      nativePickPoint: true,
      recordingIndicator: true,
    },
  }),
): DeskRecordContractSubject {
  return {
    backend,
    emitLocalInput: (event) => backend.emitRecordInput(event),
    completePick: (result) => backend.resolvePick(result),
    currentRecordingIndicator: () => backend.recordingState,
    currentIndicator: () => backend.indicatorState,
  };
}
