/**
 * Desk contract constants: the version, the action and error vocabularies, the
 * version 2 error mapping, the bridge command names and the limits (desk
 * contract v3 sections 2, 5, 11, 12 and 13). Browser-safe: no `node:*` import.
 *
 * The same vocabulary is defined on the BotManor server
 * (`wspace-botmanor-svc` `src/modules/stewards/desk/DeskProvider.ts`). Keep
 * the two in lockstep; `@vibecontrols/plugin-sdk/desk/testing` has the check
 * BotManor runs against this file.
 */
import type {
  DeskActionType,
  DeskFieldSecret,
  DeskGetValue,
  DeskIndicatorMode,
  DeskMatch,
  DeskSelectorPlatform,
  DeskTargetKind,
  DeskV2ActionType,
  DeskV3ActionType,
  DeskWindow,
} from "./types.js";

/** The desk contract this SDK implements. A desk without `capabilities()` is a version 2 desk. */
export const DESK_CONTRACT_VERSION = 3 as const;

/** The 12 version 2 actions, in their original order. */
export const DESK_V2_ACTION_TYPES = [
  "screenshot",
  "snapshot",
  "click",
  "type",
  "secret_fill",
  "key",
  "scroll",
  "navigate",
  "focus_window",
  "shell",
  "read_file",
  "write_file",
] as const satisfies readonly DeskV2ActionType[];

/** The 12 actions contract v3 appends, in this order. */
export const DESK_V3_ACTION_TYPES = [
  "find",
  "get",
  "invoke",
  "set_value",
  "toggle",
  "select",
  "expand",
  "list_windows",
  "open_app",
  "close_app",
  "window_state",
  "highlight",
] as const satisfies readonly DeskV3ActionType[];

/** Every action: the 12 version 2 entries first, in today's order, then the v3 ones. */
export const DESK_ACTION_TYPES = [
  ...DESK_V2_ACTION_TYPES,
  ...DESK_V3_ACTION_TYPES,
] as const satisfies readonly DeskActionType[];

export const DESK_V2_TARGET_KINDS = [
  "ref",
  "point",
  "window",
] as const satisfies readonly DeskTargetKind[];

export const DESK_TARGET_KINDS = [
  ...DESK_V2_TARGET_KINDS,
  "selector",
  "image",
  "text",
] as const satisfies readonly DeskTargetKind[];

export const DESK_SELECTOR_PLATFORMS = [
  "uia",
  "ax",
  "atspi",
  "css",
] as const satisfies readonly DeskSelectorPlatform[];

/** Password-field classifications for native provider text recording (BOFF-19528, DR10). */
export const DESK_FIELD_SECRET_VALUES = [
  "secret",
  "plain",
  "unknown",
] as const satisfies readonly DeskFieldSecret[];

/** Supported on-screen indicator modes (BOFF-19528). */
export const DESK_INDICATOR_MODES = [
  "control",
  "viewing",
  "recording",
] as const satisfies readonly DeskIndicatorMode[];

function ownData(obj: object, key: string): { present: boolean; value: unknown } {
  const desc = Object.getOwnPropertyDescriptor(obj, key);
  if (desc === undefined || !("value" in desc)) return { present: false, value: undefined };
  return { present: true, value: desc.value };
}

/**
 * Resolve password-field classification fail-closed (DR10): reads only own data
 * descriptors (never inherited properties or getters); any `"secret"` or legacy
 * `secret: true` wins even if both fields are present; whenever the modern
 * `fieldSecret` key is present as an own property (even if accessor, undefined,
 * or unrecognized), legacy `secret: false` is never used as a fallback; absent
 * or unrecognized values default to `"unknown"`.
 */
export function resolveDeskFieldSecret(input: {
  fieldSecret?: DeskFieldSecret;
  secret?: boolean;
}): DeskFieldSecret {
  const hasModern = Object.hasOwn(input, "fieldSecret");
  const fs = ownData(input, "fieldSecret");
  const sec = ownData(input, "secret");
  if (fs.value === "secret" || sec.value === true) return "secret";
  if (hasModern) {
    return fs.value === "plain" ? "plain" : "unknown";
  }
  if (sec.value === false) return "plain";
  return "unknown";
}

/** The 10 version 2 error codes, in their original order. */
export const DESK_V2_ERROR_CODES = [
  "STALE_FENCING_TOKEN",
  "LEASE_PREEMPTED",
  "TARGET_NOT_FOUND",
  "URL_BLOCKED",
  "ORIGIN_MISMATCH",
  "OUTSIDE_WORKSPACE_FOLDER",
  "KILL_SWITCH",
  "LOCAL_CONSENT_OFF",
  "TIMEOUT",
  "DESK_OFFLINE",
] as const;

