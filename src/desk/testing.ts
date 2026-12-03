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
import type { DeskAction, DeskActionType, DeskTarget } from "../desk-types/types.js";
import {
  DESK_ACTION_TYPES,
  DESK_CONTRACT_VERSION,
  DESK_ERROR_CODES,
  type DeskActResult,
  isDeskErrorCode,
} from "../desk-types/vocabulary.js";
import { type DeskBackend, type DeskGuardOptions, createDeskGuard } from "./index.js";
import { isDeskTreeSnapshot } from "./memory-backend.js";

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
