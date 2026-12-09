/**
 * Validators for every desk contract v3 shape that crosses a trust boundary:
 * requests from the BotManor or VibeControls bridge, and answers and events a
 * machine sends back. Dependency-free and browser-safe.
 *
 * Every parser checks field by field, refuses unknown action types, target
 * kinds and enum values, and returns only the fields the contract defines
 * (extra keys are dropped). Version 2 shapes parse exactly as
 * `vibe-plugin-desk` `parseDeskAction` parses them today, with the same
 * limits (`DESK_V2_LIMITS`).
 */
import type {
  DeskAction,
  DeskBounds,
  DeskCancelRequest,
  DeskCapabilities,
  DeskImageTarget,
  DeskIndicatorState,
  DeskInputCommand,
  DeskInputEvent,
  DeskJobError,
  DeskJobEvent,
  DeskJobEventEnvelope,
  DeskMatchWindow,
  DeskPickPointResult,
  DeskProviderCapabilities,
  DeskProviderRecordInput,
  DeskRecordingState,
  DeskResumeRequest,
  DeskRunCheckpoint,
  DeskRunRequest,
  DeskSelectorNode,
  DeskSelectorTarget,
  DeskSession,
  DeskStreamStart,
  DeskStreamStop,
  DeskSubject,
  DeskTarget,
  DeskTextTarget,
  DeskV2Action,
  DeskV2Target,
  DeskWindowBinding,
} from "./types.js";
import {
  DESK_ACTION_TYPES,
  DESK_CONTRACT_VERSION,
  DESK_FIELD_SECRET_VALUES,
  DESK_INDICATOR_MODES,
  DESK_SELECTOR_PLATFORMS,
  DESK_TARGET_KINDS,
  DESK_V2_LIMITS,
  DESK_V3_LIMITS,
  isDeskActionType,
  isDeskV2ActionType,
} from "./vocabulary.js";

export type DeskParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

type Fields = Record<string, unknown>;

const isObject = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Read only an own data property so neither prototype inheritance nor getters can supply values. */
const own = (fields: Fields, key: string): unknown => {
  const desc = Object.getOwnPropertyDescriptor(fields, key);
  return desc !== undefined && "value" in desc ? desc.value : undefined;
};

const ok = <T>(value: T): DeskParseResult<T> => ({ ok: true, value });
const bad = <T>(error: string): DeskParseResult<T> => ({ ok: false, error });

const L2 = DESK_V2_LIMITS;
const L3 = DESK_V3_LIMITS;

/** UTF-8 length of a value's JSON form. */
export function deskJsonBytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value) ?? "").length;
}

function str(
  fields: Fields,
  key: string,
  max: number = L2.maxShortString,
): DeskParseResult<string> {
  const value = own(fields, key);
  if (typeof value !== "string" || value.length === 0) {
    return bad(`${key} must be a non-empty string`);
  }
  if (value.length > max) return bad(`${key} is longer than ${max} characters`);
  return ok(value);
}

function optStr(
  fields: Fields,
  key: string,
  max: number = L2.maxShortString,
): DeskParseResult<string | undefined> {
  return own(fields, key) === undefined ? ok(undefined) : str(fields, key, max);
}

function int(fields: Fields, key: string, min: number, max: number): DeskParseResult<number> {
  const value = own(fields, key);
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    return bad(`${key} must be an integer from ${min} to ${max}`);
  }
  return ok(value);
}

function optInt(
  fields: Fields,
  key: string,
  min: number,
  max: number,
): DeskParseResult<number | undefined> {
  return own(fields, key) === undefined ? ok(undefined) : int(fields, key, min, max);
}

function num(fields: Fields, key: string, min: number, max: number): DeskParseResult<number> {
  const value = own(fields, key);
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    return bad(`${key} must be a number from ${min} to ${max}`);
  }
  return ok(value);
}

/** True when `value` is one of `allowed` (a type guard, so no cast is needed). */
function isOneOf<T extends string>(allowed: readonly T[], value: unknown): value is T {
  return allowed.some((item) => item === value);
}

function oneOf<T extends string>(
  fields: Fields,
  key: string,
  allowed: readonly T[],
): DeskParseResult<T> {
  const value = own(fields, key);
  if (!isOneOf(allowed, value)) {
    return bad(`${key} must be one of ${allowed.join(", ")}`);
  }
  return ok(value);
}

function optOneOf<T extends string>(
  fields: Fields,
  key: string,
  allowed: readonly T[],
): DeskParseResult<T | undefined> {
  return own(fields, key) === undefined ? ok(undefined) : oneOf(fields, key, allowed);
}

function bool(fields: Fields, key: string): DeskParseResult<boolean> {
  const value = own(fields, key);
  return typeof value === "boolean" ? ok(value) : bad(`${key} must be a boolean`);
}

/** A list of 0..max non-empty strings of at most `chars` characters. */
function strList(
  fields: Fields,
  key: string,
  max: number,
  chars: number,
  { allowEmptyItems = false }: { allowEmptyItems?: boolean } = {},
): DeskParseResult<string[]> {
  const value = fields[key];
  if (
    !Array.isArray(value) ||
    value.length > max ||
    !value.every(
      (item): item is string =>
        typeof item === "string" && (allowEmptyItems || item.length > 0) && item.length <= chars,
    )
  ) {
    return bad(`${key} must be at most ${max} strings of at most ${chars} characters`);
  }
  return ok([...value]);
}

function optStrList(
  fields: Fields,
  key: string,
  max: number,
  chars: number,
): DeskParseResult<string[] | undefined> {
  return fields[key] === undefined ? ok(undefined) : strList(fields, key, max, chars);
}

/** A plain JSON object (not an array), at most `maxBytes` of JSON. */
function record(
  fields: Fields,
  key: string,
  maxBytes: number,
): DeskParseResult<Record<string, unknown>> {
  const value = fields[key];
  if (!isObject(value)) return bad(`${key} must be an object`);
  if (deskJsonBytes(value) > maxBytes) return bad(`${key} is larger than ${maxBytes} bytes`);
  return ok(value);
}

function optRecord(
  fields: Fields,
  key: string,
  maxBytes: number,
): DeskParseResult<Record<string, unknown> | undefined> {
  return fields[key] === undefined ? ok(undefined) : record(fields, key, maxBytes);
}

/** A decimal fencing token as JSON carries it. */
function token(fields: Fields, key: string): DeskParseResult<string> {
  const value = fields[key];
  if (typeof value !== "string" || !/^\d{1,30}$/.test(value)) {
    return bad(`${key} must be a decimal string`);
  }
  return ok(value);
}

/** Assign only the defined optional fields, so parsed objects carry no `undefined` keys. */
function withOptional<T extends object>(
  base: T,
  optional: { [K in keyof T]?: T[K] | undefined },
): T {
  const defined = Object.fromEntries(
    Object.entries(optional).filter(([, value]) => value !== undefined),
  );
  return Object.assign({}, base, defined);
}

type Parsed<T> = T extends { ok: true; value: infer V } ? V : never;

/**
 * Run several field parsers and stop at the first failure. Keeps each parser
 * body a flat list instead of a ladder of `if (!x.ok) return x`.
 */
function all<R extends Record<string, DeskParseResult<unknown>>>(
  results: R,
): DeskParseResult<{ [K in keyof R]: Parsed<R[K]> }> {
  const out: Record<string, unknown> = {};
  for (const [key, result] of Object.entries(results)) {
    if (!result.ok) return result;
    out[key] = result.value;
  }
  // Cast justified: `out` holds exactly the `value` of every entry of
  // `results`, under the same keys, and TypeScript cannot follow a mapped
  // type through `Object.entries`.
  return ok(out as { [K in keyof R]: Parsed<R[K]> });
}

