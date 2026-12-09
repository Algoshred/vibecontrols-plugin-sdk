/**
 * An in-memory desk backend that implements every action of desk contract v3
 * over a small fixture: a few windows and an accessibility tree. It is the
 * fake desk of the shared contract suite (spec 18 §8 item 4), and a backend
 * the UI engine's desk driver can be tested against without a machine.
 *
 * Exported through `@vibecontrols/plugin-sdk/desk/testing`. Test support
 * only: it never touches a real screen, file system or process.
 */
import type {
  DeskAction,
  DeskActionType,
  DeskBounds,
  DeskGetValue,
  DeskIndicatorState,
  DeskMatch,
  DeskPickPointResult,
  DeskProviderCapabilities,
  DeskProviderRecordInput,
  DeskRecordingState,
  DeskSelectorTarget,
  DeskTarget,
  DeskTreeNode,
  DeskTreeSnapshot,
  DeskWindow,
  DeskWindowBinding,
} from "../desk-types/types.js";
import {
  DESK_ACTION_TYPES,
  DESK_V3_LIMITS,
  type DeskActResult,
  type DeskErrorCode,
} from "../desk-types/vocabulary.js";
import type { DeskBackend, DeskBackendResult, DeskPickPointOptions } from "./index.js";

/** A tree node of the fixture, with the application its window belongs to. */
export interface MemoryDeskNode extends DeskTreeNode {
  app: string;
  /** Child item names a `select` may pick, for lists and combo boxes. */
  items?: string[];
  /** `expand` state, for tree items and menus. */
  expanded?: boolean;
  /** A password field: its value is never returned. */
  secret?: boolean;
}

export interface MemoryDeskFixtures {
  windows: DeskWindow[];
  nodes: MemoryDeskNode[];
  /** Applications `open_app` may start. */
  registeredApps: string[];
  /** The origin `secret_fill` checks `expectedOrigin` against. */
  origin: string;
  screenshotPng: Uint8Array;
  /** Stdout for `shell`, by exact command. */
  shellOutput: Record<string, string>;
}

/** A 1x1 transparent PNG. */
const BLANK_PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);

const box = (x: number, y: number, w: number, h: number): DeskBounds => ({ x, y, w, h });

function node(
  ref: string,
  role: string,
  extra: Partial<MemoryDeskNode> & { depth: number },
): MemoryDeskNode {
  return {
    ref,
    role,
    app: "notepad.exe",
    enabled: true,
    visible: true,
    bounds: box(0, 0, 10, 10),
    ...extra,
  };
}

/** A Notepad-like window: an editor, a Save button, a check box, a combo box and a tree item. */
export function defaultMemoryDeskFixtures(): MemoryDeskFixtures {
  return {
    windows: [
      {
        app: "notepad.exe",
        title: "Untitled - Notepad",
        processName: "notepad",
        pid: 4242,
        bounds: box(0, 0, 800, 600),
        state: "normal",
        focused: true,
      },
    ],
    nodes: [
      node("n1", "Window", { name: "Untitled - Notepad", depth: 0, bounds: box(0, 0, 800, 600) }),
      node("n2", "Edit", {
        name: "Text editor",
        automationId: "15",
        value: "",
        depth: 1,
        parentRef: "n1",
        bounds: box(0, 40, 800, 520),
      }),
      node("n3", "Button", {
        name: "Save",
        automationId: "save",
        depth: 1,
        parentRef: "n1",
        bounds: box(700, 570, 80, 24),
      }),
      node("n4", "CheckBox", {
        name: "Word wrap",
        value: "off",
        depth: 1,
        parentRef: "n1",
        bounds: box(10, 570, 120, 24),
      }),
      node("n5", "ComboBox", {
        name: "Encoding",
        value: "UTF-8",
        items: ["UTF-8", "ANSI"],
        depth: 1,
        parentRef: "n1",
        bounds: box(200, 570, 120, 24),
      }),
      node("n6", "TreeItem", {
        name: "Folders",
        expanded: false,
        depth: 1,
        parentRef: "n1",
        bounds: box(400, 570, 120, 24),
      }),
      node("n7", "Edit", {
        name: "Password",
        value: "hidden",
        secret: true,
        depth: 1,
        parentRef: "n1",
        bounds: box(540, 570, 120, 24),
      }),
    ],
    registeredApps: ["notepad.exe", "calc.exe"],
    origin: "https://example.test",
    screenshotPng: BLANK_PNG,
    shellOutput: {},
  };
}

