/**
 * Desk contract v3 types (fluidgrids-specs `product/specs/rpa/contracts/desk-contract-v3.md`).
 *
 * Types only: this file has no runtime code and no `node:*` import, so the
 * browser extension, the UI engine and front ends can import it through
 * `@vibecontrols/plugin-sdk/desk-types`.
 *
 * Compatibility (contract section 2): the 12 version 2 actions, the 3 version
 * 2 target kinds and the 10 version 2 error codes are unchanged. Every v3
 * shape is optional for callers and providers.
 */

// ---------------------------------------------------------------------------
// Targets (contract section 4)
// ---------------------------------------------------------------------------

/** Screen pixels, per-monitor aware. */
export interface DeskBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The accessibility interface a selector path is written for. */
export type DeskSelectorPlatform = "uia" | "ax" | "atspi" | "css";

export interface DeskSelectorNode {
  /** UIA ControlType ("Button"), AX role ("AXButton"), AT-SPI role ("push button") or an ARIA role for css. */
  role: string;
  name?: string;
  /** UIA AutomationId, AX identifier, DOM id or test id. */
  automationId?: string;
  className?: string;
  /** 0-based position among the siblings that match this node's other conditions. */
  index?: number;
  /** css only: the CSS selector the phase 1 generator produced for the final node. */
  css?: string;
}

export interface DeskSelectorTarget {
  by: "selector";
  /** Windows exe name, macOS bundle id, X11 WM_CLASS, or omitted for the browser. */
  app?: string;
  window?: {
    title?: string;
    /** "exact" (default) or "wildcard" (`*` and `?`). Never a regular expression. */
    titleMatch?: "exact" | "wildcard";
    class?: string;
    processName?: string;
  };
  /** From the window down to the element: 1 to 32 nodes. */
  path: DeskSelectorNode[];
  platform: DeskSelectorPlatform;
}

/** desk-vision only. Matched on the masked screenshot, never an unmasked copy. */
export interface DeskImageTarget {
  by: "image";
  /** PNG of the element, base64, at most 64 KiB decoded and 256 by 256 pixels. */
  pngBase64: string;
  /** Match threshold, 0.5 to 1. Default 0.9. */
  threshold?: number;
  /** Search region in screen pixels. Default: the focused window. */
  region?: DeskBounds;
  /** Scale at recording time (1 = 100 percent), so the desk can rescale. */
  recordedScale?: number;
}

export interface DeskTextTarget {
  by: "text";
  /** 1 to 256 characters. */
  text: string;
  match?: "exact" | "contains";
  /** 0-based occurrence when the text appears more than once. */
  occurrence?: number;
  /** "accessibility" reads the tree; "ocr" reads pixels (desk-vision). Default: the desk chooses. */
  source?: "accessibility" | "ocr";
  region?: DeskBounds;
}

/** The three version 2 target kinds, unchanged. */
export type DeskV2Target =
  /** Accessibility-tree ref from the last `snapshot` or `find`. Preferred. */
  | { by: "ref"; ref: string }
  /** Pixels. Fallback only: pixel targets break when layout shifts. */
  | { by: "point"; x: number; y: number }
  /** Desktop providers only. */
  | { by: "window"; app: string; title?: string };

export type DeskTarget = DeskV2Target | DeskSelectorTarget | DeskImageTarget | DeskTextTarget;

export type DeskTargetKind = DeskTarget["by"];

// ---------------------------------------------------------------------------
// Actions (contract section 5)
// ---------------------------------------------------------------------------

/** The 12 version 2 actions, generic over the target type they accept. */
type DeskBaseAction<T> =
  | { type: "screenshot" }
  | { type: "snapshot" }
  | {
      type: "click";
      target: T;
      button?: "left" | "right";
      count?: 1 | 2;
    }
  | { type: "type"; target?: T; text: string }
  /** Resolved on the desk side; the value never appears in a result, log or frame. */
  | {
      type: "secret_fill";
      target: T;
      secretRef: string;
      expectedOrigin: string;
    }
  | { type: "key"; keys: string[] }
  | { type: "scroll"; target?: T; dx: number; dy: number }
  | { type: "navigate"; url: string }
  | { type: "focus_window"; app: string; title?: string }
  | { type: "shell"; command: string; cwd?: string; timeoutMs: number }
  | { type: "read_file"; path: string; maxBytes: number }
  | { type: "write_file"; path: string; content: string };