// ---------------------------------------------------------------------------
// Targets
// ---------------------------------------------------------------------------

export function parseDeskBounds(value: unknown, label = "bounds"): DeskParseResult<DeskBounds> {
  if (!isObject(value)) return bad(`${label} must be an object`);
  const max = L2.maxCoordinate;
  const parsed = all({
    x: int(value, "x", -max, max),
    y: int(value, "y", -max, max),
    w: int(value, "w", 0, max),
    h: int(value, "h", 0, max),
  });
  return parsed.ok ? ok(parsed.value) : bad(`${label}.${parsed.error}`);
}

function optBounds(fields: Fields, key: string): DeskParseResult<DeskBounds | undefined> {
  return fields[key] === undefined ? ok(undefined) : parseDeskBounds(fields[key], key);
}

function parseV2Target(value: Fields): DeskParseResult<DeskV2Target> | null {
  switch (value["by"]) {
    case "ref": {
      const ref = str(value, "ref");
      return ref.ok ? ok({ by: "ref", ref: ref.value }) : ref;
    }
    case "point": {
      const x = int(value, "x", 0, L2.maxCoordinate);
      if (!x.ok) return x;
      const y = int(value, "y", 0, L2.maxCoordinate);
      if (!y.ok) return y;
      return ok({ by: "point", x: x.value, y: y.value });
    }
    case "window": {
      const app = str(value, "app");
      if (!app.ok) return app;
      const title = optStr(value, "title");
      if (!title.ok) return title;
      return ok(
        title.value === undefined
          ? { by: "window", app: app.value }
          : { by: "window", app: app.value, title: title.value },
      );
    }
    default:
      return null;
  }
}

function parseSelectorNode(
  value: unknown,
  index: number,
  platform: string,
): DeskParseResult<DeskSelectorNode> {
  if (!isObject(value)) return bad(`path[${index}] must be an object`);
  const s = L3.selectorString;
  const parsed = all({
    role: str(value, "role", s),
    name: optStr(value, "name", s),
    automationId: optStr(value, "automationId", s),
    className: optStr(value, "className", s),
    index: optInt(value, "index", 0, L3.selectorIndexMax),
    css: optStr(value, "css", s),
  });
  if (!parsed.ok) return bad(`path[${index}].${parsed.error}`);
  if (parsed.value.css !== undefined && platform !== "css") {
    return bad(`path[${index}].css is only allowed when platform is "css"`);
  }
  const { role, ...rest } = parsed.value;
  return ok(withOptional<DeskSelectorNode>({ role }, rest));
}