/** The five codes contract v3 appends (section 11). */
export const DESK_V3_ERROR_CODES = [
  "UNEXPECTED_WINDOW",
  "DESK_UNAVAILABLE",
  "UNSUPPORTED_ON_DESK",
  "SHELL_NOT_ALLOWED",
  "CONSENT_REQUIRED",
] as const;

export const DESK_ERROR_CODES = [...DESK_V2_ERROR_CODES, ...DESK_V3_ERROR_CODES] as const;

export type DeskV2ErrorCode = (typeof DESK_V2_ERROR_CODES)[number];
export type DeskV3ErrorCode = (typeof DESK_V3_ERROR_CODES)[number];
export type DeskErrorCode = (typeof DESK_ERROR_CODES)[number];

/** How a v3 code is shown to a caller that did not opt in with `deskContractVersion: 3`. */
export const DESK_V2_ERROR_CODE_OF: Readonly<Record<DeskV3ErrorCode, DeskV2ErrorCode>> = {
  UNEXPECTED_WINDOW: "TARGET_NOT_FOUND",
  DESK_UNAVAILABLE: "DESK_OFFLINE",
  UNSUPPORTED_ON_DESK: "DESK_OFFLINE",
  SHELL_NOT_ALLOWED: "OUTSIDE_WORKSPACE_FOLDER",
  CONSENT_REQUIRED: "LOCAL_CONSENT_OFF",
};

export function isDeskErrorCode(value: unknown): value is DeskErrorCode {
  return DESK_ERROR_CODES.some((code) => code === value);
}

export function isDeskV3ErrorCode(value: unknown): value is DeskV3ErrorCode {
  return DESK_V3_ERROR_CODES.some((code) => code === value);
}

export function isDeskActionType(value: unknown): value is DeskActionType {
  return DESK_ACTION_TYPES.some((type) => type === value);
}

export function isDeskV2ActionType(value: unknown): value is DeskV2ActionType {
  return DESK_V2_ACTION_TYPES.some((type) => type === value);
}

/** The code a caller sees: unchanged for v3 callers, mapped for everyone else. */
export function deskErrorCodeFor(
  code: DeskErrorCode,
  deskContractVersion: number | undefined,
): DeskErrorCode {
  if (deskContractVersion === DESK_CONTRACT_VERSION) return code;
  return isDeskV3ErrorCode(code) ? DESK_V2_ERROR_CODE_OF[code] : code;
}

export interface DeskActError {
  code: DeskErrorCode;
  message: string;
  /** v3: e.g. `matches` and `candidates` for TARGET_NOT_FOUND, `busyJobId` for DESK_UNAVAILABLE. */
  detail?: Record<string, unknown>;
}

export interface DeskActResult {
  ok: boolean;
  /** Redacted by the backend before it leaves the machine (spec §5.8). */
  screenshotPng?: Uint8Array;
  snapshot?: unknown;
  text?: string;
  provenance: "UNTRUSTED";
  error?: DeskActError;
  /** v3 `find` and `highlight`. */
  matches?: DeskMatch[];
  /** v3 `find`: more matches existed than `max`. */
  truncated?: boolean;
  /** v3 `get` and `toggle`. */
  value?: DeskGetValue;
  /** v3 `list_windows`, `open_app` and `window_state`. */
  windows?: DeskWindow[];
}

/**
 * The result a caller sees. A caller without `deskContractVersion: 3` gets
 * the version 2 code and no `error.detail`, so its results stay byte-identical.
 */
export function deskResultFor(
  result: DeskActResult,
  deskContractVersion: number | undefined,
): DeskActResult {
  if (deskContractVersion === DESK_CONTRACT_VERSION || !result.error) return result;
  const { detail: _detail, ...error } = result.error;
  return {
    ...result,
    error: { ...error, code: deskErrorCodeFor(error.code, deskContractVersion) },
  };
}

/** Bridge commands of contract v3 section 12 and their job API capability, when they have one. */
export const DESK_BRIDGE_COMMANDS = {
  "desk.act": "DESK_ACT",
  "desk.fence": "DESK_FENCE",
  "desk.health": "DESK_HEALTH",
  "desk.run": "DESK_RUN",
  "desk.cancel": "DESK_CANCEL",
  "desk.resume": "DESK_RESUME",
  "desk.sessions": "DESK_SESSIONS",
  "desk.record.start": "DESK_RECORD_START",
  "desk.record.stop": "DESK_RECORD_STOP",
  "desk.pick": "DESK_PICK",
  "desk.kill": "DESK_KILL",
  "desk.stream.start": null,
  "desk.stream.stop": null,
  "desk.input": null,
  "desk.secret.redeem": null,
} as const;