/** The version 2 vocabulary exactly as it was before contract v3. */
export type DeskV2Action = DeskBaseAction<DeskV2Target>;

/** `snapshot` options (section 5.2). Any option switches the result to the `desk-tree-v1` format. */
export interface DeskSnapshotOptions {
  scope?: { app?: string; title?: string } | { target: DeskTarget };
  /** 1 to 64. */
  depth?: number;
  /** At most 32 names. */
  attributes?: string[];
  /** 1 to 5,000, default 2,000. */
  maxNodes?: number;
}

export type DeskSnapshotAction = { type: "snapshot" } & DeskSnapshotOptions;

export type DeskGetWhat = "text" | "value" | "name" | "state" | "bounds" | "attributes";

export type DeskWindowState = "normal" | "minimized" | "maximized";

/** The 12 actions contract v3 appends, in `DESK_ACTION_TYPES` order. */
export type DeskV3Action =
  | { type: "find"; target: DeskTarget; max?: number }
  | { type: "get"; target: DeskTarget; what: DeskGetWhat; attributes?: string[] }
  | { type: "invoke"; target: DeskTarget }
  /** Never used for a secret: secrets go through `secret_fill`. */
  | { type: "set_value"; target: DeskTarget; value: string }
  | { type: "toggle"; target: DeskTarget; state?: "on" | "off" }
  | { type: "select"; target: DeskTarget; item?: string }
  | { type: "expand"; target: DeskTarget; state?: "expanded" | "collapsed" }
  | { type: "list_windows"; app?: string }
  /** A registered application only, never a path or a command line; arguments are an argument vector. */
  | { type: "open_app"; app: string; args?: string[]; waitForTitle?: string }
  /** A polite close. There is no forced kill in v3. */
  | { type: "close_app"; app: string; title?: string }
  | { type: "window_state"; app: string; title?: string; state: DeskWindowState }
  /** Draws an outline on the machine's screen. Never acts. */
  | { type: "highlight"; target: DeskTarget; durationMs?: number };

/** Desktop window binding verified immediately before typing sensitive input (P2-17c, contract section 7.4). */
export interface DeskWindowBinding {
  app: string;
  processName: string;
  windowTitle?: string;
}

/** `type` action with optional v3 desktop window binding (P2-17c). */
export type DeskTypeAction = {
  type: "type";
  target?: DeskTarget;
  text: string;
  /** Optional desktop window binding verified before typing; mismatch fails closed without typing. */
  expectedWindow?: DeskWindowBinding;
};

export type DeskAction =
  | Exclude<DeskBaseAction<DeskTarget>, { type: "snapshot" | "type" }>
  | DeskSnapshotAction
  | DeskTypeAction
  | DeskV3Action;

export type DeskActionType = DeskAction["type"];
export type DeskV2ActionType = DeskV2Action["type"];
export type DeskV3ActionType = DeskV3Action["type"];

// ---------------------------------------------------------------------------
// Results (section 5.1)
// ---------------------------------------------------------------------------

/** Window metadata identifying the window that owns a matched element (P2-17c / BOFF-19528). */
export interface DeskMatchWindow {
  app?: string;
  title?: string;
  processName?: string;
  className?: string;
}

export interface DeskMatch {
  /** Usable as a `ref` target until the next snapshot or find in this desk. */
  ref: string;
  role: string;
  name?: string;
  automationId?: string;
  className?: string;
  /** Only for get-safe roles; never a password field's value. */
  value?: string;
  enabled: boolean;
  visible: boolean;
  bounds: DeskBounds;
  /** The selector that finds this element on its own (what the recorder stores). */
  selector?: DeskSelectorTarget;
  /** Optional window metadata for the window owning this element. */
  window?: DeskMatchWindow;
}

export interface DeskWindow {
  app: string;
  title: string;
  processName?: string;
  pid?: number;
  bounds: DeskBounds;
  state: DeskWindowState;
  focused: boolean;
}

export interface DeskTreeNode extends DeskMatch {
  depth: number;
  parentRef?: string;
}

/** The `snapshot` result for a request with any v3 option. */
export interface DeskTreeSnapshot {
  format: "desk-tree-v1";
  nodes: DeskTreeNode[];
  truncated: boolean;
  window?: DeskWindow;
}

export type DeskGetValue = string | boolean | number | DeskBounds | Record<string, string> | null;

// ---------------------------------------------------------------------------
// Capabilities (section 6)
// ---------------------------------------------------------------------------