export interface MemoryDeskBackend extends DeskBackend {
  /** Every action that reached the backend, oldest first. Typed text and values are redacted. */
  readonly calls: DeskAction[];
  readonly fixtures: MemoryDeskFixtures;
  /** Written files by confined path. */
  readonly files: Map<string, string>;
  /** Number of active `onRecordInput` subscribers. */
  readonly recordListenerCount: number;
  /** Most recent indicator state set via `showIndicator`, or null. */
  readonly indicatorState: DeskIndicatorState | null;
  /** Most recent recording indicator state set via `showRecording`, or null. */
  readonly recordingState: DeskRecordingState | null;
  /** Emit a simulated local input event to all active `onRecordInput` subscribers. */
  emitRecordInput(event: DeskProviderRecordInput): void;
  /** Resolve the pending `pickPoint` call with a point (or `null` for cancel). */
  resolvePick(result: DeskPickPointResult | null): void;
}

export interface MemoryDeskOptions {
  fixtures?: Partial<MemoryDeskFixtures>;
  /** Defaults to every action of the contract. */
  actions?: readonly DeskActionType[];
  /** Defaults to `ref`, `point`, `window`, `selector` and `text`. */
  capabilities?: Partial<DeskProviderCapabilities>;
  kind?: string;
}

const failure = (
  code: DeskErrorCode,
  message: string,
  detail?: Record<string, unknown>,
): DeskBackendResult => ({
  ok: false,
  error: detail ? { code, message, detail } : { code, message },
});

function wildcard(pattern: string, value: string): boolean {
  const re = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".");
  return new RegExp(`^${re}$`).test(value);
}

function toMatch(n: MemoryDeskNode): DeskMatch {
  const match: DeskMatch = {
    ref: n.ref,
    role: n.role,
    enabled: n.enabled,
    visible: n.visible,
    bounds: { ...n.bounds },
  };
  if (n.name !== undefined) match.name = n.name;
  if (n.automationId !== undefined) match.automationId = n.automationId;
  if (n.className !== undefined) match.className = n.className;
  if (n.value !== undefined && !n.secret) match.value = n.value;
  if (n.window !== undefined) match.window = { ...n.window };
  return match;
}

function toTreeNode(n: MemoryDeskNode): DeskTreeNode {
  const out: DeskTreeNode = { ...toMatch(n), depth: n.depth };
  if (n.parentRef !== undefined) out.parentRef = n.parentRef;
  return out;
}