function parseSelectorTarget(value: Fields): DeskParseResult<DeskSelectorTarget> {
  const platform = oneOf(value, "platform", DESK_SELECTOR_PLATFORMS);
  if (!platform.ok) return platform;
  const app = optStr(value, "app", L3.selectorString);
  if (!app.ok) return app;

  let window: DeskSelectorTarget["window"];
  if (value["window"] !== undefined) {
    const w = value["window"];
    if (!isObject(w)) return bad("window must be an object");
    const s = L3.selectorString;
    const parsed = all({
      title: optStr(w, "title", s),
      titleMatch: optOneOf(w, "titleMatch", ["exact", "wildcard"] as const),
      class: optStr(w, "class", s),
      processName: optStr(w, "processName", s),
    });
    if (!parsed.ok) return bad(`window.${parsed.error}`);
    window = withOptional<NonNullable<DeskSelectorTarget["window"]>>({}, parsed.value);
  }

  const path = value["path"];
  if (
    !Array.isArray(path) ||
    path.length < L3.selectorPathMin ||
    path.length > L3.selectorPathMax
  ) {
    return bad(`path must hold ${L3.selectorPathMin} to ${L3.selectorPathMax} nodes`);
  }
  const nodes: DeskSelectorNode[] = [];
  for (const [i, node] of path.entries()) {
    const parsed = parseSelectorNode(node, i, platform.value);
    if (!parsed.ok) return parsed;
    nodes.push(parsed.value);
  }
  return ok(
    withOptional<DeskSelectorTarget>(
      { by: "selector", path: nodes, platform: platform.value },
      { app: app.value, window },
    ),
  );
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** Decoded size and IHDR dimensions of a base64 PNG, or null when it is not one. */
function pngInfo(base64: string): { bytes: number; width: number; height: number } | null {
  if (base64.length % 4 !== 0 || !BASE64.test(base64)) return null;
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  const bytes = (base64.length / 4) * 3 - padding;
  let head: string;
  try {
    head = atob(base64.slice(0, 32));
  } catch {
    return null;
  }
  const signature = "\x89PNG\r\n\x1a\n";
  if (head.length < 24 || head.slice(0, 8) !== signature || head.slice(12, 16) !== "IHDR") {
    return null;
  }
  const u32 = (at: number) =>
    ((head.charCodeAt(at) << 24) |
      (head.charCodeAt(at + 1) << 16) |
      (head.charCodeAt(at + 2) << 8) |
      head.charCodeAt(at + 3)) >>>
    0;
  return { bytes, width: u32(16), height: u32(20) };
}

function parseImageTarget(value: Fields): DeskParseResult<DeskImageTarget> {
  const maxChars = Math.ceil(L3.imagePngBytes / 3) * 4;
  const png = str(value, "pngBase64", maxChars);
  if (!png.ok) return png;
  const info = pngInfo(png.value);
  if (!info) return bad("pngBase64 must be a base64 PNG");
  if (info.bytes > L3.imagePngBytes)
    return bad(`pngBase64 is larger than ${L3.imagePngBytes} bytes`);
  if (
    info.width < 1 ||
    info.height < 1 ||
    info.width > L3.imagePixels ||
    info.height > L3.imagePixels
  ) {
    return bad(`the image must be at most ${L3.imagePixels} by ${L3.imagePixels} pixels`);
  }
  const parsed = all({
    threshold:
      value["threshold"] === undefined
        ? ok(undefined)
        : num(value, "threshold", L3.imageThresholdMin, L3.imageThresholdMax),
    region: optBounds(value, "region"),
    recordedScale:
      value["recordedScale"] === undefined
        ? ok(undefined)
        : num(value, "recordedScale", Number.MIN_VALUE, L3.recordedScaleMax),
  });
  if (!parsed.ok) return parsed;
  return ok(withOptional<DeskImageTarget>({ by: "image", pngBase64: png.value }, parsed.value));
}

function parseTextTarget(value: Fields): DeskParseResult<DeskTextTarget> {
  const parsed = all({
    text: str(value, "text", L3.textTargetChars),
    match: optOneOf(value, "match", ["exact", "contains"] as const),
    occurrence: optInt(value, "occurrence", 0, L3.textOccurrenceMax),
    source: optOneOf(value, "source", ["accessibility", "ocr"] as const),
    region: optBounds(value, "region"),
  });
  if (!parsed.ok) return parsed;
  const { text, ...rest } = parsed.value;
  return ok(withOptional<DeskTextTarget>({ by: "text", text }, rest));
}

/** Parse a target. Version 2 kinds parse exactly as in `vibe-plugin-desk`. */
export function parseDeskTarget(value: unknown): DeskParseResult<DeskTarget> {
  if (!isObject(value)) return bad("target must be an object");
  const v2 = parseV2Target(value);
  if (v2) return v2;
  switch (value["by"]) {
    case "selector":
      return parseSelectorTarget(value);
    case "image":
      return parseImageTarget(value);
    case "text":
      return parseTextTarget(value);
    default:
      return bad(`target.by must be one of ${DESK_TARGET_KINDS.join(", ")}`);
  }
}

function target(fields: Fields): DeskParseResult<DeskTarget> {
  return parseDeskTarget(fields["target"]);
}

function optTarget(fields: Fields): DeskParseResult<DeskTarget | undefined> {
  return fields["target"] === undefined ? ok(undefined) : target(fields);
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

type ActionOf<T extends DeskAction["type"]> = Extract<DeskAction, { type: T }>;

function parseV2Action(
  type: DeskV2Action["type"],
  value: Fields,
  { allowExpectedWindow = true }: { allowExpectedWindow?: boolean } = {},
): DeskParseResult<DeskAction> {
  switch (type) {
    case "screenshot":
      return ok({ type });

    case "snapshot":
      return parseSnapshot(value);

    case "click": {
      const t = target(value);
      if (!t.ok) return t;
      const action: ActionOf<"click"> = { type, target: t.value };
      const button = own(value, "button");
      if (button !== undefined) {
        if (button !== "left" && button !== "right") return bad('button must be "left" or "right"');
        action.button = button;
      }
      const count = own(value, "count");
      if (count !== undefined) {
        if (count !== 1 && count !== 2) return bad("count must be 1 or 2");
        action.count = count;
      }
      return ok(action);
    }

    case "type": {
      const text = str(value, "text", L2.maxTextLength);
      if (!text.ok) return text;
      const t = optTarget(value);
      if (!t.ok) return t;
      const rawExpectedWindow = allowExpectedWindow ? own(value, "expectedWindow") : undefined;
      const expectedWindow =
        rawExpectedWindow === undefined ? ok(undefined) : parseDeskWindowBinding(rawExpectedWindow);
      if (!expectedWindow.ok) return expectedWindow;
      return ok(
        withOptional<ActionOf<"type">>(
          { type, text: text.value },
          { target: t.value, expectedWindow: expectedWindow.value },
        ),
      );
    }

    case "secret_fill": {
      const t = target(value);
      if (!t.ok) return t;
      const secretRef = str(value, "secretRef");
      if (!secretRef.ok) return secretRef;
      const origin = str(value, "expectedOrigin");
      if (!origin.ok) return origin;
      if (!isOrigin(origin.value)) {
        return bad("expectedOrigin must be an origin such as https://example.com");
      }
      return ok({
        type,
        target: t.value,
        secretRef: secretRef.value,
        expectedOrigin: origin.value,
      });
    }

    case "key": {
      const keys = value["keys"];
      if (
        !Array.isArray(keys) ||
        keys.length === 0 ||
        keys.length > L2.maxKeys ||
        !keys.every((k): k is string => typeof k === "string" && k.length > 0 && k.length <= 64)
      ) {
        return bad(`keys must be 1 to ${L2.maxKeys} non-empty key names`);
      }
      return ok({ type, keys: [...keys] });
    }

    case "scroll": {
      const dx = int(value, "dx", -L2.maxScroll, L2.maxScroll);
      if (!dx.ok) return dx;
      const dy = int(value, "dy", -L2.maxScroll, L2.maxScroll);
      if (!dy.ok) return dy;
      const t = optTarget(value);
      if (!t.ok) return t;
      return ok(
        t.value === undefined
          ? { type, dx: dx.value, dy: dy.value }
          : { type, target: t.value, dx: dx.value, dy: dy.value },
      );
    }

    case "navigate": {
      const url = str(value, "url");
      if (!url.ok) return url;
      if (!isHttpUrl(url.value)) return bad("url must be an absolute http(s) URL");
      return ok({ type, url: url.value });
    }

    case "focus_window": {
      const app = str(value, "app");
      if (!app.ok) return app;
      const title = optStr(value, "title");
      if (!title.ok) return title;
      return ok(
        title.value === undefined
          ? { type, app: app.value }
          : { type, app: app.value, title: title.value },
      );
    }

    case "shell": {
      const command = str(value, "command", L2.maxTextLength);
      if (!command.ok) return command;
      const timeoutMs = int(value, "timeoutMs", 1, L2.maxTimeoutMs);
      if (!timeoutMs.ok) return timeoutMs;
      const cwd = optStr(value, "cwd");
      if (!cwd.ok) return cwd;
      return ok(
        cwd.value === undefined
          ? { type, command: command.value, timeoutMs: timeoutMs.value }
          : { type, command: command.value, cwd: cwd.value, timeoutMs: timeoutMs.value },
      );
    }

    case "read_file": {
      const path = str(value, "path");
      if (!path.ok) return path;
      const maxBytes = int(value, "maxBytes", 1, L2.maxFileBytes);
      if (!maxBytes.ok) return maxBytes;
      return ok({ type, path: path.value, maxBytes: maxBytes.value });
    }

    case "write_file": {
      const path = str(value, "path");
      if (!path.ok) return path;
      const content = value["content"];
      if (typeof content !== "string" || content.length > L2.maxFileBytes) {
        return bad(`content must be a string of at most ${L2.maxFileBytes} characters`);
      }
      return ok({ type, path: path.value, content });
    }
  }
}

function isOrigin(value: string): boolean {
  try {
    return new URL(value).origin === value;
  } catch {
    return false;
  }
}

function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

/** `snapshot` with no option parses to `{ type: "snapshot" }`, exactly as in version 2. */
function parseSnapshot(value: Fields): DeskParseResult<ActionOf<"snapshot">> {
  let scope: ActionOf<"snapshot">["scope"];
  if (value["scope"] !== undefined) {
    const s = value["scope"];
    if (!isObject(s)) return bad("scope must be an object");
    if (s["target"] !== undefined) {
      const t = parseDeskTarget(s["target"]);
      if (!t.ok) return bad(`scope.${t.error}`);
      scope = { target: t.value };
    } else {
      const parsed = all({
        app: optStr(s, "app", L3.nameChars),
        title: optStr(s, "title", L3.nameChars),
      });
      if (!parsed.ok) return bad(`scope.${parsed.error}`);
      scope = withOptional<{ app?: string; title?: string }>({}, parsed.value);
    }
  }
  const parsed = all({
    depth: optInt(value, "depth", 1, L3.snapshotDepthMax),
    attributes: optStrList(value, "attributes", L3.attributeNames, L3.selectorString),
    maxNodes: optInt(value, "maxNodes", 1, L3.snapshotNodesMax),
  });
  if (!parsed.ok) return parsed;
  return ok(withOptional<ActionOf<"snapshot">>({ type: "snapshot" }, { scope, ...parsed.value }));
}

function hasControlCharacter(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/**
 * True when `value` contains ASCII/C1 control characters or Unicode bidi
 * override/isolate formatting characters that could spoof on-screen labels or
 * window metadata.
 */
function hasUnsafeDisplayChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (
      code < 0x20 ||
      (code >= 0x7f && code <= 0x9f) ||
      code === 0x061c ||
      code === 0x200e ||
      code === 0x200f ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069)
    ) {
      return true;
    }
  }
  return false;
}

/** An application registered on the machine: a name or id, never a path or a command line. */
function appName(fields: Fields, key: string): DeskParseResult<string> {
  const app = str(fields, key, L3.nameChars);
  if (!app.ok) return app;
  if (/[/\\]/.test(app.value) || app.value.includes("..") || hasControlCharacter(app.value)) {
    return bad(`${key} must be an application name, not a path or a command line`);
  }
  return ok(app.value);
}