export type DeskBridgeCommand = keyof typeof DESK_BRIDGE_COMMANDS;

/** Upward bridge topics (section 12). */
export const DESK_BRIDGE_TOPICS = [
  "desk.job.event",
  "desk.record.event",
  "desk.stream.frame",
  "desk.session",
] as const;

export type DeskBridgeTopic = (typeof DESK_BRIDGE_TOPICS)[number];

/**
 * Version 2 limits, identical to `DESK_LIMITS` in `vibe-plugin-desk`
 * (contract section 13: existing actions are unchanged).
 */
export const DESK_V2_LIMITS = {
  maxTimeoutMs: 120_000,
  maxTextLength: 10_000,
  maxFileBytes: 10 * 1024 * 1024,
  maxKeys: 16,
  maxScroll: 10_000,
  maxCoordinate: 32_767,
  maxShortString: 4_096,
} as const;

/** Contract v3 limits (section 13). Values marked "SDK" are bounds the contract leaves open. */
export const DESK_V3_LIMITS = {
  selectorPathMin: 1,
  selectorPathMax: 32,
  selectorString: 256,
  /** SDK: highest `index` in a selector node. */
  selectorIndexMax: 10_000,
  findMaxDefault: 10,
  findMax: 50,
  attributeNames: 32,
  snapshotDepthMax: 64,
  snapshotNodesMax: 5_000,
  snapshotNodesDefault: 2_000,
  highlightMsMax: 3_000,
  highlightMsDefault: 1_000,
  setValueChars: 10_000,
  openAppArgs: 16,
  openAppArgChars: 1_024,
  /** SDK: `select.item`, app names, window titles. */
  nameChars: 1_024,
  imagePngBytes: 64 * 1024,
  imagePixels: 256,
  imageThresholdMin: 0.5,
  imageThresholdMax: 1,
  imageThresholdDefault: 0.9,
  /** SDK: `recordedScale` bound. */
  recordedScaleMax: 8,
  textTargetChars: 256,
  /** SDK: highest `occurrence` of a text target. */
  textOccurrenceMax: 1_000,
  listWindowsMax: 200,
  runTimeoutMinMs: 1_000,
  runTimeoutMaxMs: 14_400_000,
  runScriptBytes: 1024 * 1024,
  runSteps: 500,
  /** SDK: `secretRefs` entries; one per `secret_fill` step at most. */
  runSecretRefs: 500,
  /** `desk.resume` `secretRefs`: one fresh reference, for the interrupted step (section 10.1). */
  resumeSecretRefs: 1,
  /** SDK: identifiers, refs and hashes. */
  idChars: 256,
  /** SDK: apps one consent subject may name. */
  subjectApps: 64,
  jobEventsPerSecond: 4,
  jobEventBytes: 600 * 1024,
  jobBufferBytes: 2 * 1024 * 1024,
  jobBufferMs: 5 * 60_000,
  logMessageChars: 4_000,
  screenshotBase64Bytes: 512 * 1024,
  bridgeIdleMs: 30_000,
  bridgeAbortMs: 60_000,
  cancelGraceMs: 10_000,
  killSwitchMs: 1_000,
  frameFps: 5,
  frameWidth: 1_280,
  frameQuality: 60,
  frameJpegBytes: 256 * 1024,
  frameJsonBase64Bytes: 350 * 1024,
  inputEvents: 100,
  inputTextChars: 1_000,
  /** SDK: logical key name length, as in `key`. */
  keyNameChars: 64,
  recordEventsPerSecond: 10,
  recordCropPixels: 64,
  /** Max logical keys in one provider/recorder key event (contract section 17.2). */
  recordKeysMax: 8,
  /** Max characters per key name in a provider/recorder key event (contract section 17.2). */
  recordKeyChars: 32,
  /** Max characters in one provider text input chunk (contract section 17.2). */
  recordTextChars: 1_000,
  /** Bounds for `pickPoint` timeout in milliseconds (contract section 17.4). */
  pickTimeoutMinMs: 1_000,
  pickTimeoutMaxMs: 119_000,
  pickTimeoutDefaultMs: 60_000,
} as const;