export function createMemoryDeskBackend(options: MemoryDeskOptions = {}): MemoryDeskBackend {
  const fixtures: MemoryDeskFixtures = { ...defaultMemoryDeskFixtures(), ...options.fixtures };
  // Work on copies so a test's fixture object is never changed.
  const windows = fixtures.windows.map((w) => ({ ...w, bounds: { ...w.bounds } }));
  const nodes = fixtures.nodes.map((n) => ({ ...n, bounds: { ...n.bounds } }));
  const calls: DeskAction[] = [];
  const files = new Map<string, string>();
  const capabilities: DeskProviderCapabilities = {
    actions: [...(options.actions ?? DESK_ACTION_TYPES)],
    targetKinds: options.capabilities?.targetKinds ?? [
      "ref",
      "point",
      "window",
      "selector",
      "text",
    ],
    selectorPlatforms: options.capabilities?.selectorPlatforms ?? ["uia", "ax", "atspi", "css"],
    ...(options.capabilities?.nativeRecordInput !== undefined
      ? { nativeRecordInput: options.capabilities.nativeRecordInput }
      : {}),
    ...(options.capabilities?.nativePickPoint !== undefined
      ? { nativePickPoint: options.capabilities.nativePickPoint }
      : {}),
    ...(options.capabilities?.recordingIndicator !== undefined
      ? { recordingIndicator: options.capabilities.recordingIndicator }
      : {}),
    enforcesExpectedWindow: options.capabilities?.enforcesExpectedWindow ?? true,
  };
  const recordListeners = new Set<(event: DeskProviderRecordInput) => void>();
  let currentIndicator: DeskIndicatorState | null = null;
  let currentRecording: DeskRecordingState | null = null;
  let pendingPick: ((result: DeskPickPointResult | null) => void) | null = null;

  const childrenOf = (refs: Set<string> | null, apps: Set<string>) =>
    nodes.filter((n) =>
      refs === null ? n.parentRef === undefined && apps.has(n.app) : refs.has(n.parentRef ?? ""),
    );

  function bySelector(target: DeskSelectorTarget): MemoryDeskNode[] {
    const scoped = windows.filter(
      (w) =>
        (target.app === undefined || w.app === target.app) &&
        (target.window?.title === undefined ||
          (target.window.titleMatch === "wildcard"
            ? wildcard(target.window.title, w.title)
            : w.title === target.window.title)) &&
        (target.window?.processName === undefined || w.processName === target.window.processName),
    );
    const apps = new Set(scoped.map((w) => w.app));
    let current: MemoryDeskNode[] = [];
    let parents: Set<string> | null = null;
    for (const step of target.path) {
      const matching = childrenOf(parents, apps).filter(
        (n) =>
          n.role === step.role &&
          (step.name === undefined || n.name === step.name) &&
          (step.automationId === undefined || n.automationId === step.automationId) &&
          (step.className === undefined || n.className === step.className),
      );
      current = step.index === undefined ? matching : matching.slice(step.index, step.index + 1);
      parents = new Set(current.map((n) => n.ref));
    }
    return current;
  }

  function candidates(target: DeskTarget): MemoryDeskNode[] {
    switch (target.by) {
      case "ref":
        return nodes.filter((n) => n.ref === target.ref);
      case "point": {
        const inside = nodes.filter(
          (n) =>
            target.x >= n.bounds.x &&
            target.y >= n.bounds.y &&
            target.x < n.bounds.x + n.bounds.w &&
            target.y < n.bounds.y + n.bounds.h,
        );
        const deepest = Math.max(-1, ...inside.map((n) => n.depth));
        return inside.filter((n) => n.depth === deepest);
      }
      case "window": {
        const apps = new Set(
          windows
            .filter(
              (w) =>
                w.app === target.app && (target.title === undefined || w.title === target.title),
            )
            .map((w) => w.app),
        );
        return nodes.filter((n) => n.parentRef === undefined && apps.has(n.app));
      }
      case "selector":
        return bySelector(target);
      case "text": {
        const found = nodes.filter((n) =>
          target.match === "contains"
            ? (n.name ?? "").includes(target.text)
            : n.name === target.text,
        );
        return target.occurrence === undefined
          ? found
          : found.slice(target.occurrence, target.occurrence + 1);
      }
      case "image":
        return [];
    }
  }

  /** Exactly one element, or the contract's TARGET_NOT_FOUND with the match count. */
  function one(target: DeskTarget): MemoryDeskNode | DeskBackendResult {
    const found = candidates(target);
    if (found.length === 1 && found[0]) return found[0];
    return failure(
      "TARGET_NOT_FOUND",
      found.length === 0
        ? "no element matches the target"
        : `${found.length} elements match the target`,
      { matches: found.length, candidates: found.slice(0, 5).map(toMatch) },
    );
  }

  const isNode = (value: MemoryDeskNode | DeskBackendResult): value is MemoryDeskNode =>
    "ref" in value;

  const shot = (): DeskBackendResult => ({ ok: true, screenshotPng: fixtures.screenshotPng });

  function withOne(
    target: DeskTarget | undefined,
    act: (n: MemoryDeskNode | null) => DeskBackendResult,
  ): DeskBackendResult {
    if (!target) return act(null);
    // A point target needs no element: the click lands on the screen.
    if (target.by === "point") return act(candidates(target)[0] ?? null);
    const found = one(target);
    return isNode(found) ? act(found) : found;
  }

  function snapshot(action: Extract<DeskAction, { type: "snapshot" }>): DeskBackendResult {
    const hasOptions =
      action.scope !== undefined ||
      action.depth !== undefined ||
      action.attributes !== undefined ||
      action.maxNodes !== undefined;
    if (!hasOptions) {
      // The version 2 shape this fake has always had: a flat node list.
      return {
        ok: true,
        snapshot: nodes.map((n) => ({ ref: n.ref, role: n.role, name: n.name ?? "" })),
      };
    }
    let pool = nodes;
    let window: DeskWindow | undefined;
    const scope = action.scope;
    if (scope && "target" in scope) {
      const root = one(scope.target);
      if (!isNode(root)) return root;
      // Collect the subtree until it stops growing: fixtures may list a
      // child before its parent.
      const keep = new Set([root.ref]);
      for (let grew = true; grew;) {
        grew = false;
        for (const n of nodes) {
          if (n.parentRef && keep.has(n.parentRef) && !keep.has(n.ref)) {
            keep.add(n.ref);
            grew = true;
          }
        }
      }
      pool = nodes.filter((n) => keep.has(n.ref));
    } else if (scope) {
      const w = windows.find(
        (x) =>
          (scope.app === undefined || x.app === scope.app) &&
          (scope.title === undefined || x.title === scope.title),
      );
      if (!w) return failure("TARGET_NOT_FOUND", "no window matches the scope", { matches: 0 });
      window = { ...w };
      pool = nodes.filter((n) => n.app === w.app);
    }
    const maxNodes = action.maxNodes ?? DESK_V3_LIMITS.snapshotNodesDefault;
    const deep = pool.filter((n) => action.depth === undefined || n.depth < action.depth);
    const tree: DeskTreeSnapshot = {
      format: "desk-tree-v1",
      nodes: deep.slice(0, maxNodes).map(toTreeNode),
      truncated: deep.length > maxNodes,
    };
    if (window) tree.window = window;
    return { ok: true, snapshot: tree };
  }

  function get(n: MemoryDeskNode, what: Extract<DeskAction, { type: "get" }>): DeskGetValue {
    switch (what.what) {
      case "text":
      case "value":
        return n.secret ? null : (n.value ?? null);
      case "name":
        return n.name ?? null;
      case "state":
        return n.enabled;
      case "bounds":
        return { ...n.bounds };
      case "attributes": {
        const all: Record<string, string> = { role: n.role };
        if (n.automationId !== undefined) all["automationId"] = n.automationId;
        if (n.className !== undefined) all["className"] = n.className;
        const wanted = what.attributes;
        return wanted
          ? Object.fromEntries(Object.entries(all).filter(([k]) => wanted.includes(k)))
          : all;
      }
    }
  }

  function windowsOf(app: string, title?: string): DeskWindow[] {
    return windows.filter((w) => w.app === app && (title === undefined || w.title === title));
  }

  function matchesExpectedWindow(
    binding: DeskWindowBinding,
    targetNode: MemoryDeskNode | null,
  ): boolean {
    const focused = windows.find((w) => w.focused && w.state !== "minimized");
    if (!focused) return false;
    if (focused.app.toLowerCase() !== binding.app.toLowerCase()) return false;
    if ((focused.processName ?? "").toLowerCase() !== binding.processName.toLowerCase()) {
      return false;
    }
    if (binding.windowTitle !== undefined && focused.title !== binding.windowTitle) return false;
    if (targetNode) {
      if (targetNode.app.toLowerCase() !== binding.app.toLowerCase()) return false;
      const appWindows = windows.filter(
        (w) => w.app.toLowerCase() === targetNode.app.toLowerCase(),
      );
      if (targetNode.window) {
        const proc =
          targetNode.window.processName ??
          (appWindows.length === 1 ? appWindows[0]?.processName : undefined);
        if ((proc ?? "").toLowerCase() !== binding.processName.toLowerCase()) return false;
        if (binding.windowTitle !== undefined) {
          const title =
            targetNode.window.title ?? (appWindows.length === 1 ? appWindows[0]?.title : undefined);
          if (title !== binding.windowTitle) return false;
        }
      } else if (appWindows.length !== 1 || appWindows[0] !== focused) {
        return false;
      }
    }
    return true;
  }

  function run(action: DeskAction, confined: { path?: string; cwd?: string }): DeskBackendResult {
    switch (action.type) {
      case "screenshot":
        return shot();
      case "snapshot":
        return snapshot(action);
      case "click":
      case "scroll":
        return withOne(action.target, () => shot());
      case "type":
        return withOne(action.target, (n) => {
          if (action.expectedWindow && !matchesExpectedWindow(action.expectedWindow, n)) {
            return failure(
              "ORIGIN_MISMATCH",
              `the target window does not match ${action.expectedWindow.app}`,
            );
          }
          if (n && !n.secret) n.value = `${n.value ?? ""}${action.text}`;
          return shot();
        });
      case "secret_fill":
        return withOne(action.target, () =>
          action.expectedOrigin === fixtures.origin
            ? { ok: true }
            : failure("ORIGIN_MISMATCH", `the focused window is not ${action.expectedOrigin}`),
        );
      case "key":
        return shot();
      case "navigate":
        return /^https?:\/\//.test(action.url)
          ? shot()
          : failure("URL_BLOCKED", `navigation to ${action.url} is blocked`);
      case "focus_window": {
        const found = windowsOf(action.app, action.title);
        if (found.length === 0)
          return failure("TARGET_NOT_FOUND", `no ${action.app} window`, { matches: 0 });
        for (const w of windows) w.focused = w === found[0];
        return shot();
      }
      case "shell":
        return { ok: true, text: fixtures.shellOutput[action.command] ?? "" };
      case "read_file": {
        const content = confined.path === undefined ? undefined : files.get(confined.path);
        return content === undefined
          ? failure("TARGET_NOT_FOUND", `${action.path} does not exist`, { matches: 0 })
          : { ok: true, text: content.slice(0, action.maxBytes) };
      }
      case "write_file":
        if (confined.path !== undefined) files.set(confined.path, action.content);
        return { ok: true };
      case "find": {
        const max = action.max ?? DESK_V3_LIMITS.findMaxDefault;
        const found = candidates(action.target);
        return {
          ok: true,
          matches: found.slice(0, max).map(toMatch),
          truncated: found.length > max,
        };
      }
      case "get":
        return withOne(action.target, (n) => (n ? { ok: true, value: get(n, action) } : shot()));
      case "invoke":
        return withOne(action.target, () => ({ ok: true }));
      case "set_value":
        return withOne(action.target, (n) => {
          if (n) n.value = action.value;
          return { ok: true };
        });
      case "toggle":
        return withOne(action.target, (n) => {
          if (!n) return { ok: true };
          n.value = action.state ?? (n.value === "on" ? "off" : "on");
          return { ok: true, value: n.value };
        });
      case "select":
        return withOne(action.target, (n) => {
          if (!n || action.item === undefined) return { ok: true };
          if (!n.items?.includes(action.item)) {
            return failure("TARGET_NOT_FOUND", `no item ${action.item}`, { matches: 0 });
          }
          n.value = action.item;
          return { ok: true };
        });
      case "expand":
        return withOne(action.target, (n) => {
          if (n) n.expanded = (action.state ?? "expanded") === "expanded";
          return { ok: true };
        });
      case "list_windows":
        return {
          ok: true,
          windows: windows
            .filter((w) => action.app === undefined || w.app === action.app)
            .slice(0, DESK_V3_LIMITS.listWindowsMax)
            .map((w) => ({ ...w })),
        };
      case "open_app": {
        if (!fixtures.registeredApps.includes(action.app)) {
          return failure("TARGET_NOT_FOUND", `${action.app} is not a registered application`, {
            matches: 0,
          });
        }
        if (windowsOf(action.app).length === 0) {
          windows.push({
            app: action.app,
            title: action.waitForTitle ?? action.app,
            bounds: box(0, 0, 640, 480),
            state: "normal",
            focused: false,
          });
        }
        return { ok: true, windows: windowsOf(action.app).map((w) => ({ ...w })) };
      }
      case "close_app": {
        const closing = windowsOf(action.app, action.title);
        if (closing.length === 0) {
          return failure("TARGET_NOT_FOUND", `no ${action.app} window`, { matches: 0 });
        }
        for (const w of closing) windows.splice(windows.indexOf(w), 1);
        return { ok: true };
      }
      case "window_state": {
        const found = windowsOf(action.app, action.title);
        if (found.length === 0) {
          return failure("TARGET_NOT_FOUND", `no ${action.app} window`, { matches: 0 });
        }
        for (const w of found) w.state = action.state;
        return { ok: true, windows: found.map((w) => ({ ...w })) };
      }
      case "highlight": {
        const found = one(action.target);
        return isNode(found) ? { ok: true, matches: [toMatch(found)] } : found;
      }
    }
  }

  return {
    kind: options.kind ?? "memory",
    actions: capabilities.actions,
    calls,
    fixtures,
    files,
    get recordListenerCount() {
      return recordListeners.size;
    },
    get indicatorState() {
      return currentIndicator;
    },
    get recordingState() {
      return currentRecording;
    },
    capabilities: () => ({
      actions: [...capabilities.actions],
      targetKinds: [...capabilities.targetKinds],
      selectorPlatforms: [...capabilities.selectorPlatforms],
      ...(capabilities.nativeRecordInput !== undefined
        ? { nativeRecordInput: capabilities.nativeRecordInput }
        : {}),
      ...(capabilities.nativePickPoint !== undefined
        ? { nativePickPoint: capabilities.nativePickPoint }
        : {}),
      ...(capabilities.recordingIndicator !== undefined
        ? { recordingIndicator: capabilities.recordingIndicator }
        : {}),
      ...(capabilities.enforcesExpectedWindow !== undefined
        ? { enforcesExpectedWindow: capabilities.enforcesExpectedWindow }
        : {}),
    }),
    async act(action, { paths }) {
      calls.push(redact(action));
      return run(action, paths);
    },
    onRecordInput(listener) {
      recordListeners.add(listener);
      return () => {
        recordListeners.delete(listener);
      };
    },
    emitRecordInput(event) {
      for (const listener of [...recordListeners]) {
        listener(event);
      }
    },
    pickPoint(pickOptions: DeskPickPointOptions) {
      if (
        pickOptions.signal?.aborted ||
        !Number.isFinite(pickOptions.timeoutMs) ||
        pickOptions.timeoutMs <= 0 ||
        pickOptions.timeoutMs > DESK_V3_LIMITS.pickTimeoutMaxMs
      ) {
        return Promise.resolve(null);
      }
      if (pendingPick) {
        const previous = pendingPick;
        pendingPick = null;
        previous(null);
      }
      return new Promise<DeskPickPointResult | null>((resolve) => {
        let settled = false;
        const finish = (result: DeskPickPointResult | null) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (pickOptions.signal) {
            pickOptions.signal.removeEventListener("abort", onAbort);
          }
          if (pendingPick === finish) pendingPick = null;
          resolve(result);
        };
        const onAbort = () => finish(null);
        const timer = setTimeout(() => finish(null), pickOptions.timeoutMs);
        if (pickOptions.signal) {
          pickOptions.signal.addEventListener("abort", onAbort, { once: true });
        }
        pendingPick = finish;
      });
    },
    resolvePick(result) {
      const resolve = pendingPick;
      pendingPick = null;
      resolve?.(result);
    },
    showIndicator(state) {
      currentIndicator = state ? { ...state } : null;
    },
    showRecording(state) {
      currentRecording = state ? { ...state } : null;
    },
  };
}

/** History never keeps typed text or a set value. */
function redact(action: DeskAction): DeskAction {
  if (action.type === "type") return { ...action, text: "[redacted]" };
  if (action.type === "set_value") return { ...action, value: "[redacted]" };
  return { ...action };
}

/** Type guard used by tests that read v3 result fields. */
export function isDeskTreeSnapshot(value: DeskActResult["snapshot"]): value is DeskTreeSnapshot {
  return (
    typeof value === "object" &&
    value !== null &&
    "format" in value &&
    value.format === "desk-tree-v1"
  );
}