function parseV3Action(value: Fields): DeskParseResult<DeskAction> | null {
  const type = value["type"];
  switch (type) {
    case "find": {
      const parsed = all({ target: target(value), max: optInt(value, "max", 1, L3.findMax) });
      return parsed.ok
        ? ok(
            withOptional<ActionOf<"find">>(
              { type, target: parsed.value.target },
              { max: parsed.value.max },
            ),
          )
        : parsed;
    }
    case "get": {
      const parsed = all({
        target: target(value),
        what: oneOf(value, "what", [
          "text",
          "value",
          "name",
          "state",
          "bounds",
          "attributes",
        ] as const),
        attributes: optStrList(value, "attributes", L3.attributeNames, L3.selectorString),
      });
      if (!parsed.ok) return parsed;
      const { target: t, what, attributes } = parsed.value;
      return ok(withOptional<ActionOf<"get">>({ type, target: t, what }, { attributes }));
    }
    case "invoke": {
      const t = target(value);
      return t.ok ? ok({ type, target: t.value }) : t;
    }
    case "set_value": {
      const t = target(value);
      if (!t.ok) return t;
      const v = value["value"];
      if (typeof v !== "string" || v.length > L3.setValueChars) {
        return bad(`value must be a string of at most ${L3.setValueChars} characters`);
      }
      return ok({ type, target: t.value, value: v });
    }
    case "toggle": {
      const parsed = all({
        target: target(value),
        state: optOneOf(value, "state", ["on", "off"] as const),
      });
      if (!parsed.ok) return parsed;
      return ok(
        withOptional<ActionOf<"toggle">>(
          { type, target: parsed.value.target },
          { state: parsed.value.state },
        ),
      );
    }
    case "select": {
      const parsed = all({ target: target(value), item: optStr(value, "item", L3.nameChars) });
      if (!parsed.ok) return parsed;
      return ok(
        withOptional<ActionOf<"select">>(
          { type, target: parsed.value.target },
          { item: parsed.value.item },
        ),
      );
    }
    case "expand": {
      const parsed = all({
        target: target(value),
        state: optOneOf(value, "state", ["expanded", "collapsed"] as const),
      });
      if (!parsed.ok) return parsed;
      return ok(
        withOptional<ActionOf<"expand">>(
          { type, target: parsed.value.target },
          { state: parsed.value.state },
        ),
      );
    }
    case "list_windows": {
      const app = optStr(value, "app", L3.nameChars);
      return app.ok
        ? ok(withOptional<ActionOf<"list_windows">>({ type }, { app: app.value }))
        : app;
    }
    case "open_app": {
      const parsed = all({
        app: appName(value, "app"),
        args:
          value["args"] === undefined
            ? ok(undefined)
            : strList(value, "args", L3.openAppArgs, L3.openAppArgChars, { allowEmptyItems: true }),
        waitForTitle: optStr(value, "waitForTitle", L3.nameChars),
      });
      if (!parsed.ok) return parsed;
      const { app, ...rest } = parsed.value;
      return ok(withOptional<ActionOf<"open_app">>({ type, app }, rest));
    }
    case "close_app": {
      const parsed = all({
        app: appName(value, "app"),
        title: optStr(value, "title", L3.nameChars),
      });
      if (!parsed.ok) return parsed;
      return ok(
        withOptional<ActionOf<"close_app">>(
          { type, app: parsed.value.app },
          { title: parsed.value.title },
        ),
      );
    }
    case "window_state": {
      const parsed = all({
        app: appName(value, "app"),
        title: optStr(value, "title", L3.nameChars),
        state: oneOf(value, "state", ["normal", "minimized", "maximized"] as const),
      });
      if (!parsed.ok) return parsed;
      const { app, title, state } = parsed.value;
      return ok(withOptional<ActionOf<"window_state">>({ type, app, state }, { title }));
    }
    case "highlight": {
      const parsed = all({
        target: target(value),
        durationMs: optInt(value, "durationMs", 1, L3.highlightMsMax),
      });
      if (!parsed.ok) return parsed;
      return ok(
        withOptional<ActionOf<"highlight">>(
          { type, target: parsed.value.target },
          { durationMs: parsed.value.durationMs },
        ),
      );
    }
    default:
      return null;
  }
}

function parseDeskActionInternal(
  value: unknown,
  { allowExpectedWindow = true }: { allowExpectedWindow?: boolean } = {},
): DeskParseResult<DeskAction> {
  if (!isObject(value)) return bad("action must be an object");
  const type = own(value, "type");
  if (!isDeskActionType(type)) return bad(`unknown action type: ${String(type)}`);
  if (isDeskV2ActionType(type)) return parseV2Action(type, value, { allowExpectedWindow });
  return parseV3Action(value) ?? bad(`unknown action type: ${String(type)}`);
}

/** Parse one action of the v3 vocabulary (the 12 version 2 actions parse exactly as before). */
export function parseDeskAction(value: unknown): DeskParseResult<DeskAction> {
  return parseDeskActionInternal(value, { allowExpectedWindow: true });
}

/** The `desk.act` envelope. `fencingToken` stays a decimal string. */
export interface DeskActRequestWire {
  deskId: string;
  fencingToken: string;
  idempotencyKey: string;
  timeoutMs: number;
  action: DeskAction;
  deskContractVersion?: 2 | 3;
}

export function parseDeskActRequest(value: unknown): DeskParseResult<DeskActRequestWire> {
  if (!isObject(value)) return bad("request must be an object");
  const rawVersion = own(value, "deskContractVersion");
  let version: 2 | 3 | undefined;
  if (rawVersion === 2 || rawVersion === DESK_CONTRACT_VERSION) version = rawVersion;
  else if (rawVersion !== undefined) return bad("deskContractVersion must be 2 or 3");
  const parsed = all({
    deskId: str(value, "deskId", L3.idChars),
    fencingToken: token(value, "fencingToken"),
    idempotencyKey: str(value, "idempotencyKey", L3.idChars),
    timeoutMs: int(value, "timeoutMs", 1, L2.maxTimeoutMs),
    // Preserve v2/unversioned extra-key stripping for `type.expectedWindow`;
    // validate it strictly only when the caller explicitly opts into contract v3.
    action: parseDeskActionInternal(own(value, "action"), {
      allowExpectedWindow: version === DESK_CONTRACT_VERSION,
    }),
  });
  if (!parsed.ok) return parsed;
  return ok(
    withOptional<DeskActRequestWire>(parsed.value, {
      deskContractVersion: version,
    }),
  );
}

// ---------------------------------------------------------------------------
// Capabilities and sessions (what a machine reports; read on the server)
// ---------------------------------------------------------------------------

/** Known values only: a newer desk may report values this SDK does not know, which are dropped. */
function knownList<T extends string>(value: unknown, known: readonly T[]): T[] {
  if (!Array.isArray(value)) return [];
  const out: T[] = [];
  for (const item of value) {
    if (isOneOf(known, item) && !out.includes(item)) out.push(item);
  }
  return out;
}

function optBoolField(fields: Fields, key: string): boolean | undefined {
  const value = own(fields, key);
  return typeof value === "boolean" ? value : undefined;
}

