import { describe, expect, it } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import {
  DESK_ACTION_TYPES,
  DESK_BRIDGE_COMMANDS,
  DESK_CONTRACT_VERSION,
  DESK_ERROR_CODES,
  DESK_FIELD_SECRET_VALUES,
  DESK_INDICATOR_MODES,
  DESK_TARGET_KINDS,
  DESK_V2_ACTION_TYPES,
  DESK_V2_ERROR_CODE_OF,
  DESK_V2_ERROR_CODES,
  DESK_V3_ACTION_TYPES,
  DESK_V3_ERROR_CODES,
  DESK_V3_LIMITS,
  type DeskActResult,
  deskErrorCodeFor,
  deskJsonBytes,
  deskResultFor,
  isDeskActionType,
  isDeskErrorCode,
  isDeskV2ActionType,
  isDeskV3ErrorCode,
  parseDeskActRequest,
  parseDeskAction,
  parseDeskBounds,
  parseDeskCancelRequest,
  parseDeskCapabilities,
  parseDeskIndicatorState,
  parseDeskInputCommand,
  parseDeskInputEvent,
  parseDeskJobEventEnvelope,
  parseDeskMatchWindow,
  parseDeskPickPointResult,
  parseDeskProviderCapabilities,
  parseDeskProviderRecordInput,
  parseDeskRecordingState,
  parseDeskResumeRequest,
  parseDeskRunRequest,
  parseDeskSession,
  parseDeskStreamStart,
  parseDeskStreamStop,
  parseDeskSubject,
  parseDeskTarget,
  parseDeskWindowBinding,
  resolveDeskFieldSecret,
} from "../../src/desk-types/index.js";
import * as deskEntry from "../../src/desk/index.js";

/** A 1x1 PNG. */
const PNG_1X1 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

/** A PNG header claiming `w` by `h` pixels (enough for the IHDR check). */
function pngOf(w: number, h: number): string {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(bytes.buffer).setUint32(16, w);
  new DataView(bytes.buffer).setUint32(20, h);
  return btoa(String.fromCharCode(...bytes));
}

const ok = <T>(r: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!r.ok) throw new Error(`expected ok, got: ${r.error}`);
  return r.value;
};
const err = (r: { ok: boolean; error?: string }): string => {
  expect(r.ok).toBe(false);
  return r.error ?? "";
};

describe("vocabulary", () => {
  it("keeps the 12 version 2 actions first, in today's order, and appends the 12 v3 actions", () => {
    expect(DESK_V2_ACTION_TYPES).toEqual([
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
    ]);
    expect(DESK_ACTION_TYPES.slice(0, 12)).toEqual([...DESK_V2_ACTION_TYPES]);
    expect(DESK_ACTION_TYPES.slice(12)).toEqual([...DESK_V3_ACTION_TYPES]);
    expect(DESK_V3_ACTION_TYPES).toEqual([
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
    ]);
  });

  it("keeps the 10 version 2 error codes first and appends the five v3 codes in order", () => {
    expect(DESK_V2_ERROR_CODES).toHaveLength(10);
    expect(DESK_ERROR_CODES.slice(0, 10)).toEqual([...DESK_V2_ERROR_CODES]);
    expect(DESK_ERROR_CODES.slice(10)).toEqual([
      "UNEXPECTED_WINDOW",
      "DESK_UNAVAILABLE",
      "UNSUPPORTED_ON_DESK",
      "SHELL_NOT_ALLOWED",
      "CONSENT_REQUIRED",
    ]);
    expect(DESK_CONTRACT_VERSION).toBe(3);
    expect(DESK_TARGET_KINDS).toEqual(["ref", "point", "window", "selector", "image", "text"]);
  });

  it("maps every v3 code to a version 2 code for callers that did not opt in", () => {
    for (const code of DESK_V3_ERROR_CODES) {
      expect(DESK_V2_ERROR_CODES).toContain(DESK_V2_ERROR_CODE_OF[code]);
      expect(deskErrorCodeFor(code, undefined)).toBe(DESK_V2_ERROR_CODE_OF[code]);
      expect(deskErrorCodeFor(code, 2)).toBe(DESK_V2_ERROR_CODE_OF[code]);
      expect(deskErrorCodeFor(code, 3)).toBe(code);
    }
    expect(DESK_V2_ERROR_CODE_OF).toEqual({
      UNEXPECTED_WINDOW: "TARGET_NOT_FOUND",
      DESK_UNAVAILABLE: "DESK_OFFLINE",
      UNSUPPORTED_ON_DESK: "DESK_OFFLINE",
      SHELL_NOT_ALLOWED: "OUTSIDE_WORKSPACE_FOLDER",
      CONSENT_REQUIRED: "LOCAL_CONSENT_OFF",
    });
    for (const code of DESK_V2_ERROR_CODES) expect(deskErrorCodeFor(code, undefined)).toBe(code);
  });

  it("strips error.detail and v3 codes from results for version 2 callers only", () => {
    const result: DeskActResult = {
      ok: false,
      provenance: "UNTRUSTED",
      error: { code: "UNSUPPORTED_ON_DESK", message: "no", detail: { a: 1 } },
    };
    expect(deskResultFor(result, undefined)).toEqual({
      ok: false,
      provenance: "UNTRUSTED",
      error: { code: "DESK_OFFLINE", message: "no" },
    });
    expect(deskResultFor(result, 3)).toBe(result);
    const fine: DeskActResult = { ok: true, provenance: "UNTRUSTED" };
    expect(deskResultFor(fine, undefined)).toBe(fine);
  });

  it("has type guards for codes and actions", () => {
    expect(isDeskErrorCode("KILL_SWITCH")).toBe(true);
    expect(isDeskErrorCode("ELEMENT_NOT_FOUND")).toBe(false);
    expect(isDeskErrorCode(7)).toBe(false);
    expect(isDeskV3ErrorCode("CONSENT_REQUIRED")).toBe(true);
    expect(isDeskV3ErrorCode("KILL_SWITCH")).toBe(false);
    expect(isDeskV3ErrorCode(null)).toBe(false);
    expect(isDeskActionType("find")).toBe(true);
    expect(isDeskActionType("evaluate")).toBe(false);
    expect(isDeskActionType(1)).toBe(false);
    expect(isDeskV2ActionType("click")).toBe(true);
    expect(isDeskV2ActionType("find")).toBe(false);
    expect(isDeskV2ActionType(undefined)).toBe(false);
  });

  it("names every bridge command of section 12", () => {
    expect(DESK_BRIDGE_COMMANDS["desk.run"]).toBe("DESK_RUN");
    expect(DESK_BRIDGE_COMMANDS["desk.secret.redeem"]).toBeNull();
    expect(Object.keys(DESK_BRIDGE_COMMANDS)).toHaveLength(15);
  });

  it("is re-exported unchanged by @vibecontrols/plugin-sdk/desk", () => {
    expect(deskEntry.DESK_ACTION_TYPES).toBe(DESK_ACTION_TYPES);
    expect(deskEntry.DESK_ERROR_CODES).toBe(DESK_ERROR_CODES);
    expect(deskEntry.parseDeskAction).toBe(parseDeskAction);
    expect(deskEntry.parseDeskProviderRecordInput).toBe(parseDeskProviderRecordInput);
    expect(deskEntry.parseDeskPickPointResult).toBe(parseDeskPickPointResult);
    expect(deskEntry.parseDeskRecordingState).toBe(parseDeskRecordingState);
    expect(deskEntry.parseDeskIndicatorState).toBe(parseDeskIndicatorState);
    expect(deskEntry.parseDeskWindowBinding).toBe(parseDeskWindowBinding);
    expect(deskEntry.parseDeskMatchWindow).toBe(parseDeskMatchWindow);
    expect(deskEntry.resolveDeskFieldSecret).toBe(resolveDeskFieldSecret);
  });
});