export interface DeskCapabilities {
  deskContractVersion: 3;
  /** Every action this desk runs. */
  actions: DeskActionType[];
  targetKinds: DeskTargetKind[];
  selectorPlatforms: DeskSelectorPlatform[];
  /** UI script versions and desktop schema hashes the `run` entry accepts. */
  scriptVersions: number[];
  scriptSchemaHashes: string[];
  recorder: boolean;
  stream: boolean;
  /** The machine's local `desk.allow-shell` setting. */
  allowShell: boolean;
  sessions: boolean;
  /** Optional: provider implements `onRecordInput` for native local recording (BOFF-19528). */
  nativeRecordInput?: boolean;
  /** Optional: provider implements `pickPoint` for native click interception (BOFF-19528). */
  nativePickPoint?: boolean;
  /** Optional: provider implements the on-screen "being recorded" indicator (BOFF-19528). */
  recordingIndicator?: boolean;
  /**
   * Optional: provider verifies `expectedWindow` immediately before injecting
   * text for `type` actions (P2-17c). The guard refuses a bound `type` action
   * fail-closed with `UNSUPPORTED_ON_DESK` unless this is `true`.
   */
  enforcesExpectedWindow?: boolean;
}

/** What one provider reports; the meta plugin adds the meta-level fields. */
export type DeskProviderCapabilities = Pick<
  DeskCapabilities,
  | "actions"
  | "targetKinds"
  | "selectorPlatforms"
  | "nativeRecordInput"
  | "nativePickPoint"
  | "recordingIndicator"
  | "enforcesExpectedWindow"
>;

// ---------------------------------------------------------------------------
// Consent subjects (section 8)
// ---------------------------------------------------------------------------

export type DeskSubjectKind = "steward" | "workflow" | "fluidgrids_automation";

export interface DeskSubject {
  subjectKind: DeskSubjectKind;
  /** Steward id, workflow key, or the workspace id for fluidgrids_automation. */
  subjectRef: string;
  /** For workflow: the workflow version the person approves. */
  subjectVersion?: string;
  /** Shown to the person at the machine. */
  displayName: string;
  /** The automation grant (private agents) or the Steward grant. */
  grantId?: string;
  grantVersion?: string;
  /** Apps the subject asks to act in; the person may approve fewer. */
  apps: string[];
}

// ---------------------------------------------------------------------------
// The run entry (section 7)
// ---------------------------------------------------------------------------

export type DeskScreenshotMode = "failure" | "every_step" | "off";

export interface DeskRunCheckpoint {
  stepIndex: number;
  /** Never holds a secret or a secret reference. */
  vars: Record<string, unknown>;
}

export interface DeskRunRequest {
  deskContractVersion: 3;
  /** The capability job id from wspace-vibecontrols-svc. */
  jobId: string;
  /** The session the script runs in ("default" in existing-session mode). */
  deskId: string;
  provider?: string;
  /** Decimal string on the wire, from the lease authority. */
  fencingToken: string;
  idempotencyKey: string;
  subject: DeskSubject;
  /** A desktop UI script object. Never JSON text on this path. */
  script: Record<string, unknown>;
  /** Must be in `capabilities().scriptSchemaHashes`. */
  schemaHash: string;
  /** Evaluated values. Never a secret: secrets are references. */
  inputs?: Record<string, unknown>;
  secretRefs?: Array<{ stepId: string; ref: string }>;
  allowShell: boolean;
  /** Default "failure". */
  screenshots: DeskScreenshotMode;
  /** 1,000 to 14,400,000 ms (4 hours). */
  timeoutMs: number;
  stepTimeoutMs?: number;
  startAtStep?: number;
  checkpoint?: DeskRunCheckpoint;
}

/** A desk or engine error as events and run results carry it. */
export interface DeskJobError {
  code: string;
  message: string;
  detail?: Record<string, unknown>;
}

/** The answer to `desk.run`, sent within 2 seconds. */
export interface DeskRunAck {
  jobId: string;
  accepted: boolean;
  /** A repeated idempotency key: this is the first answer again. */
  replay?: true;
  error?: DeskJobError;
}

export type DeskRunStatus = "succeeded" | "failed" | "cancelled";