export function parseDeskProviderCapabilities(
  value: unknown,
): DeskParseResult<DeskProviderCapabilities> {
  if (!isObject(value)) return bad("capabilities must be an object");
  return ok(
    withOptional<DeskProviderCapabilities>(
      {
        actions: knownList(own(value, "actions"), DESK_ACTION_TYPES),
        targetKinds: knownList(own(value, "targetKinds"), DESK_TARGET_KINDS),
        selectorPlatforms: knownList(own(value, "selectorPlatforms"), DESK_SELECTOR_PLATFORMS),
      },
      {
        nativeRecordInput: optBoolField(value, "nativeRecordInput"),
        nativePickPoint: optBoolField(value, "nativePickPoint"),
        recordingIndicator: optBoolField(value, "recordingIndicator"),
        enforcesExpectedWindow: optBoolField(value, "enforcesExpectedWindow"),
      },
    ),
  );
}

/**
 * Parse a desk's `capabilities()` answer. Unknown values are dropped and a
 * missing boolean is read as `false` (fail closed: no shell, no recorder).
 */
export function parseDeskCapabilities(value: unknown): DeskParseResult<DeskCapabilities> {
  if (!isObject(value)) return bad("capabilities must be an object");
  if (value["deskContractVersion"] !== DESK_CONTRACT_VERSION) {
    return bad("deskContractVersion must be 3");
  }
  const provider = parseDeskProviderCapabilities(value);
  if (!provider.ok) return provider;
  const rawVersions = value["scriptVersions"];
  const rawHashes = value["scriptSchemaHashes"];
  const versions = Array.isArray(rawVersions)
    ? rawVersions.filter((v): v is number => typeof v === "number" && Number.isInteger(v) && v > 0)
    : [];
  const hashes = Array.isArray(rawHashes)
    ? rawHashes.filter(
        (h): h is string => typeof h === "string" && h.length > 0 && h.length <= L3.idChars,
      )
    : [];
  const flag = (key: string) => value[key] === true;
  return ok({
    deskContractVersion: DESK_CONTRACT_VERSION,
    ...provider.value,
    scriptVersions: [...new Set(versions)],
    scriptSchemaHashes: [...new Set(hashes)],
    recorder: flag("recorder"),
    stream: flag("stream"),
    allowShell: flag("allowShell"),
    sessions: flag("sessions"),
  });
}

const HOLDER_KINDS = ["workflow", "steward", "person"] as const;

export function parseDeskSession(value: unknown): DeskParseResult<DeskSession> {
  if (!isObject(value)) return bad("session must be an object");
  const parsed = all({
    sessionKey: str(value, "sessionKey", L3.idChars),
    kind: oneOf(value, "kind", ["console", "rdp", "x11", "aqua", "browser"] as const),
    user: optStr(value, "user", L3.idChars),
    display: optStr(value, "display", L3.idChars),
    interactive: bool(value, "interactive"),
    locked: bool(value, "locked"),
    width: int(value, "width", 0, L2.maxCoordinate),
    height: int(value, "height", 0, L2.maxCoordinate),
    scale: num(value, "scale", 0, L3.recordedScaleMax),
    missingPermissions: strList(value, "missingPermissions", 16, L3.idChars),
  });
  if (!parsed.ok) return parsed;
  let busy: DeskSession["busy"] = null;
  const rawBusy = value["busy"];
  if (rawBusy !== null && rawBusy !== undefined) {
    if (!isObject(rawBusy)) return bad("busy must be an object or null");
    const b = all({
      jobId: optStr(rawBusy, "jobId", L3.idChars),
      holderKind: optOneOf(rawBusy, "holderKind", HOLDER_KINDS),
    });
    if (!b.ok) return bad(`busy.${b.error}`);
    busy = withOptional<NonNullable<DeskSession["busy"]>>({}, b.value);
  }
  const { user, display, ...required } = parsed.value;
  return ok(withOptional<DeskSession>({ ...required, busy }, { user, display }));
}

// ---------------------------------------------------------------------------
// Consent subjects and the run entry
// ---------------------------------------------------------------------------

export function parseDeskSubject(value: unknown): DeskParseResult<DeskSubject> {
  if (!isObject(value)) return bad("subject must be an object");
  const parsed = all({
    subjectKind: oneOf(value, "subjectKind", [
      "steward",
      "workflow",
      "fluidgrids_automation",
    ] as const),
    subjectRef: str(value, "subjectRef", L3.idChars),
    subjectVersion: optStr(value, "subjectVersion", L3.idChars),
    displayName: str(value, "displayName", L3.selectorString),
    grantId: optStr(value, "grantId", L3.idChars),
    grantVersion: optStr(value, "grantVersion", L3.idChars),
    apps: strList(value, "apps", L3.subjectApps, L3.nameChars),
  });
  if (!parsed.ok) return bad(`subject.${parsed.error}`);
  const { subjectKind, subjectRef, displayName, apps, ...rest } = parsed.value;
  return ok(withOptional<DeskSubject>({ subjectKind, subjectRef, displayName, apps }, rest));
}

function parseCheckpoint(value: unknown): DeskParseResult<DeskRunCheckpoint> {
  if (!isObject(value)) return bad("checkpoint must be an object");
  const parsed = all({
    stepIndex: int(value, "stepIndex", 0, L3.runSteps - 1),
    vars: record(value, "vars", L3.runScriptBytes),
  });
  return parsed.ok ? ok(parsed.value) : bad(`checkpoint.${parsed.error}`);
}

function parseSecretRefs(
  value: unknown,
  max: number = L3.runSecretRefs,
): DeskParseResult<Array<{ stepId: string; ref: string }>> {
  if (!Array.isArray(value) || value.length > max) {
    return bad(`secretRefs must be at most ${max} entries`);
  }
  const out: Array<{ stepId: string; ref: string }> = [];
  for (const [i, entry] of value.entries()) {
    if (!isObject(entry)) return bad(`secretRefs[${i}] must be an object`);
    const parsed = all({
      stepId: str(entry, "stepId", L3.idChars),
      ref: str(entry, "ref", L2.maxShortString),
    });
    if (!parsed.ok) return bad(`secretRefs[${i}].${parsed.error}`);
    out.push(parsed.value);
  }
  return ok(out);
}

/** Parse a `desk.run` request (section 7.1). `script` must be an object, never JSON text. */
export function parseDeskRunRequest(value: unknown): DeskParseResult<DeskRunRequest> {
  if (!isObject(value)) return bad("request must be an object");
  if (value["deskContractVersion"] !== DESK_CONTRACT_VERSION) {
    return bad("deskContractVersion must be 3");
  }
  const parsed = all({
    jobId: str(value, "jobId", L3.idChars),
    deskId: str(value, "deskId", L3.idChars),
    provider: optStr(value, "provider", L3.idChars),
    fencingToken: token(value, "fencingToken"),
    idempotencyKey: str(value, "idempotencyKey", L3.idChars),
    subject: parseDeskSubject(value["subject"]),
    script: record(value, "script", L3.runScriptBytes),
    schemaHash: str(value, "schemaHash", L3.idChars),
    inputs: optRecord(value, "inputs", L3.runScriptBytes),
    secretRefs:
      value["secretRefs"] === undefined ? ok(undefined) : parseSecretRefs(value["secretRefs"]),
    allowShell: bool(value, "allowShell"),
    screenshots: optOneOf(value, "screenshots", ["failure", "every_step", "off"] as const),
    timeoutMs: int(value, "timeoutMs", L3.runTimeoutMinMs, L3.runTimeoutMaxMs),
    stepTimeoutMs: optInt(value, "stepTimeoutMs", 1, L3.runTimeoutMaxMs),
    startAtStep: optInt(value, "startAtStep", 0, L3.runSteps - 1),
    checkpoint:
      value["checkpoint"] === undefined ? ok(undefined) : parseCheckpoint(value["checkpoint"]),
  });
  if (!parsed.ok) return parsed;
  const p = parsed.value;
  if (p.stepTimeoutMs !== undefined && p.stepTimeoutMs > p.timeoutMs) {
    return bad("stepTimeoutMs must not exceed timeoutMs");
  }
  const {
    provider,
    inputs,
    secretRefs,
    stepTimeoutMs,
    startAtStep,
    checkpoint,
    screenshots,
    ...required
  } = p;
  return ok(
    withOptional<DeskRunRequest>(
      {
        deskContractVersion: DESK_CONTRACT_VERSION,
        ...required,
        screenshots: screenshots ?? "failure",
      },
      { provider, inputs, secretRefs, stepTimeoutMs, startAtStep, checkpoint },
    ),
  );
}