describe("browser safety of desk-types", () => {
  it("imports nothing from node or outside its own folder", () => {
    const dir = join(import.meta.dir, "../../src/desk-types");
    for (const file of readdirSync(dir)) {
      const source = readFileSync(join(dir, file), "utf8");
      const imports = [...source.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1] ?? "");
      for (const spec of imports) {
        expect(spec.startsWith("./")).toBe(true);
      }
      expect(/from\s+["']node:|import\(\s*["']node:/.test(source)).toBe(false);
      expect(/\brequire\(|\bBuffer\.|\bprocess\./.test(source)).toBe(false);
    }
  });
});

describe("parseDeskAction: version 2 goldens", () => {
  // Inputs and outputs as vibe-plugin-desk's parser (src/actions.ts) produces them today.
  const goldens: Array<[unknown, unknown]> = [
    [{ type: "screenshot", extra: 1 }, { type: "screenshot" }],
    [{ type: "snapshot" }, { type: "snapshot" }],
    [{ type: "snapshot", foo: "bar" }, { type: "snapshot" }],
    [
      { type: "click", target: { by: "ref", ref: "e1", x: 1 }, button: "right", count: 2 },
      { type: "click", target: { by: "ref", ref: "e1" }, button: "right", count: 2 },
    ],
    [
      { type: "click", target: { by: "point", x: 0, y: 32767 } },
      { type: "click", target: { by: "point", x: 0, y: 32767 } },
    ],
    [
      { type: "click", target: { by: "window", app: "Notes", title: "A" } },
      { type: "click", target: { by: "window", app: "Notes", title: "A" } },
    ],
    [
      { type: "type", text: "hi" },
      { type: "type", text: "hi" },
    ],
    [
      { type: "type", target: { by: "window", app: "x" }, text: "hi" },
      { type: "type", target: { by: "window", app: "x" }, text: "hi" },
    ],
    [
      {
        type: "secret_fill",
        target: { by: "ref", ref: "e2" },
        secretRef: "s1",
        expectedOrigin: "https://example.com",
      },
      {
        type: "secret_fill",
        target: { by: "ref", ref: "e2" },
        secretRef: "s1",
        expectedOrigin: "https://example.com",
      },
    ],
    [
      { type: "key", keys: ["ctrl", "s"] },
      { type: "key", keys: ["ctrl", "s"] },
    ],
    [
      { type: "scroll", dx: -10, dy: 10 },
      { type: "scroll", dx: -10, dy: 10 },
    ],
    [
      { type: "scroll", target: { by: "ref", ref: "e3" }, dx: 0, dy: 1 },
      { type: "scroll", target: { by: "ref", ref: "e3" }, dx: 0, dy: 1 },
    ],
    [
      { type: "navigate", url: "https://a.test/x" },
      { type: "navigate", url: "https://a.test/x" },
    ],
    [
      { type: "focus_window", app: "Notes" },
      { type: "focus_window", app: "Notes" },
    ],
    [
      { type: "focus_window", app: "Notes", title: "T" },
      { type: "focus_window", app: "Notes", title: "T" },
    ],
    [
      { type: "shell", command: "ls", timeoutMs: 1000 },
      { type: "shell", command: "ls", timeoutMs: 1000 },
    ],
    [
      { type: "shell", command: "ls", cwd: "sub", timeoutMs: 1000 },
      { type: "shell", command: "ls", cwd: "sub", timeoutMs: 1000 },
    ],
    [
      { type: "read_file", path: "a.txt", maxBytes: 10 },
      { type: "read_file", path: "a.txt", maxBytes: 10 },
    ],
    [
      { type: "write_file", path: "a.txt", content: "" },
      { type: "write_file", path: "a.txt", content: "" },
    ],
  ];

  for (const [input, output] of goldens) {
    it(`parses ${JSON.stringify(input)} unchanged`, () => {
      expect<unknown>(ok(parseDeskAction(input))).toEqual(output);
    });
  }

  const refusals: Array<[unknown, string]> = [
    [null, "action must be an object"],
    [[], "action must be an object"],
    [{ type: "evaluate" }, "unknown action type: evaluate"],
    [{ type: "click" }, "target must be an object"],
    [{ type: "click", target: { by: "css", value: "x" } }, "target.by must be one of"],
    [{ type: "click", target: { by: "ref", ref: "" } }, "ref must be a non-empty string"],
    [{ type: "click", target: { by: "point", x: -1, y: 0 } }, "x must be an integer"],
    [{ type: "click", target: { by: "point", x: 0, y: 1.5 } }, "y must be an integer"],
    [{ type: "click", target: { by: "window" } }, "app must be a non-empty string"],
    [{ type: "click", target: { by: "window", app: "a", title: "" } }, "title must be"],
    [{ type: "click", target: { by: "ref", ref: "e" }, button: "middle" }, "button must be"],
    [{ type: "click", target: { by: "ref", ref: "e" }, count: 3 }, "count must be 1 or 2"],
    [{ type: "type", text: "" }, "text must be a non-empty string"],
    [{ type: "type", text: "x".repeat(10_001) }, "text is longer than 10000"],
    [{ type: "type", text: "a", target: 5 }, "target must be an object"],
    [{ type: "secret_fill", target: 1 }, "target must be an object"],
    [{ type: "secret_fill", target: { by: "ref", ref: "e" } }, "secretRef must be"],
    [{ type: "secret_fill", target: { by: "ref", ref: "e" }, secretRef: "s" }, "expectedOrigin"],
    [
      {
        type: "secret_fill",
        target: { by: "ref", ref: "e" },
        secretRef: "s",
        expectedOrigin: "https://a.test/path",
      },
      "expectedOrigin must be an origin",
    ],
    [
      {
        type: "secret_fill",
        target: { by: "ref", ref: "e" },
        secretRef: "s",
        expectedOrigin: "not a url",
      },
      "expectedOrigin must be an origin",
    ],
    [{ type: "key", keys: [] }, "keys must be 1 to 16"],
    [{ type: "key", keys: ["x".repeat(65)] }, "keys must be 1 to 16"],
    [{ type: "scroll", dx: 10_001, dy: 0 }, "dx must be an integer"],
    [{ type: "scroll", dx: 0, dy: "1" }, "dy must be an integer"],
    [{ type: "scroll", dx: 0, dy: 0, target: [] }, "target must be an object"],
    [{ type: "navigate", url: "file:///etc/passwd" }, "url must be an absolute http(s) URL"],
    [{ type: "navigate", url: "nope" }, "url must be an absolute http(s) URL"],
    [{ type: "navigate" }, "url must be"],
    [{ type: "focus_window" }, "app must be"],
    [{ type: "focus_window", app: "a", title: 3 }, "title must be"],
    [{ type: "shell", timeoutMs: 1 }, "command must be"],
    [{ type: "shell", command: "ls", timeoutMs: 120_001 }, "timeoutMs must be an integer"],
    [{ type: "shell", command: "ls", timeoutMs: 1, cwd: "" }, "cwd must be"],
    [{ type: "read_file", maxBytes: 1 }, "path must be"],
    [{ type: "read_file", path: "a", maxBytes: 0 }, "maxBytes must be an integer"],
    [{ type: "write_file", content: "x" }, "path must be"],
    [{ type: "write_file", path: "a", content: 1 }, "content must be a string"],
  ];
  for (const [input, message] of refusals) {
    it(`refuses ${JSON.stringify(input)?.slice(0, 80)}`, () => {
      expect(err(parseDeskAction(input))).toContain(message);
    });
  }
});

describe("parseDeskTarget: v3 kinds", () => {
  it("parses a selector target and drops unknown keys", () => {
    expect(
      ok(
        parseDeskTarget({
          by: "selector",
          app: "notepad.exe",
          window: {
            title: "Untitled*",
            titleMatch: "wildcard",
            class: "Notepad",
            processName: "notepad",
            x: 1,
          },
          path: [
            { role: "Window", name: "Untitled - Notepad" },
            { role: "Button", automationId: "save", className: "Btn", index: 0, other: true },
          ],
          platform: "uia",
          junk: 1,
        }),
      ),
    ).toEqual({
      by: "selector",
      app: "notepad.exe",
      window: {
        title: "Untitled*",
        titleMatch: "wildcard",
        class: "Notepad",
        processName: "notepad",
      },
      path: [
        { role: "Window", name: "Untitled - Notepad" },
        { role: "Button", automationId: "save", className: "Btn", index: 0 },
      ],
      platform: "uia",
    });
    expect(
      ok(
        parseDeskTarget({
          by: "selector",
          path: [{ role: "button", css: "#save" }],
          platform: "css",
        }),
      ),
    ).toEqual({ by: "selector", path: [{ role: "button", css: "#save" }], platform: "css" });
  });

  it("refuses bad selector targets", () => {
    const base = { by: "selector", path: [{ role: "Button" }], platform: "uia" };
    expect(err(parseDeskTarget({ ...base, platform: "win32" }))).toContain(
      "platform must be one of",
    );
    expect(err(parseDeskTarget({ ...base, path: [] }))).toContain("path must hold 1 to 32");
    expect(err(parseDeskTarget({ ...base, path: Array(33).fill({ role: "x" }) }))).toContain(
      "path must hold",
    );
    expect(err(parseDeskTarget({ ...base, path: "x" }))).toContain("path must hold");
    expect(err(parseDeskTarget({ ...base, path: [1] }))).toContain("path[0] must be an object");
    expect(err(parseDeskTarget({ ...base, path: [{ name: "x" }] }))).toContain("path[0].role");
    expect(err(parseDeskTarget({ ...base, path: [{ role: "x".repeat(257) }] }))).toContain(
      "longer than 256",
    );
    expect(err(parseDeskTarget({ ...base, path: [{ role: "x", index: -1 }] }))).toContain("index");
    expect(err(parseDeskTarget({ ...base, path: [{ role: "x", css: "#a" }] }))).toContain(
      'css is only allowed when platform is "css"',
    );
    expect(err(parseDeskTarget({ ...base, window: "x" }))).toContain("window must be an object");
    expect(err(parseDeskTarget({ ...base, window: { titleMatch: "regex" } }))).toContain(
      "window.titleMatch",
    );
    expect(err(parseDeskTarget({ ...base, app: "" }))).toContain("app must be");
  });

  it("parses an image target and checks size and pixels", () => {
    expect(
      ok(
        parseDeskTarget({
          by: "image",
          pngBase64: PNG_1X1,
          threshold: 0.8,
          region: { x: 0, y: 0, w: 10, h: 10 },
          recordedScale: 1.5,
        }),
      ),
    ).toEqual({
      by: "image",
      pngBase64: PNG_1X1,
      threshold: 0.8,
      region: { x: 0, y: 0, w: 10, h: 10 },
      recordedScale: 1.5,
    });
    expect<unknown>(ok(parseDeskTarget({ by: "image", pngBase64: pngOf(256, 256) }))).toMatchObject(
      {
        by: "image",
      },
    );
    expect(err(parseDeskTarget({ by: "image", pngBase64: pngOf(257, 10) }))).toContain(
      "256 by 256",
    );
    expect(err(parseDeskTarget({ by: "image", pngBase64: pngOf(0, 10) }))).toContain("256 by 256");
    expect(
      err(parseDeskTarget({ by: "image", pngBase64: btoa("GIF89a-not-a-png-at-all-really") })),
    ).toContain("base64 PNG");
    expect(err(parseDeskTarget({ by: "image", pngBase64: "@@@@" }))).toContain("base64 PNG");
    expect(err(parseDeskTarget({ by: "image", pngBase64: "abc" }))).toContain("base64 PNG");
    expect(err(parseDeskTarget({ by: "image", pngBase64: "A".repeat(90_000) }))).toContain(
      "longer than",
    );
    // 87,384 base64 characters without padding decode to 65,538 bytes.
    const big = pngOf(10, 10) + "A".repeat(87_384 - pngOf(10, 10).length);
    expect(err(parseDeskTarget({ by: "image", pngBase64: big }))).toContain(
      "larger than 65536 bytes",
    );
    expect(err(parseDeskTarget({ by: "image", pngBase64: PNG_1X1, threshold: 0.4 }))).toContain(
      "threshold",
    );
    expect(err(parseDeskTarget({ by: "image", pngBase64: PNG_1X1, recordedScale: 0 }))).toContain(
      "recordedScale",
    );
    expect(err(parseDeskTarget({ by: "image", pngBase64: PNG_1X1, region: { x: 0 } }))).toContain(
      "region.",
    );
  });

  it("parses a text target", () => {
    expect(
      ok(
        parseDeskTarget({
          by: "text",
          text: "Save",
          match: "contains",
          occurrence: 1,
          source: "ocr",
          region: { x: 1, y: 2, w: 3, h: 4 },
        }),
      ),
    ).toEqual({
      by: "text",
      text: "Save",
      match: "contains",
      occurrence: 1,
      source: "ocr",
      region: { x: 1, y: 2, w: 3, h: 4 },
    });
    expect<unknown>(ok(parseDeskTarget({ by: "text", text: "Save" }))).toEqual({
      by: "text",
      text: "Save",
    });
    expect(err(parseDeskTarget({ by: "text", text: "x".repeat(257) }))).toContain(
      "longer than 256",
    );
    expect(err(parseDeskTarget({ by: "text", text: "a", match: "regex" }))).toContain("match");
    expect(err(parseDeskTarget({ by: "text", text: "a", source: "vision" }))).toContain("source");
  });

  it("parses bounds", () => {
    expect<unknown>(ok(parseDeskBounds({ x: -5, y: 0, w: 1, h: 1 }))).toEqual({
      x: -5,
      y: 0,
      w: 1,
      h: 1,
    });
    expect(err(parseDeskBounds(null))).toContain("bounds must be an object");
    expect(err(parseDeskBounds({ x: 0, y: 0, w: -1, h: 0 }))).toContain("bounds.w");
  });
});

describe("parseDeskAction: v3 actions", () => {
  const t = { by: "ref", ref: "e1" };
  const goldens: Array<[unknown, unknown]> = [
    [
      { type: "find", target: t },
      { type: "find", target: t },
    ],
    [
      { type: "find", target: t, max: 50 },
      { type: "find", target: t, max: 50 },
    ],
    [
      { type: "get", target: t, what: "attributes", attributes: ["Name"] },
      { type: "get", target: t, what: "attributes", attributes: ["Name"] },
    ],
    [
      { type: "get", target: t, what: "bounds" },
      { type: "get", target: t, what: "bounds" },
    ],
    [
      { type: "invoke", target: t, x: 1 },
      { type: "invoke", target: t },
    ],
    [
      { type: "set_value", target: t, value: "" },
      { type: "set_value", target: t, value: "" },
    ],
    [
      { type: "toggle", target: t },
      { type: "toggle", target: t },
    ],
    [
      { type: "toggle", target: t, state: "on" },
      { type: "toggle", target: t, state: "on" },
    ],
    [
      { type: "select", target: t, item: "UTF-8" },
      { type: "select", target: t, item: "UTF-8" },
    ],
    [
      { type: "select", target: t },
      { type: "select", target: t },
    ],
    [
      { type: "expand", target: t, state: "collapsed" },
      { type: "expand", target: t, state: "collapsed" },
    ],
    [{ type: "list_windows" }, { type: "list_windows" }],
    [
      { type: "list_windows", app: "a" },
      { type: "list_windows", app: "a" },
    ],
    [
      {
        type: "open_app",
        app: "com.apple.TextEdit",
        args: ["", "--new"],
        waitForTitle: "Untitled",
      },
      {
        type: "open_app",
        app: "com.apple.TextEdit",
        args: ["", "--new"],
        waitForTitle: "Untitled",
      },
    ],
    [
      { type: "close_app", app: "gedit", title: "x" },
      { type: "close_app", app: "gedit", title: "x" },
    ],
    [
      { type: "window_state", app: "notepad.exe", state: "minimized" },
      { type: "window_state", app: "notepad.exe", state: "minimized" },
    ],
    [
      { type: "highlight", target: t, durationMs: 3000 },
      { type: "highlight", target: t, durationMs: 3000 },
    ],
    [
      {
        type: "snapshot",
        scope: { app: "a", title: "b", z: 1 },
        depth: 64,
        attributes: ["Name"],
        maxNodes: 5000,
      },
      {
        type: "snapshot",
        scope: { app: "a", title: "b" },
        depth: 64,
        attributes: ["Name"],
        maxNodes: 5000,
      },
    ],
    [
      { type: "snapshot", scope: { target: t } },
      { type: "snapshot", scope: { target: t } },
    ],
    [
      { type: "click", target: { by: "text", text: "Save" } },
      { type: "click", target: { by: "text", text: "Save" } },
    ],
  ];
  for (const [input, output] of goldens) {
    it(`parses ${JSON.stringify(input).slice(0, 90)}`, () => {
      expect<unknown>(ok(parseDeskAction(input))).toEqual(output);
    });
  }

  const refusals: Array<[unknown, string]> = [
    [{ type: "find", target: t, max: 51 }, "max must be an integer from 1 to 50"],
    [{ type: "find" }, "target must be an object"],
    [{ type: "get", target: t, what: "html" }, "what must be one of"],
    [{ type: "get", target: t, what: "attributes", attributes: Array(33).fill("a") }, "attributes"],
    [{ type: "get", target: t, what: "attributes", attributes: [""] }, "attributes"],
    [{ type: "invoke" }, "target must be an object"],
    [{ type: "set_value", target: t, value: 1 }, "value must be a string"],
    [{ type: "set_value", target: t, value: "x".repeat(10_001) }, "value must be a string"],
    [{ type: "set_value", target: 1, value: "x" }, "target must be an object"],
    [{ type: "toggle", target: t, state: "maybe" }, "state must be one of"],
    [{ type: "select", target: t, item: "" }, "item must be"],
    [{ type: "expand", target: t, state: "open" }, "state must be one of"],
    [{ type: "list_windows", app: "" }, "app must be"],
    [{ type: "open_app", app: "C:\\Windows\\notepad.exe" }, "application name, not a path"],
    [{ type: "open_app", app: "/usr/bin/xterm" }, "application name, not a path"],
    [{ type: "open_app", app: "a..b" }, "application name, not a path"],
    [{ type: "open_app", app: "calc\nrm" }, "application name, not a path"],
    [{ type: "open_app", app: "x\u007f" }, "application name, not a path"],
    [{ type: "open_app", app: "x", args: Array(17).fill("a") }, "args must be at most 16"],
    [{ type: "open_app", app: "x", args: ["x".repeat(1025)] }, "args must be at most 16"],
    [{ type: "open_app", app: "x", waitForTitle: "" }, "waitForTitle"],
    [{ type: "close_app", app: "a/b" }, "application name"],
    [{ type: "close_app", app: "a", title: "" }, "title must be"],
    [{ type: "window_state", app: "a", state: "full" }, "state must be one of"],
    [{ type: "window_state", app: "a/b", state: "normal" }, "application name"],
    [{ type: "highlight", target: t, durationMs: 3001 }, "durationMs"],
    [{ type: "highlight", target: 3 }, "target must be an object"],
    [{ type: "toggle", target: 3 }, "target must be an object"],
    [{ type: "expand", target: 3 }, "target must be an object"],
    [{ type: "select", target: 3 }, "target must be an object"],
    [{ type: "snapshot", scope: 1 }, "scope must be an object"],
    [{ type: "snapshot", scope: { target: { by: "x" } } }, "scope.target.by"],
    [{ type: "snapshot", scope: { app: "" } }, "scope.app"],
    [{ type: "snapshot", depth: 65 }, "depth"],
    [{ type: "snapshot", maxNodes: 0 }, "maxNodes"],
  ];
  for (const [input, message] of refusals) {
    it(`refuses ${JSON.stringify(input).slice(0, 90)}`, () => {
      expect(err(parseDeskAction(input))).toContain(message);
    });
  }
});

describe("parseDeskActRequest", () => {
  const base = {
    deskId: "d1",
    fencingToken: "12",
    idempotencyKey: "k",
    timeoutMs: 1000,
    action: { type: "screenshot" },
  };
  it("parses the envelope with and without the version", () => {
    expect<unknown>(ok(parseDeskActRequest(base))).toEqual(base);
    expect<unknown>(ok(parseDeskActRequest({ ...base, deskContractVersion: 3 }))).toEqual({
      ...base,
      deskContractVersion: 3,
    });
  });
  it("refuses bad envelopes", () => {
    expect(err(parseDeskActRequest(null))).toContain("request must be an object");
    expect(err(parseDeskActRequest({ ...base, deskContractVersion: 4 }))).toContain(
      "deskContractVersion",
    );
    expect(err(parseDeskActRequest({ ...base, fencingToken: 12 }))).toContain("decimal string");
    expect(err(parseDeskActRequest({ ...base, fencingToken: "-1" }))).toContain("decimal string");
    expect(err(parseDeskActRequest({ ...base, action: { type: "x" } }))).toContain(
      "unknown action",
    );
  });
});

const subject = {
  subjectKind: "workflow",
  subjectRef: "wf-key",
  subjectVersion: "3",
  displayName: "Invoice bot",
  grantId: "g1",
  grantVersion: "1",
  apps: ["notepad.exe"],
};

describe("parseDeskSubject", () => {
  it("parses and refuses", () => {
    expect<unknown>(ok(parseDeskSubject({ ...subject, extra: 1 }))).toEqual(subject);
    expect(
      ok(parseDeskSubject({ subjectKind: "steward", subjectRef: "s", displayName: "S", apps: [] })),
    ).toEqual({ subjectKind: "steward", subjectRef: "s", displayName: "S", apps: [] });
    expect(err(parseDeskSubject("x"))).toContain("subject must be an object");
    expect(err(parseDeskSubject({ ...subject, subjectKind: "person" }))).toContain(
      "subject.subjectKind",
    );
    expect(err(parseDeskSubject({ ...subject, apps: Array(65).fill("a") }))).toContain(
      "subject.apps",
    );
  });
});

describe("parseDeskRunRequest", () => {
  const run = {
    deskContractVersion: 3,
    jobId: "job-1",
    deskId: "default",
    fencingToken: "7",
    idempotencyKey: "idem-1",
    subject,
    script: { version: 1, steps: [] },
    schemaHash: "sha256:abc",
    allowShell: false,
    timeoutMs: 60_000,
  };
  it("parses a minimal request and defaults screenshots to failure", () => {
    expect<unknown>(ok(parseDeskRunRequest(run))).toEqual({ ...run, screenshots: "failure" });
  });
  it("parses every optional field", () => {
    const full = {
      ...run,
      provider: "desk-windows",
      inputs: { a: 1 },
      secretRefs: [{ stepId: "s1", ref: "r1" }],
      screenshots: "every_step",
      stepTimeoutMs: 5000,
      startAtStep: 2,
      checkpoint: { stepIndex: 1, vars: { x: 1 } },
    };
    expect<unknown>(ok(parseDeskRunRequest(full))).toEqual(full);
  });
  it("refuses bad requests", () => {
    expect(err(parseDeskRunRequest(1))).toContain("request must be an object");
    expect(err(parseDeskRunRequest({ ...run, deskContractVersion: 2 }))).toContain(
      "deskContractVersion must be 3",
    );
    expect(err(parseDeskRunRequest({ ...run, script: "{}" }))).toContain(
      "script must be an object",
    );
    expect(err(parseDeskRunRequest({ ...run, script: [] }))).toContain("script must be an object");
    expect(
      err(
        parseDeskRunRequest({
          ...run,
          script: { blob: "x".repeat(DESK_V3_LIMITS.runScriptBytes) },
        }),
      ),
    ).toContain("script is larger than");
    expect(err(parseDeskRunRequest({ ...run, timeoutMs: 999 }))).toContain("timeoutMs");
    expect(err(parseDeskRunRequest({ ...run, timeoutMs: 14_400_001 }))).toContain("timeoutMs");
    expect(err(parseDeskRunRequest({ ...run, stepTimeoutMs: 60_001 }))).toContain(
      "stepTimeoutMs must not exceed timeoutMs",
    );
    expect(err(parseDeskRunRequest({ ...run, allowShell: "yes" }))).toContain(
      "allowShell must be a boolean",
    );
    expect(err(parseDeskRunRequest({ ...run, screenshots: "always" }))).toContain("screenshots");
    expect(err(parseDeskRunRequest({ ...run, secretRefs: {} }))).toContain("secretRefs must be");
    expect(err(parseDeskRunRequest({ ...run, secretRefs: [1] }))).toContain(
      "secretRefs[0] must be an object",
    );
    expect(err(parseDeskRunRequest({ ...run, secretRefs: [{ stepId: "s" }] }))).toContain(
      "secretRefs[0].ref",
    );
    expect(err(parseDeskRunRequest({ ...run, checkpoint: 1 }))).toContain(
      "checkpoint must be an object",
    );
    expect(
      err(parseDeskRunRequest({ ...run, checkpoint: { stepIndex: 500, vars: {} } })),
    ).toContain("checkpoint.stepIndex");
    expect(err(parseDeskRunRequest({ ...run, subject: { ...subject, apps: "x" } }))).toContain(
      "subject.apps",
    );
    expect(err(parseDeskRunRequest({ ...run, inputs: [] }))).toContain("inputs must be an object");
  });

  it("parses cancel and resume", () => {
    expect<unknown>(ok(parseDeskCancelRequest({ jobId: "j" }))).toEqual({ jobId: "j" });
    expect<unknown>(ok(parseDeskCancelRequest({ jobId: "j", reason: "user" }))).toEqual({
      jobId: "j",
      reason: "user",
    });
    expect(err(parseDeskCancelRequest(null))).toContain("request must be");
    expect(err(parseDeskCancelRequest({}))).toContain("jobId");
    expect(err(parseDeskCancelRequest({ jobId: "j", reason: "" }))).toContain("reason");
    expect<unknown>(ok(parseDeskResumeRequest({ jobId: "j", fencingToken: "9" }))).toEqual({
      jobId: "j",
      fencingToken: "9",
    });
    expect(err(parseDeskResumeRequest(null))).toContain("request must be");
    expect(err(parseDeskResumeRequest({ jobId: "j", fencingToken: "x" }))).toContain(
      "decimal string",
    );
    // After a takeover during a secret fill: one fresh reference for the interrupted step.
    expect<unknown>(
      ok(
        parseDeskResumeRequest({
          jobId: "j",
          fencingToken: "9",
          secretRefs: [{ stepId: "pw", ref: "r2" }],
        }),
      ),
    ).toEqual({ jobId: "j", fencingToken: "9", secretRefs: [{ stepId: "pw", ref: "r2" }] });
    expect(
      err(
        parseDeskResumeRequest({
          jobId: "j",
          fencingToken: "9",
          secretRefs: [
            { stepId: "a", ref: "r1" },
            { stepId: "b", ref: "r2" },
          ],
        }),
      ),
    ).toContain("at most 1 entries");
    expect(
      err(parseDeskResumeRequest({ jobId: "j", fencingToken: "9", secretRefs: [{ stepId: "a" }] })),
    ).toContain("secretRefs[0].ref");
    expect(
      err(parseDeskResumeRequest({ jobId: "j", fencingToken: "9", secretRefs: "r" })),
    ).toContain("secretRefs must be");
  });
});

describe("parseDeskJobEventEnvelope", () => {
  const at = "2026-12-03T10:00:00.000Z";
  const events: unknown[] = [
    { kind: "started", at, sessionKey: "default", provider: "desk-windows", stepCount: 3 },
    { kind: "step_started", stepId: "s1", stepPath: "0", action: "click", at },
    { kind: "step_succeeded", stepId: "s1", stepPath: "0", durationMs: 10 },
    { kind: "step_succeeded", stepId: "s1", stepPath: "0", durationMs: 10, resolvedBy: "uia" },
    {
      kind: "step_failed",
      stepId: "s1",
      stepPath: "0",
      durationMs: 10,
      error: { code: "ELEMENT_NOT_FOUND", message: "no", detail: { matches: 0 } },
    },
    { kind: "step_warning", stepId: "s1", code: "METHOD_DRIFT", message: "m" },
    { kind: "log", level: "info", message: "hi" },
    { kind: "log", level: "warn", message: "hi", stepId: "s1" },
    { kind: "checkpoint", stepIndex: 1, vars: { a: 1 } },
    { kind: "screenshot", stepId: "s1", reason: "failure", mime: "image/png", dataBase64: PNG_1X1 },
    { kind: "paused", reason: "takeover", stepId: "s2", at },
    { kind: "resumed", at },
    { kind: "finished", status: "succeeded", stepCount: 3, durationMs: 100 },
    {
      kind: "finished",
      status: "failed",
      outputs: { a: 1 },
      error: { code: "DESK_UNAVAILABLE", message: "lost", detail: { reason: "bridge_lost" } },
      failedStep: "s2",
      stepCount: 2,
      durationMs: 100,
    },
  ];
  for (const event of events) {
    it(`parses ${JSON.stringify(event).slice(0, 70)}`, () => {
      expect<unknown>(ok(parseDeskJobEventEnvelope({ jobId: "j", seq: 1, event }))).toEqual({
        jobId: "j",
        seq: 1,
        event,
      });
    });
  }

  it("refuses bad events", () => {
    const env = (event: unknown) => ({ jobId: "j", seq: 1, event });
    expect(err(parseDeskJobEventEnvelope(null))).toContain("event must be an object");
    expect(err(parseDeskJobEventEnvelope({ jobId: "j", seq: 0, event: {} }))).toContain("seq");
    expect(err(parseDeskJobEventEnvelope({ jobId: "j", seq: 1, event: 1 }))).toContain(
      "event.event",
    );
    expect(err(parseDeskJobEventEnvelope(env({ kind: "boom" })))).toContain("unknown event kind");
    expect(err(parseDeskJobEventEnvelope(env({ kind: "resumed", at: "yesterday" })))).toContain(
      "ISO timestamp",
    );
    expect(err(parseDeskJobEventEnvelope(env({ kind: "resumed" })))).toContain("at must be");
    expect(
      err(
        parseDeskJobEventEnvelope(env({ kind: "log", level: "info", message: "x".repeat(4001) })),
      ),
    ).toContain("message");
    expect(
      err(
        parseDeskJobEventEnvelope(
          env({
            kind: "step_failed",
            stepId: "s",
            stepPath: "0",
            durationMs: 1,
            error: { code: "bad", message: "m" },
          }),
        ),
      ),
    ).toContain("upper-case error code");
    expect(
      err(
        parseDeskJobEventEnvelope(
          env({ kind: "step_failed", stepId: "s", stepPath: "0", durationMs: 1, error: "x" }),
        ),
      ),
    ).toContain("error must be an object");
    expect(
      err(
        parseDeskJobEventEnvelope(
          env({
            kind: "step_failed",
            stepId: "s",
            stepPath: "0",
            durationMs: 1,
            error: { code: "A" },
          }),
        ),
      ),
    ).toContain("error.message");
    expect(
      err(
        parseDeskJobEventEnvelope(
          env({
            kind: "screenshot",
            stepId: "s",
            reason: "failure",
            mime: "image/png",
            dataBase64: "@@",
          }),
        ),
      ),
    ).toContain("dataBase64 must be base64");
    expect(
      err(
        parseDeskJobEventEnvelope(
          env({
            kind: "screenshot",
            stepId: "s",
            reason: "failure",
            mime: "image/png",
            dataBase64: "A".repeat(DESK_V3_LIMITS.screenshotBase64Bytes + 4),
          }),
        ),
      ),
    ).toContain("longer than");
    expect(
      err(
        parseDeskJobEventEnvelope(
          env({ kind: "log", level: "info", message: "x", pad: "y".repeat(700_000) }),
        ),
      ),
    ).toContain("larger than");
    for (const bad of [
      { kind: "started", at: "2026-12-03T10:00:00Z", sessionKey: "", provider: "p", stepCount: 1 },
      { kind: "step_started", stepId: "s", stepPath: "0", action: "", at: "2026-12-03T10:00:00Z" },
      { kind: "step_succeeded", stepId: "s", stepPath: "0", durationMs: -1 },
      { kind: "step_warning", stepId: "s", code: "", message: "m" },
      { kind: "log", level: "trace", message: "m" },
      { kind: "checkpoint", stepIndex: 1, vars: [] },
      { kind: "paused", reason: "nap", stepId: "s", at: "2026-12-03T10:00:00Z" },
      { kind: "finished", status: "done", stepCount: 1, durationMs: 1 },
      {
        kind: "finished",
        status: "failed",
        stepCount: 1,
        durationMs: 1,
        error: { code: "X", message: "" },
      },
    ]) {
      expect(parseDeskJobEventEnvelope(env(bad)).ok).toBe(false);
    }
  });

  it("measures JSON in UTF-8 bytes", () => {
    expect(deskJsonBytes({ a: "é" })).toBe(10);
    expect(deskJsonBytes(undefined)).toBe(0);
  });
});

describe("capabilities and sessions", () => {
  it("drops unknown values and reads missing booleans as false", () => {
    expect(
      ok(
        parseDeskCapabilities({
          deskContractVersion: 3,
          actions: ["click", "find", "teleport", "click"],
          targetKinds: ["ref", "selector", "laser"],
          selectorPlatforms: ["uia", "jab"],
          scriptVersions: [1, 1, 0, "2", 2.5],
          scriptSchemaHashes: ["h1", "", 5, "h1"],
          allowShell: true,
          recorder: "yes",
        }),
      ),
    ).toEqual({
      deskContractVersion: 3,
      actions: ["click", "find"],
      targetKinds: ["ref", "selector"],
      selectorPlatforms: ["uia"],
      scriptVersions: [1],
      scriptSchemaHashes: ["h1"],
      recorder: false,
      stream: false,
      allowShell: true,
      sessions: false,
    });
    expect<unknown>(ok(parseDeskCapabilities({ deskContractVersion: 3 }))).toMatchObject({
      actions: [],
      scriptVersions: [],
      scriptSchemaHashes: [],
    });
    expect(err(parseDeskCapabilities({ deskContractVersion: 2 }))).toContain(
      "deskContractVersion must be 3",
    );
    expect(err(parseDeskCapabilities([]))).toContain("capabilities must be an object");
    expect<unknown>(ok(parseDeskProviderCapabilities({ actions: "x" }))).toEqual({
      actions: [],
      targetKinds: [],
      selectorPlatforms: [],
    });
    expect(err(parseDeskProviderCapabilities(null))).toContain("capabilities must be an object");
  });

  const session = {
    sessionKey: "default",
    kind: "console",
    interactive: true,
    locked: false,
    width: 1920,
    height: 1080,
    scale: 1.25,
    busy: null,
    missingPermissions: [],
  };
  it("parses sessions", () => {
    expect<unknown>(ok(parseDeskSession(session))).toEqual(session);
    expect<unknown>(
      ok(
        parseDeskSession({
          ...session,
          user: "rpatest",
          display: ":0",
          busy: { jobId: "j", holderKind: "workflow" },
        }),
      ),
    ).toEqual({
      ...session,
      user: "rpatest",
      display: ":0",
      busy: { jobId: "j", holderKind: "workflow" },
    });
    expect<unknown>(ok(parseDeskSession({ ...session, busy: undefined }))).toEqual(session);
    expect(err(parseDeskSession(null))).toContain("session must be an object");
    expect(err(parseDeskSession({ ...session, kind: "vnc" }))).toContain("kind");
    expect(err(parseDeskSession({ ...session, busy: 1 }))).toContain(
      "busy must be an object or null",
    );
    expect(err(parseDeskSession({ ...session, busy: { holderKind: "robot" } }))).toContain(
      "busy.holderKind",
    );
  });
});

describe("stream and input", () => {
  it("parses stream start and stop", () => {
    const start = {
      streamId: "s",
      sessionKey: "default",
      viewer: { holderKind: "person", holderRef: "u1" },
      maxFps: 5,
      maxWidth: 1280,
      quality: 60,
    };
    expect<unknown>(ok(parseDeskStreamStart(start))).toEqual(start);
    expect(err(parseDeskStreamStart({ ...start, maxFps: 6 }))).toContain("maxFps");
    expect(err(parseDeskStreamStart({ ...start, quality: 61 }))).toContain("quality");
    expect(err(parseDeskStreamStart({ ...start, viewer: 1 }))).toContain(
      "viewer must be an object",
    );
    expect(
      err(parseDeskStreamStart({ ...start, viewer: { holderKind: "x", holderRef: "u" } })),
    ).toContain("viewer.holderKind");
    expect(err(parseDeskStreamStart(null))).toContain("request must be");
    expect(err(parseDeskStreamStart({ ...start, streamId: "" }))).toContain("streamId");
    expect<unknown>(ok(parseDeskStreamStop({ streamId: "s" }))).toEqual({ streamId: "s" });
    expect(err(parseDeskStreamStop({}))).toContain("streamId");
    expect(err(parseDeskStreamStop(null))).toContain("request must be");
  });

  it("parses every input event kind", () => {
    const good: unknown[] = [
      { kind: "pointer_move", x: 1, y: 2 },
      { kind: "pointer_down", x: 1, y: 2, button: "middle" },
      { kind: "pointer_up", x: 1, y: 2, button: "left" },
      { kind: "wheel", x: 1, y: 2, dx: -3, dy: 4 },
      { kind: "key_down", key: "Enter" },
      { kind: "key_up", key: "Shift" },
      { kind: "text", text: "hello" },
    ];
    for (const e of good) expect<unknown>(ok(parseDeskInputEvent(e))).toEqual(e);
    expect(err(parseDeskInputEvent(null))).toContain("input event must be an object");
    expect(err(parseDeskInputEvent({ kind: "teleport" }))).toContain("unknown input kind");
    expect(err(parseDeskInputEvent({ kind: "pointer_move", x: -1, y: 0 }))).toContain("x must be");
    expect(err(parseDeskInputEvent({ kind: "pointer_down", x: 1, y: 1, button: "x" }))).toContain(
      "button",
    );
    expect(err(parseDeskInputEvent({ kind: "wheel", x: 1, y: 1, dx: 1e6, dy: 0 }))).toContain("dx");
    expect(err(parseDeskInputEvent({ kind: "key_down", key: "" }))).toContain("key");
    expect(err(parseDeskInputEvent({ kind: "text", text: "x".repeat(1001) }))).toContain("text");
  });

  it("parses input commands", () => {
    const cmd = {
      streamId: "s",
      sessionKey: "default",
      fencingToken: "4",
      events: [{ kind: "text", text: "a" }],
    };
    expect<unknown>(ok(parseDeskInputCommand(cmd))).toEqual(cmd);
    expect(err(parseDeskInputCommand({ ...cmd, events: [] }))).toContain(
      "events must hold 1 to 100",
    );
    expect(
      err(parseDeskInputCommand({ ...cmd, events: Array(101).fill({ kind: "text", text: "a" }) })),
    ).toContain("events must hold");
    expect(err(parseDeskInputCommand({ ...cmd, events: [{ kind: "x" }] }))).toContain("events[0]");
    expect(err(parseDeskInputCommand({ ...cmd, fencingToken: "a" }))).toContain("decimal string");
    expect(err(parseDeskInputCommand(null))).toContain("request must be");
  });
});

describe("BOFF-19528 native recording input, click picker, indicators, and window bindings", () => {
  it("resolves DeskFieldSecret fail-closed", () => {
    expect(DESK_FIELD_SECRET_VALUES).toEqual(["secret", "plain", "unknown"]);
    expect(DESK_INDICATOR_MODES).toEqual(["control", "viewing", "recording"]);
    expect(resolveDeskFieldSecret({ fieldSecret: "secret" })).toBe("secret");
    expect(resolveDeskFieldSecret({ fieldSecret: "plain" })).toBe("plain");
    expect(resolveDeskFieldSecret({ fieldSecret: "unknown" })).toBe("unknown");
    expect(resolveDeskFieldSecret({ secret: true })).toBe("secret");
    expect(resolveDeskFieldSecret({ secret: false })).toBe("plain");
    expect(resolveDeskFieldSecret({})).toBe("unknown");
    // Conflicting values fail closed to "secret".
    expect(resolveDeskFieldSecret({ fieldSecret: "plain", secret: true })).toBe("secret");
    expect(resolveDeskFieldSecret({ fieldSecret: "secret", secret: false })).toBe("secret");
    // Inherited prototype properties and getters are ignored (fail closed to "unknown").
    const inheritedPlain = Object.create({ fieldSecret: "plain", secret: false }) as {
      fieldSecret?: "plain";
      secret?: boolean;
    };
    expect(resolveDeskFieldSecret(inheritedPlain)).toBe("unknown");
    let getterCalled = false;
    const accessorPlain = Object.defineProperty({}, "fieldSecret", {
      enumerable: true,
      get() {
        getterCalled = true;
        return "plain";
      },
    }) as { fieldSecret?: "plain" };
    expect(resolveDeskFieldSecret(accessorPlain)).toBe("unknown");
    expect(getterCalled).toBe(false);
    // Present-but-invalid, undefined, or accessor modern fieldSecret must NOT fall back to legacy secret: false.
    expect(
      resolveDeskFieldSecret({ fieldSecret: "invalid" as unknown as "plain", secret: false }),
    ).toBe("unknown");
    expect(resolveDeskFieldSecret({ fieldSecret: undefined, secret: false })).toBe("unknown");
    const accessorWithLegacy = Object.defineProperty({ secret: false }, "fieldSecret", {
      enumerable: true,
      get: () => "plain",
    }) as { fieldSecret?: "plain"; secret?: boolean };
    expect(resolveDeskFieldSecret(accessorWithLegacy)).toBe("unknown");
  });

  it("parses every DeskProviderRecordInput variant and drops unknown keys", () => {
    const at = "2026-12-09T12:00:00.000Z";
    const good: Array<[unknown, unknown]> = [
      [
        { kind: "pointer", x: 10, y: 20, button: "left", extra: true },
        { kind: "pointer", x: 10, y: 20, button: "left" },
      ],
      [
        { kind: "pointer", x: -1920, y: -1080, button: "left" },
        { kind: "pointer", x: -1920, y: -1080, button: "left" },
      ],
      [
        { kind: "pointer", x: 0, y: 32767, button: "right", count: 2, at },
        { kind: "pointer", x: 0, y: 32767, button: "right", count: 2, at },
      ],
      [
        { kind: "pointer", x: 5, y: 5, button: "middle", count: 1 },
        { kind: "pointer", x: 5, y: 5, button: "middle", count: 1 },
      ],
      [
        { kind: "key", keys: ["ctrl", "shift", "s"], at, junk: 1 },
        { kind: "key", keys: ["ctrl", "shift", "s"], at },
      ],
      [
        { kind: "text", text: "hello\nworld", fieldSecret: "plain", at },
        { kind: "text", text: "hello\nworld", fieldSecret: "plain", at },
      ],
      [
        { kind: "text", text: "pw", fieldSecret: "secret", secret: true },
        { kind: "text", text: "pw", fieldSecret: "secret", secret: true },
      ],
      [
        { kind: "text", text: "legacy", secret: false },
        { kind: "text", text: "legacy", secret: false },
      ],
      [
        { kind: "text", text: "unknown", fieldSecret: "unknown" },
        { kind: "text", text: "unknown", fieldSecret: "unknown" },
      ],
      [
        { kind: "window", app: "notepad.exe", extra: 1 },
        { kind: "window", app: "notepad.exe" },
      ],
      [
        {
          kind: "window",
          app: "com.apple.TextEdit",
          title: "Doc.txt",
          processName: "TextEdit",
          at,
        },
        {
          kind: "window",
          app: "com.apple.TextEdit",
          title: "Doc.txt",
          processName: "TextEdit",
          at,
        },
      ],
    ];
    for (const [input, expected] of good) {
      expect<unknown>(ok(parseDeskProviderRecordInput(input))).toEqual(expected);
    }
    // Inherited prototype properties must never be copied into parsed output.
    const inheritedText = Object.assign(
      Object.create({ fieldSecret: "plain", secret: false }) as Record<string, unknown>,
      { kind: "text", text: "abc" },
    );
    expect<unknown>(ok(parseDeskProviderRecordInput(inheritedText))).toEqual({
      kind: "text",
      text: "abc",
    });
    // Early ISO-8601 years (0000-0099) remain valid calendar dates.
    expect<unknown>(
      ok(
        parseDeskProviderRecordInput({ kind: "key", keys: ["Enter"], at: "0050-01-01T00:00:00Z" }),
      ),
    ).toEqual({ kind: "key", keys: ["Enter"], at: "0050-01-01T00:00:00Z" });
    // Own getters on fieldSecret/secret and fieldSecret: undefined + secret: false are rejected.
    const getterFieldSecret: Record<string, unknown> = { kind: "text", text: "abc", secret: false };
    Object.defineProperty(getterFieldSecret, "fieldSecret", {
      enumerable: true,
      get: () => "plain",
    });
    expect(err(parseDeskProviderRecordInput(getterFieldSecret))).toContain("data property");
    const getterSecret: Record<string, unknown> = { kind: "text", text: "abc" };
    Object.defineProperty(getterSecret, "secret", {
      enumerable: true,
      get: () => false,
    });
    expect(err(parseDeskProviderRecordInput(getterSecret))).toContain("data property");
    expect(
      err(
        parseDeskProviderRecordInput({
          kind: "text",
          text: "abc",
          fieldSecret: undefined,
          secret: false,
        }),
      ),
    ).toContain("conflict");
  });

  it("refuses malformed DeskProviderRecordInput events", () => {
    const sparseKeys = new Array<string>(2);
    sparseKeys[0] = "Enter";
    const refusals: Array<[unknown, string]> = [
      [null, "record input must be an object"],
      [{ kind: "scroll" }, "unknown record input kind"],
      [{ kind: "pointer", x: 1, y: 1, button: "left", at: "nope" }, "ISO-8601 timestamp"],
      [{ kind: "pointer", x: 1, y: 1, button: "left", at: "Dec 9, 2026" }, "ISO-8601 timestamp"],
      [
        { kind: "pointer", x: 1, y: 1, button: "left", at: "2026-02-30T00:00:00Z" },
        "ISO-8601 timestamp",
      ],
      [{ kind: "pointer", x: -32768, y: 0, button: "left" }, "x must be an integer"],
      [{ kind: "pointer", x: 32768, y: 0, button: "left" }, "x must be an integer"],
      [{ kind: "pointer", x: 0, y: 1.5, button: "left" }, "y must be an integer"],
      [{ kind: "pointer", x: 0, y: 0, button: "back" }, "button must be one of"],
      [{ kind: "pointer", x: 0, y: 0, button: "left", count: 3 }, "count must be 1 or 2"],
      [{ kind: "key", keys: [] }, "keys must be 1 to 8"],
      [{ kind: "key", keys: sparseKeys }, "keys must be 1 to 8"],
      [{ kind: "key", keys: Array(9).fill("a") }, "keys must be 1 to 8"],
      [{ kind: "key", keys: ["x".repeat(33)] }, "keys must be 1 to 8"],
      [{ kind: "key", keys: ["ctrl\n"] }, "keys must be 1 to 8"],
      [{ kind: "text", text: "" }, "text must be a non-empty string"],
      [{ kind: "text", text: "x".repeat(1001) }, "longer than 1000"],
      [{ kind: "text", text: "a", fieldSecret: "sensitive" }, "fieldSecret must be one of"],
      [{ kind: "text", text: "a", secret: "yes" }, "secret must be a boolean"],
      [{ kind: "text", text: "a", fieldSecret: "secret", secret: false }, "conflict"],
      [{ kind: "text", text: "a", fieldSecret: "plain", secret: true }, "conflict"],
      [{ kind: "window", app: "" }, "app must be a non-empty string"],
      [{ kind: "window", app: "bad\x00app" }, "control or bidi"],
      [{ kind: "window", app: "ok", processName: "bad\nname" }, "control or bidi"],
      [{ kind: "window", app: "ok", title: "bad\u202etitle" }, "control or bidi"],
      [{ kind: "window", app: "ok", title: "bad\u0085title" }, "control or bidi"],
      [{ kind: "window", app: "ok", title: "" }, "title must be a non-empty string"],
    ];
    for (const [input, message] of refusals) {
      expect(err(parseDeskProviderRecordInput(input))).toContain(message);
    }
  });

  it("parses and refuses DeskPickPointResult", () => {
    expect<unknown>(ok(parseDeskPickPointResult({ x: 100, y: 200, extra: 1 }))).toEqual({
      x: 100,
      y: 200,
    });
    expect<unknown>(ok(parseDeskPickPointResult({ x: -1920, y: -120, button: "left" }))).toEqual({
      x: -1920,
      y: -120,
      button: "left",
    });
    expect<unknown>(ok(parseDeskPickPointResult({ x: 0, y: 32767, button: "right" }))).toEqual({
      x: 0,
      y: 32767,
      button: "right",
    });
    expect(err(parseDeskPickPointResult(null))).toContain("pick result must be an object");
    expect(err(parseDeskPickPointResult({ x: -32768, y: 0 }))).toContain("x must be an integer");
    expect(err(parseDeskPickPointResult({ x: 32768, y: 0 }))).toContain("x must be an integer");
    expect(err(parseDeskPickPointResult({ x: 1, y: 2, button: "other" }))).toContain(
      "button must be one of",
    );
  });

  it("parses and refuses DeskRecordingState and DeskIndicatorState", () => {
    const since = "2026-12-09T12:00:00.000Z";
    expect<unknown>(
      ok(
        parseDeskRecordingState({
          recordingId: "rec-1",
          label: "FluidGrids recording — Stop",
          since,
          holderKind: "workflow",
          extra: true,
        }),
      ),
    ).toEqual({
      recordingId: "rec-1",
      label: "FluidGrids recording — Stop",
      since,
      holderKind: "workflow",
    });
    expect(err(parseDeskRecordingState(null))).toContain("recording state must be an object");
    expect(
      err(
        parseDeskRecordingState({ recordingId: "r\n1", label: "x", since, holderKind: "steward" }),
      ),
    ).toContain("control or bidi");
    expect(
      err(
        parseDeskRecordingState({
          recordingId: "r1",
          label: "spoof\u202elabel",
          since,
          holderKind: "workflow",
        }),
      ),
    ).toContain("control or bidi");
    expect(
      err(
        parseDeskRecordingState({
          recordingId: "r1",
          label: "x",
          since: "2026-12-09",
          holderKind: "workflow",
        }),
      ),
    ).toContain("ISO-8601");
    expect(
      err(parseDeskRecordingState({ recordingId: "r1", label: "x", since, holderKind: "person" })),
    ).toContain("holderKind");

    expect<unknown>(
      ok(
        parseDeskIndicatorState({
          stewardId: "wf:1",
          stewardName: "FluidGrids recording — Stop",
          since,
          holderKind: "workflow",
          mode: "recording",
          extra: 1,
        }),
      ),
    ).toEqual({
      stewardId: "wf:1",
      stewardName: "FluidGrids recording — Stop",
      since,
      holderKind: "workflow",
      mode: "recording",
    });
    expect<unknown>(
      ok(parseDeskIndicatorState({ stewardId: "s1", stewardName: "Alice", since })),
    ).toEqual({ stewardId: "s1", stewardName: "Alice", since });
    expect(err(parseDeskIndicatorState(null))).toContain("indicator state must be an object");
    expect(
      err(parseDeskIndicatorState({ stewardId: "s1", stewardName: "Alice", since, mode: "other" })),
    ).toContain("mode must be one of");
  });

  it("parses additive capability flags only when booleans", () => {
    expect<unknown>(
      ok(
        parseDeskProviderCapabilities({
          actions: ["find"],
          targetKinds: ["point"],
          selectorPlatforms: ["uia"],
          nativeRecordInput: true,
          nativePickPoint: true,
          recordingIndicator: false,
          enforcesExpectedWindow: true,
        }),
      ),
    ).toEqual({
      actions: ["find"],
      targetKinds: ["point"],
      selectorPlatforms: ["uia"],
      nativeRecordInput: true,
      nativePickPoint: true,
      recordingIndicator: false,
      enforcesExpectedWindow: true,
    });
    expect<unknown>(
      ok(
        parseDeskCapabilities({
          deskContractVersion: 3,
          actions: ["find"],
          targetKinds: ["point"],
          selectorPlatforms: ["ax"],
          recorder: true,
          nativeRecordInput: true,
          nativePickPoint: "yes",
          recordingIndicator: true,
        }),
      ),
    ).toEqual({
      deskContractVersion: 3,
      actions: ["find"],
      targetKinds: ["point"],
      selectorPlatforms: ["ax"],
      scriptVersions: [],
      scriptSchemaHashes: [],
      recorder: true,
      stream: false,
      allowShell: false,
      sessions: false,
      nativeRecordInput: true,
      recordingIndicator: true,
    });
  });

  it("parses DeskWindowBinding, DeskMatchWindow, and optional expectedWindow on type", () => {
    expect<unknown>(
      ok(
        parseDeskWindowBinding({
          app: "notepad.exe",
          processName: "notepad",
          windowTitle: "Untitled - Notepad",
          extra: 1,
        }),
      ),
    ).toEqual({
      app: "notepad.exe",
      processName: "notepad",
      windowTitle: "Untitled - Notepad",
    });
    expect(err(parseDeskWindowBinding(null))).toContain("expectedWindow must be an object");
    expect(
      err(parseDeskWindowBinding({ app: "C:\\notepad.exe", processName: "notepad" })),
    ).toContain("application name");
    expect(
      err(
        parseDeskWindowBinding({
          app: "notepad.exe",
          processName: "notepad",
          windowTitle: "bad\x00title",
        }),
      ),
    ).toContain("control or bidi");
    expect(
      err(
        parseDeskWindowBinding({
          app: "bad\u202eapp",
          processName: "notepad",
        }),
      ),
    ).toContain("control or bidi");

    expect<unknown>(
      ok(
        parseDeskAction({
          type: "type",
          target: { by: "ref", ref: "e1" },
          text: "hello",
          expectedWindow: { app: "notepad.exe", processName: "notepad" },
        }),
      ),
    ).toEqual({
      type: "type",
      target: { by: "ref", ref: "e1" },
      text: "hello",
      expectedWindow: { app: "notepad.exe", processName: "notepad" },
    });
    expect(
      err(
        parseDeskAction({
          type: "type",
          text: "hello",
          expectedWindow: { app: "notepad.exe" },
        }),
      ),
    ).toContain("expectedWindow.processName");

    // v2 / unversioned parseDeskActRequest preserves extra-key stripping for expectedWindow,
    // while deskContractVersion: 3 validates expectedWindow strictly.
    const actEnvBase = {
      deskId: "d1",
      fencingToken: "1",
      idempotencyKey: "k1",
      timeoutMs: 1000,
      action: { type: "type", text: "hi", expectedWindow: "legacy-extra" },
    };
    expect<unknown>(ok(parseDeskActRequest(actEnvBase)).action).toEqual({
      type: "type",
      text: "hi",
    });
    expect<unknown>(
      ok(parseDeskActRequest({ ...actEnvBase, deskContractVersion: 2 })).action,
    ).toEqual({
      type: "type",
      text: "hi",
    });
    expect(err(parseDeskActRequest({ ...actEnvBase, deskContractVersion: 3 }))).toContain(
      "expectedWindow must be an object",
    );

    expect<unknown>(
      ok(
        parseDeskMatchWindow({
          app: "notepad.exe",
          title: "Untitled - Notepad",
          processName: "notepad",
          className: "Notepad",
          extra: 1,
        }),
      ),
    ).toEqual({
      app: "notepad.exe",
      title: "Untitled - Notepad",
      processName: "notepad",
      className: "Notepad",
    });
    expect<unknown>(ok(parseDeskMatchWindow({}))).toEqual({});
    expect(err(parseDeskMatchWindow(null))).toContain("window must be an object");
    expect(err(parseDeskMatchWindow({ className: "bad\nclass" }))).toContain("control or bidi");
    expect(err(parseDeskMatchWindow({ title: "bad\x07title" }))).toContain("control or bidi");
  });
});