export type DeskJobEvent =
  | { kind: "started"; at: string; sessionKey: string; provider: string; stepCount: number }
  | { kind: "step_started"; stepId: string; stepPath: string; action: string; at: string }
  | {
      kind: "step_succeeded";
      stepId: string;
      stepPath: string;
      durationMs: number;
      resolvedBy?: string;
    }
  | {
      kind: "step_failed";
      stepId: string;
      stepPath: string;
      durationMs: number;
      error: DeskJobError;
    }
  | { kind: "step_warning"; stepId: string; code: string; message: string }
  | {
      kind: "log";
      level: "debug" | "info" | "warn" | "error";
      message: string;
      stepId?: string;
    }
  | { kind: "checkpoint"; stepIndex: number; vars: Record<string, unknown> }
  | {
      kind: "screenshot";
      stepId: string;
      reason: "failure" | "step";
      mime: "image/jpeg" | "image/png";
      dataBase64: string;
    }
  | { kind: "paused"; reason: "takeover" | "user_input"; stepId: string; at: string }
  | { kind: "resumed"; at: string }
  | {
      kind: "finished";
      status: DeskRunStatus;
      outputs?: Record<string, unknown>;
      error?: DeskJobError;
      failedStep?: string;
      stepCount: number;
      durationMs: number;
    };

export type DeskJobEventKind = DeskJobEvent["kind"];

/** One upward `desk.job.event` message. `seq` starts at 1 and rises by one. */
export interface DeskJobEventEnvelope {
  jobId: string;
  seq: number;
  event: DeskJobEvent;
}

export interface DeskCancelRequest {
  jobId: string;
  reason?: string;
}

/** `desk.resume`: hands a paused job back with a new token (section 10.1). */
export interface DeskResumeRequest {
  jobId: string;
  fencingToken: string;
  /**
   * After a takeover during a `secret_fill` whose reference was already
   * redeemed: one fresh one-time reference for the step `paused` named. The
   * desk uses it in place of the spent one when it re-runs the step. Absent
   * otherwise (section 10.1).
   */
  secretRefs?: Array<{ stepId: string; ref: string }>;
}

// ---------------------------------------------------------------------------
// Sessions (section 9)
// ---------------------------------------------------------------------------

export type DeskHolderKind = "workflow" | "steward" | "person";

export interface DeskSession {
  /** The deskId a request uses for this session ("default" in existing-session mode). */
  sessionKey: string;
  kind: "console" | "rdp" | "x11" | "aqua" | "browser";
  user?: string;
  display?: string;
  interactive: boolean;
  locked: boolean;
  width: number;
  height: number;
  scale: number;
  busy: { jobId?: string; holderKind?: DeskHolderKind } | null;
  /** Operating-system permissions the desk needs and does not have. */
  missingPermissions: string[];
}

// ---------------------------------------------------------------------------
// Frame stream and takeover input (section 10)
// ---------------------------------------------------------------------------

export interface DeskStreamStart {
  streamId: string;
  sessionKey: string;
  viewer: { holderKind: DeskHolderKind; holderRef: string };
  /** At most 5. */
  maxFps?: number;
  /** At most 1,280. */
  maxWidth?: number;
  /** At most 60. */
  quality?: number;
}

export interface DeskStreamStop {
  streamId: string;
}

export type DeskPointerButton = "left" | "right" | "middle";

/** Coordinates are in frame pixels; the desk scales them to the screen. */
export type DeskInputEvent =
  | { kind: "pointer_move"; x: number; y: number }
  | {
      kind: "pointer_down" | "pointer_up";
      x: number;
      y: number;
      button: DeskPointerButton;
    }
  | { kind: "wheel"; x: number; y: number; dx: number; dy: number }
  /** Logical key names, as `key`. */
  | { kind: "key_down" | "key_up"; key: string }
  /** At most 1,000 characters. */
  | { kind: "text"; text: string };

export interface DeskInputCommand {
  streamId: string;
  sessionKey: string;
  fencingToken: string;
  /** At most 100 events. */
  events: DeskInputEvent[];
}

/** The JSON header of one binary `desk.stream.frame` message. */
export interface DeskFrameHeader {
  t: "desk.stream.frame";
  streamId: string;
  seq: number;
  ts: number;
  w: number;
  h: number;
}

// ---------------------------------------------------------------------------
// Recorder events (section 12)
// ---------------------------------------------------------------------------

export interface DeskRecordEvent {
  recordingId: string;
  seq: number;
  event: {
    kind: "pointer" | "key" | "text" | "window";
    at: string;
    target?: DeskMatch;
    cropPngBase64?: string;
    nearbyText?: string;
  };
}

// ---------------------------------------------------------------------------
// Native recording input, click picker, and on-screen indicators (BOFF-19528)
// ---------------------------------------------------------------------------