export function parseDeskCancelRequest(value: unknown): DeskParseResult<DeskCancelRequest> {
  if (!isObject(value)) return bad("request must be an object");
  const parsed = all({
    jobId: str(value, "jobId", L3.idChars),
    reason: optStr(value, "reason", L3.logMessageChars),
  });
  if (!parsed.ok) return parsed;
  return ok(
    withOptional<DeskCancelRequest>({ jobId: parsed.value.jobId }, { reason: parsed.value.reason }),
  );
}

export function parseDeskResumeRequest(value: unknown): DeskParseResult<DeskResumeRequest> {
  if (!isObject(value)) return bad("request must be an object");
  const parsed = all({
    jobId: str(value, "jobId", L3.idChars),
    fencingToken: token(value, "fencingToken"),
    secretRefs:
      value["secretRefs"] === undefined
        ? ok(undefined)
        : parseSecretRefs(value["secretRefs"], L3.resumeSecretRefs),
  });
  if (!parsed.ok) return parsed;
  const { jobId, fencingToken, secretRefs } = parsed.value;
  return ok(withOptional<DeskResumeRequest>({ jobId, fencingToken }, { secretRefs }));
}

// ---------------------------------------------------------------------------
// Job events (upward, untrusted)
// ---------------------------------------------------------------------------

const ERROR_CODE = /^[A-Z][A-Z0-9_]{0,63}$/;

function jobError(value: unknown, label: string): DeskParseResult<DeskJobError> {
  if (!isObject(value)) return bad(`${label} must be an object`);
  const code = value["code"];
  if (typeof code !== "string" || !ERROR_CODE.test(code)) {
    return bad(`${label}.code must be an upper-case error code`);
  }
  const parsed = all({
    message: str(value, "message", L3.logMessageChars),
    detail: optRecord(value, "detail", L3.jobEventBytes),
  });
  if (!parsed.ok) return bad(`${label}.${parsed.error}`);
  return ok(
    withOptional<DeskJobError>(
      { code, message: parsed.value.message },
      { detail: parsed.value.detail },
    ),
  );
}

function timestamp(fields: Fields, key: string): DeskParseResult<string> {
  const at = str(fields, key, 64);
  if (!at.ok) return at;
  return Number.isNaN(Date.parse(at.value)) ? bad(`${key} must be an ISO timestamp`) : at;
}

const STRICT_ISO_TIMESTAMP =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(Z|([+-])(\d{2}):(\d{2}))$/;

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const maxDay = month === 2 && leap ? 29 : (DAYS_IN_MONTH[month - 1] ?? 0);
  return day <= maxDay;
}

function strictIsoTimestamp(fields: Fields, key: string): DeskParseResult<string> {
  const at = str(fields, key, 64);
  if (!at.ok) return at;
  const m = STRICT_ISO_TIMESTAMP.exec(at.value);
  if (!m) return bad(`${key} must be an ISO-8601 timestamp`);
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6]);
  if (
    !isValidCalendarDate(year, month, day) ||
    hour > 23 ||
    minute > 59 ||
    second > 59 ||
    (m[9] !== undefined && (Number(m[9]) > 23 || Number(m[10]) > 59)) ||
    Number.isNaN(Date.parse(at.value))
  ) {
    return bad(`${key} must be an ISO-8601 timestamp`);
  }
  return at;
}

function optStrictIsoTimestamp(fields: Fields, key: string): DeskParseResult<string | undefined> {
  return own(fields, key) === undefined ? ok(undefined) : strictIsoTimestamp(fields, key);
}

function cleanStr(
  fields: Fields,
  key: string,
  max: number = L3.nameChars,
): DeskParseResult<string> {
  const value = str(fields, key, max);
  if (!value.ok) return value;
  if (hasUnsafeDisplayChar(value.value)) {
    return bad(`${key} must not contain control or bidi formatting characters`);
  }
  return value;
}

function optCleanStr(
  fields: Fields,
  key: string,
  max: number = L3.nameChars,
): DeskParseResult<string | undefined> {
  return own(fields, key) === undefined ? ok(undefined) : cleanStr(fields, key, max);
}

const DURATION_MAX = L3.runTimeoutMaxMs * 2;

function parseJobEvent(value: Fields): DeskParseResult<DeskJobEvent> {
  const id = L3.idChars;
  switch (value["kind"]) {
    case "started": {
      const p = all({
        at: timestamp(value, "at"),
        sessionKey: str(value, "sessionKey", id),
        provider: str(value, "provider", id),
        stepCount: int(value, "stepCount", 0, L3.runSteps),
      });
      return p.ok ? ok({ kind: "started", ...p.value }) : p;
    }
    case "step_started": {
      const p = all({
        stepId: str(value, "stepId", id),
        stepPath: str(value, "stepPath", L2.maxShortString),
        action: str(value, "action", id),
        at: timestamp(value, "at"),
      });
      return p.ok ? ok({ kind: "step_started", ...p.value }) : p;
    }
    case "step_succeeded": {
      const p = all({
        stepId: str(value, "stepId", id),
        stepPath: str(value, "stepPath", L2.maxShortString),
        durationMs: int(value, "durationMs", 0, DURATION_MAX),
        resolvedBy: optStr(value, "resolvedBy", id),
      });
      if (!p.ok) return p;
      const { resolvedBy, ...rest } = p.value;
      return ok(withOptional<DeskJobEvent>({ kind: "step_succeeded", ...rest }, { resolvedBy }));
    }
    case "step_failed": {
      const p = all({
        stepId: str(value, "stepId", id),
        stepPath: str(value, "stepPath", L2.maxShortString),
        durationMs: int(value, "durationMs", 0, DURATION_MAX),
        error: jobError(value["error"], "error"),
      });
      return p.ok ? ok({ kind: "step_failed", ...p.value }) : p;
    }
    case "step_warning": {
      const p = all({
        stepId: str(value, "stepId", id),
        code: str(value, "code", 64),
        message: str(value, "message", L3.logMessageChars),
      });
      return p.ok ? ok({ kind: "step_warning", ...p.value }) : p;
    }
    case "log": {
      const p = all({
        level: oneOf(value, "level", ["debug", "info", "warn", "error"] as const),
        message: str(value, "message", L3.logMessageChars),
        stepId: optStr(value, "stepId", id),
      });
      if (!p.ok) return p;
      const { stepId, ...rest } = p.value;
      return ok(withOptional<DeskJobEvent>({ kind: "log", ...rest }, { stepId }));
    }
    case "checkpoint": {
      const p = all({
        stepIndex: int(value, "stepIndex", 0, L3.runSteps - 1),
        vars: record(value, "vars", L3.jobEventBytes),
      });
      return p.ok ? ok({ kind: "checkpoint", ...p.value }) : p;
    }
    case "screenshot": {
      const p = all({
        stepId: str(value, "stepId", id),
        reason: oneOf(value, "reason", ["failure", "step"] as const),
        mime: oneOf(value, "mime", ["image/jpeg", "image/png"] as const),
        dataBase64: str(value, "dataBase64", L3.screenshotBase64Bytes),
      });
      if (!p.ok) return p;
      if (!BASE64.test(p.value.dataBase64)) return bad("dataBase64 must be base64");
      return ok({ kind: "screenshot", ...p.value });
    }
    case "paused": {
      const p = all({
        reason: oneOf(value, "reason", ["takeover", "user_input"] as const),
        stepId: str(value, "stepId", id),
        at: timestamp(value, "at"),
      });
      return p.ok ? ok({ kind: "paused", ...p.value }) : p;
    }
    case "resumed": {
      const at = timestamp(value, "at");
      return at.ok ? ok({ kind: "resumed", at: at.value }) : at;
    }
    case "finished": {
      const p = all({
        status: oneOf(value, "status", ["succeeded", "failed", "cancelled"] as const),
        outputs: optRecord(value, "outputs", L3.jobEventBytes),
        error: value["error"] === undefined ? ok(undefined) : jobError(value["error"], "error"),
        failedStep: optStr(value, "failedStep", id),
        stepCount: int(value, "stepCount", 0, L3.runSteps),
        durationMs: int(value, "durationMs", 0, DURATION_MAX),
      });
      if (!p.ok) return p;
      const { outputs, error, failedStep, ...rest } = p.value;
      return ok(
        withOptional<DeskJobEvent>({ kind: "finished", ...rest }, { outputs, error, failedStep }),
      );
    }
    default:
      return bad(`unknown event kind: ${String(value["kind"])}`);
  }
}

/** Parse one upward `desk.job.event` message. Everything in it came from a machine and is untrusted. */
export function parseDeskJobEventEnvelope(value: unknown): DeskParseResult<DeskJobEventEnvelope> {
  if (!isObject(value)) return bad("event must be an object");
  if (deskJsonBytes(value) > L3.jobEventBytes) {
    return bad(`an event is larger than ${L3.jobEventBytes} bytes`);
  }
  const parsed = all({
    jobId: str(value, "jobId", L3.idChars),
    seq: int(value, "seq", 1, Number.MAX_SAFE_INTEGER),
  });
  if (!parsed.ok) return parsed;
  if (!isObject(value["event"])) return bad("event.event must be an object");
  const event = parseJobEvent(value["event"]);
  if (!event.ok) return bad(`event.${event.error}`);
  return ok({ ...parsed.value, event: event.value });
}

// ---------------------------------------------------------------------------
// Frame stream and takeover input
// ---------------------------------------------------------------------------

export function parseDeskStreamStart(value: unknown): DeskParseResult<DeskStreamStart> {
  if (!isObject(value)) return bad("request must be an object");
  const viewer = value["viewer"];
  if (!isObject(viewer)) return bad("viewer must be an object");
  const v = all({
    holderKind: oneOf(viewer, "holderKind", HOLDER_KINDS),
    holderRef: str(viewer, "holderRef", L3.idChars),
  });
  if (!v.ok) return bad(`viewer.${v.error}`);
  const parsed = all({
    streamId: str(value, "streamId", L3.idChars),
    sessionKey: str(value, "sessionKey", L3.idChars),
    maxFps: optInt(value, "maxFps", 1, L3.frameFps),
    maxWidth: optInt(value, "maxWidth", 1, L3.frameWidth),
    quality: optInt(value, "quality", 1, L3.frameQuality),
  });
  if (!parsed.ok) return parsed;
  const { streamId, sessionKey, ...rest } = parsed.value;
  return ok(withOptional<DeskStreamStart>({ streamId, sessionKey, viewer: v.value }, rest));
}

export function parseDeskStreamStop(value: unknown): DeskParseResult<DeskStreamStop> {
  if (!isObject(value)) return bad("request must be an object");
  const streamId = str(value, "streamId", L3.idChars);
  return streamId.ok ? ok({ streamId: streamId.value }) : streamId;
}

const BUTTONS = ["left", "right", "middle"] as const;

export function parseDeskInputEvent(value: unknown): DeskParseResult<DeskInputEvent> {
  if (!isObject(value)) return bad("input event must be an object");
  const max = L2.maxCoordinate;
  const point = () => all({ x: int(value, "x", 0, max), y: int(value, "y", 0, max) });
  const kind = value["kind"];
  switch (kind) {
    case "pointer_move": {
      const p = point();
      return p.ok ? ok({ kind, ...p.value }) : p;
    }
    case "pointer_down":
    case "pointer_up": {
      const p = all({
        x: int(value, "x", 0, max),
        y: int(value, "y", 0, max),
        button: oneOf(value, "button", BUTTONS),
      });
      return p.ok ? ok({ kind, ...p.value }) : p;
    }
    case "wheel": {
      const p = all({
        x: int(value, "x", 0, max),
        y: int(value, "y", 0, max),
        dx: int(value, "dx", -L2.maxScroll, L2.maxScroll),
        dy: int(value, "dy", -L2.maxScroll, L2.maxScroll),
      });
      return p.ok ? ok({ kind, ...p.value }) : p;
    }
    case "key_down":
    case "key_up": {
      const key = str(value, "key", L3.keyNameChars);
      return key.ok ? ok({ kind, key: key.value }) : key;
    }
    case "text": {
      const text = str(value, "text", L3.inputTextChars);
      return text.ok ? ok({ kind, text: text.value }) : text;
    }
    default:
      return bad(`unknown input kind: ${String(kind)}`);
  }
}

export function parseDeskInputCommand(value: unknown): DeskParseResult<DeskInputCommand> {
  if (!isObject(value)) return bad("request must be an object");
  const parsed = all({
    streamId: str(value, "streamId", L3.idChars),
    sessionKey: str(value, "sessionKey", L3.idChars),
    fencingToken: token(value, "fencingToken"),
  });
  if (!parsed.ok) return parsed;
  const events = value["events"];
  if (!Array.isArray(events) || events.length === 0 || events.length > L3.inputEvents) {
    return bad(`events must hold 1 to ${L3.inputEvents} input events`);
  }
  const out: DeskInputEvent[] = [];
  for (const [i, event] of events.entries()) {
    const e = parseDeskInputEvent(event);
    if (!e.ok) return bad(`events[${i}]: ${e.error}`);
    out.push(e.value);
  }
  return ok({ ...parsed.value, events: out });
}

// ---------------------------------------------------------------------------
// Desktop window binding, match window, native recording input, picker, and indicators
// ---------------------------------------------------------------------------

/** Parse a desktop window binding verified before typing sensitive input (P2-17c, contract §7.4). */
export function parseDeskWindowBinding(
  value: unknown,
  label = "expectedWindow",
): DeskParseResult<DeskWindowBinding> {
  if (!isObject(value)) return bad(`${label} must be an object`);
  const parsed = all({
    app: appName(value, "app"),
    processName: appName(value, "processName"),
    windowTitle: optCleanStr(value, "windowTitle", L3.nameChars),
  });
  if (!parsed.ok) return bad(`${label}.${parsed.error}`);
  if (hasUnsafeDisplayChar(parsed.value.app) || hasUnsafeDisplayChar(parsed.value.processName)) {
    return bad(`${label} must not contain control or bidi formatting characters`);
  }
  const { app, processName, windowTitle } = parsed.value;
  return ok(withOptional<DeskWindowBinding>({ app, processName }, { windowTitle }));
}