/**
 * A point on the virtual desktop in signed screen pixels (`-32_767..32_767`,
 * matching `DeskBounds` so monitors positioned left of or above the primary
 * display are representable).
 */
export interface DeskPoint {
  x: number;
  y: number;
}

/** Result of native click-interception picking (`pickPoint`), in signed virtual-desktop pixels. */
export interface DeskPickPointResult extends DeskPoint {
  button?: DeskPointerButton;
}

/** Coarse local user input reported by `onUserInput` (never injected input). */
export interface DeskUserInput {
  kind: "pointer" | "keyboard";
}

/**
 * Authoritative password-field classification reported by a native desktop
 * provider's accessibility API (Windows UIA `IsPassword`, macOS
 * `AXSecureTextField`, X11/AT-SPI `STATE_SENSITIVE` / `ROLE_PASSWORD_TEXT`).
 */
export type DeskFieldSecret = "secret" | "plain" | "unknown";

/**
 * Detailed local user input emitted by a desktop provider's `onRecordInput`
 * hook for `vibe-plugin-desk`'s recorder (BOFF-19528, contract section 17).
 * Providers must filter out synthetic/injected events (`LLMHF_INJECTED`,
 * `LLKHF_INJECTED`, XTEST, CGEventSource synthetic flags).
 */
export type DeskProviderRecordInput =
  | {
      kind: "pointer";
      /** Signed virtual-desktop pixel coordinate (`-32_767..32_767`), supporting multi-monitor layouts. */
      x: number;
      /** Signed virtual-desktop pixel coordinate (`-32_767..32_767`), supporting multi-monitor layouts. */
      y: number;
      button: DeskPointerButton;
      /** Present with value 2 for a double click (1 or omitted for a single click). */
      count?: 1 | 2;
      /** Optional ISO-8601 timestamp when the provider observed the input. */
      at?: string;
    }
  | {
      kind: "key";
      /** 1 to 8 logical key names, each at most 32 characters (e.g. ["Enter"], ["ctrl", "s"]). */
      keys: string[];
      /** Optional ISO-8601 timestamp when the provider observed the input. */
      at?: string;
    }
  | {
      kind: "text";
      /** 1 to 1,000 characters typed locally by the person. */
      text: string;
      /** Authoritative OS accessibility password-field classification for DR10 masking. */
      fieldSecret?: DeskFieldSecret;
      /**
       * Legacy boolean form of `fieldSecret` (`true` = `"secret"`, `false` = `"plain"`).
       * Prefer `fieldSecret` in new providers; `resolveDeskFieldSecret` reads both fail-closed.
       */
      secret?: boolean;
      /** Optional ISO-8601 timestamp when the provider observed the input. */
      at?: string;
    }
  | {
      kind: "window";
      /** Foreground application identifier (exe name, bundle id, or WM_CLASS). */
      app: string;
      /** Optional foreground window title (untrusted screen text, DR11). */
      title?: string;
      /** Optional OS process name. */
      processName?: string;
      /** Optional ISO-8601 timestamp when the provider observed the window change. */
      at?: string;
    };

/** Mode for an on-screen desk indicator banner/overlay (BOFF-19528). */
export type DeskIndicatorMode = "control" | "viewing" | "recording";

/**
 * What the "in control" (or unified) on-screen indicator shows; null hides it.
 * Absent `mode` defaults to `"control"`.
 */
export interface DeskIndicatorState {
  stewardId: string;
  stewardName: string;
  /** ISO-8601 time the session started. */
  since: string;
  holderKind?: "workflow";
  /** Optional indicator mode; defaults to `"control"` when omitted. */
  mode?: DeskIndicatorMode;
}

/**
 * What the "being viewed" live-view indicator shows; null hides it (contract section 10).
 */
export interface DeskViewingState {
  /** ISO-8601 time the first running stream started. */
  since: string;
  /** Holder kind of each running stream's viewer. */
  viewers: DeskHolderKind[];
}

/**
 * What the "being recorded" on-screen indicator shows; null hides it (BOFF-19528).
 * Independent of `showIndicator` and `showViewing` so providers can show
 * control, live-view, and recording states (e.g. "FluidGrids recording — Stop")
 * simultaneously without clobbering one another.
 */
export interface DeskRecordingState {
  recordingId: string;
  /** Display label shown on screen (e.g. "FluidGrids recording"). */
  label: string;
  /** ISO-8601 time the recording started. */
  since: string;
  holderKind: "workflow" | "steward";
}