/** Parse optional window metadata attached to a `DeskMatch` (P2-17c / BOFF-19528). */
export function parseDeskMatchWindow(
  value: unknown,
  label = "window",
): DeskParseResult<DeskMatchWindow> {
  if (!isObject(value)) return bad(`${label} must be an object`);
  const parsed = all({
    app: optCleanStr(value, "app", L3.nameChars),
    title: optCleanStr(value, "title", L3.nameChars),
    processName: optCleanStr(value, "processName", L3.nameChars),
    className: optCleanStr(value, "className", L3.selectorString),
  });
  if (!parsed.ok) return bad(`${label}.${parsed.error}`);
  return ok(withOptional<DeskMatchWindow>({}, parsed.value));
}

/**
 * Parse one native local user input event from a desktop provider's
 * `onRecordInput` hook (BOFF-19528, contract §17).
 */
export function parseDeskProviderRecordInput(
  value: unknown,
): DeskParseResult<DeskProviderRecordInput> {
  if (!isObject(value)) return bad("record input must be an object");
  const at = optStrictIsoTimestamp(value, "at");
  if (!at.ok) return at;
  const max = L2.maxCoordinate;
  const kind = own(value, "kind");
  switch (kind) {
    case "pointer": {
      const p = all({
        x: int(value, "x", -max, max),
        y: int(value, "y", -max, max),
        button: oneOf(value, "button", BUTTONS),
      });
      if (!p.ok) return p;
      const rawCount = own(value, "count");
      let count: 1 | 2 | undefined;
      if (rawCount !== undefined) {
        if (rawCount !== 1 && rawCount !== 2) return bad("count must be 1 or 2");
        count = rawCount;
      }
      return ok(
        withOptional<Extract<DeskProviderRecordInput, { kind: "pointer" }>>(
          { kind, ...p.value },
          { count, at: at.value },
        ),
      );
    }
    case "key": {
      const rawKeys = own(value, "keys");
      if (!Array.isArray(rawKeys) || rawKeys.length === 0 || rawKeys.length > L3.recordKeysMax) {
        return bad(
          `keys must be 1 to ${L3.recordKeysMax} non-empty key names of at most ${L3.recordKeyChars} characters`,
        );
      }
      const keys: string[] = [];
      for (let i = 0; i < rawKeys.length; i++) {
        const desc = Object.getOwnPropertyDescriptor(rawKeys, i);
        const k: unknown = desc !== undefined && "value" in desc ? desc.value : undefined;
        if (
          typeof k !== "string" ||
          k.length === 0 ||
          k.length > L3.recordKeyChars ||
          hasUnsafeDisplayChar(k)
        ) {
          return bad(
            `keys must be 1 to ${L3.recordKeysMax} non-empty key names of at most ${L3.recordKeyChars} characters`,
          );
        }
        keys.push(k);
      }
      return ok(
        withOptional<Extract<DeskProviderRecordInput, { kind: "key" }>>(
          { kind, keys },
          { at: at.value },
        ),
      );
    }
    case "text": {
      const hasModern = Object.hasOwn(value, "fieldSecret");
      const modernDesc = hasModern
        ? Object.getOwnPropertyDescriptor(value, "fieldSecret")
        : undefined;
      if (hasModern && (!modernDesc || !("value" in modernDesc))) {
        return bad("fieldSecret must be a data property");
      }
      const hasLegacy = Object.hasOwn(value, "secret");
      const legacyDesc = hasLegacy ? Object.getOwnPropertyDescriptor(value, "secret") : undefined;
      if (hasLegacy && (!legacyDesc || !("value" in legacyDesc))) {
        return bad("secret must be a data property");
      }
      const p = all({
        text: str(value, "text", L3.recordTextChars),
        fieldSecret: optOneOf(value, "fieldSecret", DESK_FIELD_SECRET_VALUES),
        secret: own(value, "secret") === undefined ? ok(undefined) : bool(value, "secret"),
      });
      if (!p.ok) return p;
      const { text, fieldSecret, secret } = p.value;
      if (
        (fieldSecret === "secret" && secret === false) ||
        (fieldSecret === "plain" && secret === true) ||
        (hasModern && fieldSecret === undefined && secret === false)
      ) {
        return bad("fieldSecret and secret conflict");
      }
      return ok(
        withOptional<Extract<DeskProviderRecordInput, { kind: "text" }>>(
          { kind, text },
          { fieldSecret, secret, at: at.value },
        ),
      );
    }
    case "window": {
      const p = all({
        app: cleanStr(value, "app", L3.nameChars),
        title: optCleanStr(value, "title", L3.nameChars),
        processName: optCleanStr(value, "processName", L3.nameChars),
      });
      if (!p.ok) return p;
      const { app, title, processName } = p.value;
      return ok(
        withOptional<Extract<DeskProviderRecordInput, { kind: "window" }>>(
          { kind, app },
          { title, processName, at: at.value },
        ),
      );
    }
    default:
      return bad(`unknown record input kind: ${String(kind)}`);
  }
}

/**
 * Parse the signed virtual-desktop pixel coordinates returned by a provider's
 * `pickPoint` hook (BOFF-19528).
 */
export function parseDeskPickPointResult(value: unknown): DeskParseResult<DeskPickPointResult> {
  if (!isObject(value)) return bad("pick result must be an object");
  const max = L2.maxCoordinate;
  const parsed = all({
    x: int(value, "x", -max, max),
    y: int(value, "y", -max, max),
    button: optOneOf(value, "button", BUTTONS),
  });
  if (!parsed.ok) return parsed;
  const { x, y, button } = parsed.value;
  return ok(withOptional<DeskPickPointResult>({ x, y }, { button }));
}

/** Parse a `DeskRecordingState` passed to `showRecording` (BOFF-19528). */
export function parseDeskRecordingState(value: unknown): DeskParseResult<DeskRecordingState> {
  if (!isObject(value)) return bad("recording state must be an object");
  const parsed = all({
    recordingId: cleanStr(value, "recordingId", L3.idChars),
    label: cleanStr(value, "label", L3.selectorString),
    since: strictIsoTimestamp(value, "since"),
    holderKind: oneOf(value, "holderKind", ["workflow", "steward"] as const),
  });
  return parsed.ok ? ok(parsed.value) : parsed;
}

/** Parse a `DeskIndicatorState` passed to `showIndicator` (BOFF-16567 / BOFF-19528). */
export function parseDeskIndicatorState(value: unknown): DeskParseResult<DeskIndicatorState> {
  if (!isObject(value)) return bad("indicator state must be an object");
  const parsed = all({
    stewardId: cleanStr(value, "stewardId", L3.idChars),
    stewardName: cleanStr(value, "stewardName", L3.selectorString),
    since: strictIsoTimestamp(value, "since"),
    holderKind: optOneOf(value, "holderKind", ["workflow"] as const),
    mode: optOneOf(value, "mode", DESK_INDICATOR_MODES),
  });
  if (!parsed.ok) return parsed;
  const { stewardId, stewardName, since, holderKind, mode } = parsed.value;
  return ok(
    withOptional<DeskIndicatorState>({ stewardId, stewardName, since }, { holderKind, mode }),
  );
}
