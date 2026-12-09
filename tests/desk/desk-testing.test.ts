import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  DESK_ACTION_TYPES,
  DESK_ERROR_CODES,
  DESK_V2_ACTION_TYPES,
  type DeskAction,
  type DeskBackend,
  type DeskSelectorTarget,
  createDeskGuard,
} from "../../src/desk/index.js";
import {
  type DeskContractSubject,
  type DeskRecordContractSubject,
  createMemoryDeskBackend,
  defaultMemoryDeskFixtures,
  deskContractCases,
  deskRecordContractCases,
  deskVocabularyDifferences,
  guardContractSubject,
  isDeskTreeSnapshot,
  memoryRecordContractSubject,
  runDeskContractSuite,
  runDeskRecordContractSuite,
} from "../../src/desk/testing.js";

let folder: string;
beforeAll(() => {
  folder = realpathSync.native(mkdtempSync(join(tmpdir(), "vc-desk-testing-")));
});
afterAll(() => rmSync(folder, { recursive: true, force: true }));

describe("shared contract suite: SDK guard over the in-memory backend", () => {
  runDeskContractSuite(
    () => guardContractSubject(createMemoryDeskBackend(), { workspaceFolder: folder }),
    (name, fn) => it(name, fn),
  );
});

describe("shared contract suite: a version 2 backend", () => {
  runDeskContractSuite(
    () => {
      const memory = createMemoryDeskBackend({ actions: DESK_V2_ACTION_TYPES });
      // A version 2 provider: no capabilities(), the 12 original actions.
      const v2: DeskBackend = { kind: "v2", actions: memory.actions, act: memory.act.bind(memory) };
      return guardContractSubject(v2, { workspaceFolder: folder });
    },
    (name, fn) => it(name, fn),
  );
});

describe("the suite catches a broken desk", () => {
  const broken = (over: Partial<DeskContractSubject>): DeskContractSubject => ({
    ...guardContractSubject(createMemoryDeskBackend(), { workspaceFolder: folder }),
    ...over,
  });
  const byName = (name: string) => {
    const found = deskContractCases.find((c) => c.name.startsWith(name));
    if (!found) throw new Error(`no case ${name}`);
    return found;
  };

  // The casts below are justified: these desks deliberately return values the
  // types forbid (a TRUSTED provenance, an unknown code) to prove the suite
  // rejects them.
  it("fails a desk that drops provenance or answers unknown codes", async () => {
    const s = broken({ act: async () => ({ ok: true, provenance: "TRUSTED" }) as never });
    await expect(byName("labels every result").run(s)).rejects.toThrow("provenance");
    const odd = broken({
      act: async () =>
        ({ ok: false, provenance: "UNTRUSTED", error: { code: "BOOM", message: "x" } }) as never,
    });
    await expect(byName("answers only with contract error codes").run(odd)).rejects.toThrow("BOOM");
  });

  it("fails a desk that acts again on a replay or ignores a takeover", async () => {
    let count = 0;
    const replays = broken({
      act: async () => {
        count += 1;
        return { ok: true, provenance: "UNTRUSTED" };
      },
      actionCount: () => count,
    });
    await expect(byName("replays a repeated idempotency key").run(replays)).rejects.toThrow(
      "replay",
    );
    const ignores = broken({ takeOver: async () => {} });
    await expect(byName("refuses the old token").run(ignores)).rejects.toThrow(
      "STALE_FENCING_TOKEN",
    );
  });

  it("fails a desk whose plain snapshot changed format or whose find is wrong", async () => {
    const tree = broken({
      act: async () => ({
        ok: true,
        provenance: "UNTRUSTED",
        snapshot: { format: "desk-tree-v1", nodes: [], truncated: false },
      }),
    });
    await expect(byName("keeps the version 2 snapshot shape").run(tree)).rejects.toThrow("format");
    const find = broken({ act: async () => ({ ok: true, provenance: "UNTRUSTED", matches: [] }) });
    await expect(byName("find returns one match").run(find)).rejects.toThrow("expected 1 match");
    const notFound = broken({ act: async () => ({ ok: true, provenance: "UNTRUSTED" }) });
    await expect(byName("refuses a target that matches nothing").run(notFound)).rejects.toThrow(
      "must fail",
    );
    const unsupported = broken({
      supports: (type) => type !== "highlight",
      act: async () => ({
        ok: false,
        provenance: "UNTRUSTED",
        error: { code: "DESK_OFFLINE", message: "x" },
      }),
    });
    await expect(byName("refuses an action it does not support").run(unsupported)).rejects.toThrow(
      "UNSUPPORTED_ON_DESK",
    );
  });
});

describe("deskVocabularyDifferences", () => {
  it("accepts a server copy in lockstep, with server-only codes", () => {
    expect(
      deskVocabularyDifferences({
        actionTypes: DESK_ACTION_TYPES,
        errorCodes: [
          ...DESK_ERROR_CODES.slice(0, 10),
          "DESK_EXPIRED",
          ...DESK_ERROR_CODES.slice(10),
        ],
        serverOnlyErrorCodes: ["DESK_EXPIRED"],
      }),
    ).toEqual([]);
  });

  it("reports reordered, missing or extra entries", () => {
    const problems = deskVocabularyDifferences({
      actionTypes: [...DESK_ACTION_TYPES].reverse(),
      errorCodes: DESK_ERROR_CODES.slice(0, 10),
    });
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain("action types differ");
    expect(problems[1]).toContain("error codes differ");
  });
});

describe("in-memory backend", () => {
  const backend = () => createMemoryDeskBackend();
  const guard = (b = backend()) => ({ b, g: createDeskGuard(b, { workspaceFolder: folder }) });
  let n = 0;
  const act = (g: ReturnType<typeof createDeskGuard>, action: DeskAction) =>
    g.act({
      deskId: "m",
      fencingToken: "1",
      idempotencyKey: `m${++n}`,
      timeoutMs: 1000,
      action,
      deskContractVersion: 3,
    });

  it("resolves selectors along the path, scoped to the window", async () => {
    const { g } = guard();
    const save: DeskSelectorTarget = {
      by: "selector",
      app: "notepad.exe",
      window: { title: "Untitled*", titleMatch: "wildcard", processName: "notepad" },
      path: [{ role: "Window" }, { role: "Button", name: "Save", automationId: "save" }],
      platform: "uia",
    };
    expect((await act(g, { type: "find", target: save })).matches?.map((m) => m.ref)).toEqual([
      "n3",
    ]);
    const exactTitle: DeskSelectorTarget = { ...save, window: { title: "Untitled - Notepad" } };
    expect((await act(g, { type: "find", target: exactTitle })).matches).toHaveLength(1);
    const edits: DeskSelectorTarget = {
      by: "selector",
      path: [{ role: "Window" }, { role: "Edit", index: 1 }],
      platform: "uia",
    };
    expect((await act(g, { type: "find", target: edits })).matches?.map((m) => m.ref)).toEqual([
      "n7",
    ]);
    const wrongWindow: DeskSelectorTarget = { ...save, window: { title: "Other" } };
    expect((await act(g, { type: "find", target: wrongWindow })).matches).toEqual([]);
    const classMiss: DeskSelectorTarget = {
      by: "selector",
      path: [{ role: "Window", className: "X" }],
      platform: "uia",
    };
    expect((await act(g, { type: "find", target: classMiss })).matches).toEqual([]);
  });

  it("resolves point, window and text targets; never image targets", async () => {
    const { g } = guard();
    expect(
      (await act(g, { type: "find", target: { by: "point", x: 710, y: 575 } })).matches?.[0]?.ref,
    ).toBe("n3");
    expect(
      (await act(g, { type: "find", target: { by: "window", app: "notepad.exe" } })).matches?.[0]
        ?.ref,
    ).toBe("n1");
    expect(
      (await act(g, { type: "find", target: { by: "text", text: "Fold", match: "contains" } }))
        .matches?.[0]?.ref,
    ).toBe("n6");
    expect(
      (await act(g, { type: "find", target: { by: "text", text: "Save", occurrence: 1 } })).matches,
    ).toEqual([]);
    const ambiguous = await act(g, {
      type: "click",
      target: { by: "text", text: "e", match: "contains" },
    });
    expect(ambiguous.error?.code).toBe("TARGET_NOT_FOUND");
    expect(ambiguous.error?.detail?.["matches"]).toBeGreaterThan(1);
    const max = await act(g, {
      type: "find",
      target: { by: "text", text: "e", match: "contains" },
      max: 1,
    });
    expect(max).toMatchObject({ truncated: true });
    expect(max.matches).toHaveLength(1);
    const img = await act(g, { type: "find", target: { by: "image", pngBase64: "x" } });
    expect(img.error?.code).toBe("UNSUPPORTED_ON_DESK");
    const memory = createMemoryDeskBackend({ capabilities: { targetKinds: ["image"] } });
    const imgDirect = await memory.act(
      { type: "find", target: { by: "image", pngBase64: "x" } },
      { deskId: "m", signal: new AbortController().signal, paths: {} },
    );
    expect(imgDirect.matches).toEqual([]);
  });

  it("reads and changes values, never returning a password field's value", async () => {
    const { b, g } = guard();
    const edit = { by: "ref", ref: "n2" } as const;
    expect((await act(g, { type: "set_value", target: edit, value: "abc" })).ok).toBe(true);
    expect((await act(g, { type: "type", target: edit, text: "d" })).ok).toBe(true);
    expect((await act(g, { type: "get", target: edit, what: "value" })).value).toBe("abcd");
    expect((await act(g, { type: "get", target: edit, what: "name" })).value).toBe("Text editor");
    expect((await act(g, { type: "get", target: edit, what: "state" })).value).toBe(true);
    expect((await act(g, { type: "get", target: edit, what: "bounds" })).value).toEqual({
      x: 0,
      y: 40,
      w: 800,
      h: 520,
    });
    expect((await act(g, { type: "get", target: edit, what: "attributes" })).value).toEqual({
      role: "Edit",
      automationId: "15",
    });
    expect(
      (await act(g, { type: "get", target: edit, what: "attributes", attributes: ["role"] })).value,
    ).toEqual({ role: "Edit" });
    const pw = { by: "ref", ref: "n7" } as const;
    expect((await act(g, { type: "get", target: pw, what: "text" })).value).toBeNull();
    expect((await act(g, { type: "find", target: pw })).matches?.[0]?.value).toBeUndefined();
    expect(
      (await act(g, { type: "get", target: { by: "ref", ref: "n6" }, what: "value" })).value,
    ).toBeNull();
    expect(
      (await act(g, { type: "get", target: { by: "point", x: 5000, y: 5000 }, what: "name" })).ok,
    ).toBe(true);
    expect((await act(g, { type: "type", text: "loose" })).ok).toBe(true);
    // History redacts typed text and set values.
    expect(b.calls.find((c) => c.type === "set_value")).toMatchObject({ value: "[redacted]" });
    expect(b.calls.find((c) => c.type === "type")).toMatchObject({ text: "[redacted]" });
  });

  it("toggles, selects, expands and invokes", async () => {
    const { g } = guard();
    const box = { by: "ref", ref: "n4" } as const;
    expect((await act(g, { type: "toggle", target: box })).value).toBe("on");
    expect((await act(g, { type: "toggle", target: box, state: "on" })).value).toBe("on");
    expect((await act(g, { type: "toggle", target: box })).value).toBe("off");
    expect((await act(g, { type: "toggle", target: { by: "point", x: 9999, y: 9999 } })).ok).toBe(
      true,
    );
    const combo = { by: "ref", ref: "n5" } as const;
    expect((await act(g, { type: "select", target: combo, item: "ANSI" })).ok).toBe(true);
    expect((await act(g, { type: "get", target: combo, what: "value" })).value).toBe("ANSI");
    expect((await act(g, { type: "select", target: combo, item: "EBCDIC" })).error?.code).toBe(
      "TARGET_NOT_FOUND",
    );
    expect((await act(g, { type: "select", target: combo })).ok).toBe(true);
    expect((await act(g, { type: "expand", target: { by: "ref", ref: "n6" } })).ok).toBe(true);
    expect(
      (await act(g, { type: "expand", target: { by: "ref", ref: "n6" }, state: "collapsed" })).ok,
    ).toBe(true);
    expect((await act(g, { type: "invoke", target: { by: "ref", ref: "n3" } })).ok).toBe(true);
    expect(
      (await act(g, { type: "highlight", target: { by: "ref", ref: "missing" } })).error?.code,
    ).toBe("TARGET_NOT_FOUND");
  });

  it("lists, opens, arranges and closes windows of registered applications only", async () => {
    const { g } = guard();
    expect((await act(g, { type: "list_windows" })).windows).toHaveLength(1);
    expect((await act(g, { type: "list_windows", app: "calc.exe" })).windows).toEqual([]);
    const opened = await act(g, { type: "open_app", app: "calc.exe", waitForTitle: "Calculator" });
    expect(opened.windows?.[0]).toMatchObject({ app: "calc.exe", title: "Calculator" });
    expect((await act(g, { type: "open_app", app: "calc.exe" })).windows).toHaveLength(1);
    expect((await act(g, { type: "open_app", app: "evil.exe" })).error?.code).toBe(
      "TARGET_NOT_FOUND",
    );
    expect(
      (await act(g, { type: "window_state", app: "calc.exe", state: "maximized" })).windows?.[0]
        ?.state,
    ).toBe("maximized");
    expect((await act(g, { type: "window_state", app: "none", state: "normal" })).error?.code).toBe(
      "TARGET_NOT_FOUND",
    );
    expect((await act(g, { type: "focus_window", app: "calc.exe" })).ok).toBe(true);
    expect((await act(g, { type: "focus_window", app: "none" })).error?.code).toBe(
      "TARGET_NOT_FOUND",
    );
    expect((await act(g, { type: "close_app", app: "calc.exe" })).ok).toBe(true);
    expect((await act(g, { type: "close_app", app: "calc.exe" })).error?.code).toBe(
      "TARGET_NOT_FOUND",
    );
  });

  it("answers snapshots in both formats", async () => {
    const { g } = guard();
    const plain = await act(g, { type: "snapshot" });
    expect(Array.isArray(plain.snapshot)).toBe(true);
    const tree = await act(g, { type: "snapshot", scope: { app: "notepad.exe" }, depth: 1 });
    expect(isDeskTreeSnapshot(tree.snapshot) && tree.snapshot.nodes.map((x) => x.ref)).toEqual([
      "n1",
    ]);
    expect(isDeskTreeSnapshot(tree.snapshot) && tree.snapshot.window?.app).toBe("notepad.exe");
    const sub = await act(g, {
      type: "snapshot",
      scope: { target: { by: "ref", ref: "n1" } },
      maxNodes: 3,
    });
    expect(isDeskTreeSnapshot(sub.snapshot) && sub.snapshot.truncated).toBe(true);
    expect(isDeskTreeSnapshot(sub.snapshot) && sub.snapshot.nodes[1]?.parentRef).toBe("n1");
    expect((await act(g, { type: "snapshot", scope: { title: "Nope" } })).error?.code).toBe(
      "TARGET_NOT_FOUND",
    );
    expect(
      (await act(g, { type: "snapshot", scope: { target: { by: "ref", ref: "x" } } })).error?.code,
    ).toBe("TARGET_NOT_FOUND");
    expect(isDeskTreeSnapshot(null)).toBe(false);
  });

  it("handles the version 2 actions", async () => {
    const { g, b } = guard(
      createMemoryDeskBackend({ fixtures: { shellOutput: { "echo hi": "hi\n" } } }),
    );
    const target = { by: "ref", ref: "n2" } as const;
    expect(
      (
        await act(g, {
          type: "secret_fill",
          target,
          secretRef: "r",
          expectedOrigin: "https://example.test",
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await act(g, {
          type: "secret_fill",
          target,
          secretRef: "r",
          expectedOrigin: "https://evil.test",
        })
      ).error?.code,
    ).toBe("ORIGIN_MISMATCH");
    expect((await act(g, { type: "key", keys: ["Enter"] })).ok).toBe(true);
    expect((await act(g, { type: "scroll", dx: 0, dy: 1 })).ok).toBe(true);
    expect((await act(g, { type: "navigate", url: "https://example.test/x" })).ok).toBe(true);
    expect((await act(g, { type: "navigate", url: "ftp://example.test" })).error?.code).toBe(
      "URL_BLOCKED",
    );
    expect((await act(g, { type: "shell", command: "echo hi", timeoutMs: 100 })).text).toBe("hi\n");
    expect((await act(g, { type: "shell", command: "other", timeoutMs: 100 })).text).toBe("");
    expect((await act(g, { type: "read_file", path: "f.txt", maxBytes: 2 })).error?.code).toBe(
      "TARGET_NOT_FOUND",
    );
    expect((await act(g, { type: "write_file", path: "f.txt", content: "hello" })).ok).toBe(true);
    expect((await act(g, { type: "read_file", path: "f.txt", maxBytes: 2 })).text).toBe("he");
    expect([...b.files.keys()]).toEqual([join(folder, "f.txt")]);
    expect((await act(g, { type: "screenshot" })).screenshotPng).toBeInstanceOf(Uint8Array);
    expect(b.kind).toBe("memory");
    expect(b.fixtures.registeredApps).toContain("notepad.exe");
  });

  it("collects a scoped subtree whatever order the fixture lists it in", async () => {
    const fixtures = defaultMemoryDeskFixtures();
    const root = fixtures.nodes[0];
    if (!root) throw new Error("fixture has no root");
    const grandchild = { ...root, ref: "n9", role: "Text", depth: 2, parentRef: "n8" };
    const child = { ...root, ref: "n8", role: "Pane", depth: 1, parentRef: "n1" };
    const { g } = guard(
      createMemoryDeskBackend({ fixtures: { nodes: [grandchild, root, child] } }),
    );
    const r = await act(g, { type: "snapshot", scope: { target: { by: "ref", ref: "n1" } } });
    expect(isDeskTreeSnapshot(r.snapshot) && r.snapshot.nodes.map((x) => x.ref).sort()).toEqual([
      "n1",
      "n8",
      "n9",
    ]);
  });

  it("does not change the fixture objects a test passes in", async () => {
    const fixtures = defaultMemoryDeskFixtures();
    const { g } = guard(createMemoryDeskBackend({ fixtures, kind: "own" }));
    await act(g, { type: "set_value", target: { by: "ref", ref: "n2" }, value: "changed" });
    expect(fixtures.nodes[1]?.value).toBe("");
  });

  it("ignores file paths the guard did not confine", async () => {
    const memory = createMemoryDeskBackend();
    const ctx = { deskId: "m", signal: new AbortController().signal, paths: {} };
    expect((await memory.act({ type: "write_file", path: "x", content: "y" }, ctx)).ok).toBe(true);
    expect(memory.files.size).toBe(0);
    expect((await memory.act({ type: "read_file", path: "x", maxBytes: 1 }, ctx)).ok).toBe(false);
  });

  it("propagates DeskMatch.window and enforces optional type expectedWindow", async () => {
    const fixtures = defaultMemoryDeskFixtures();
    fixtures.nodes[1] = {
      ...fixtures.nodes[1]!,
      window: {
        app: "notepad.exe",
        title: "Untitled - Notepad",
        processName: "notepad",
        className: "Notepad",
      },
    };
    fixtures.nodes.push({
      ref: "n_other",
      role: "Edit",
      name: "Other app input",
      app: "calc.exe",
      enabled: true,
      visible: true,
      depth: 1,
      bounds: { x: 0, y: 0, w: 50, h: 20 },
    });
    const { g } = guard(createMemoryDeskBackend({ fixtures }));
    const found = await act(g, { type: "find", target: { by: "ref", ref: "n2" } });
    expect(found.matches?.[0]?.window).toEqual({
      app: "notepad.exe",
      title: "Untitled - Notepad",
      processName: "notepad",
      className: "Notepad",
    });

    const okType = await act(g, {
      type: "type",
      target: { by: "ref", ref: "n2" },
      text: "ok",
      expectedWindow: {
        app: "notepad.exe",
        processName: "notepad",
        windowTitle: "Untitled - Notepad",
      },
    });
    expect(okType.ok).toBe(true);

    // Target residing in a different app window must be rejected even when notepad.exe is focused.
    const crossWindowTarget = await act(g, {
      type: "type",
      target: { by: "ref", ref: "n_other" },
      text: "secret",
      expectedWindow: {
        app: "notepad.exe",
        processName: "notepad",
        windowTitle: "Untitled - Notepad",
      },
    });
    expect(crossWindowTarget.error?.code).toBe("ORIGIN_MISMATCH");

    const wrongApp = await act(g, {
      type: "type",
      target: { by: "ref", ref: "n2" },
      text: "no",
      expectedWindow: { app: "calc.exe", processName: "calc" },
    });
    expect(wrongApp.error?.code).toBe("ORIGIN_MISMATCH");

    const wrongTitle = await act(g, {
      type: "type",
      target: { by: "ref", ref: "n2" },
      text: "no",
      expectedWindow: {
        app: "notepad.exe",
        processName: "notepad",
        windowTitle: "Other Window",
      },
    });
    expect(wrongTitle.error?.code).toBe("ORIGIN_MISMATCH");

    // Minimized / unfocused window fails closed too.
    await act(g, { type: "window_state", app: "notepad.exe", state: "minimized" });
    const minimized = await act(g, {
      type: "type",
      target: { by: "ref", ref: "n2" },
      text: "no",
      expectedWindow: { app: "notepad.exe", processName: "notepad" },
    });
    expect(minimized.error?.code).toBe("ORIGIN_MISMATCH");
  });

  it("supports native pickPoint abort, invalid timeout, and superseding picks", async () => {
    const memory = createMemoryDeskBackend();
    expect(await memory.pickPoint!({ timeoutMs: 0 })).toBeNull();
    expect(await memory.pickPoint!({ timeoutMs: Number.NaN })).toBeNull();
    expect(await memory.pickPoint!({ timeoutMs: 120_000 })).toBeNull();

    const ac = new AbortController();
    const abortedMidFlight = memory.pickPoint!({ timeoutMs: 5_000, signal: ac.signal });
    ac.abort();
    expect(await abortedMidFlight).toBeNull();

    const first = memory.pickPoint!({ timeoutMs: 5_000 });
    const second = memory.pickPoint!({ timeoutMs: 5_000 });
    expect(await first).toBeNull();
    memory.resolvePick({ x: 42, y: 84, button: "left" });
    expect(await second).toEqual({ x: 42, y: 84, button: "left" });

    const unsub = memory.onRecordInput!(() => {});
    expect(memory.recordListenerCount).toBe(1);
    unsub();
    expect(memory.recordListenerCount).toBe(0);
  });
});

describe("shared record/pick/indicator contract suite: memory backend", () => {
  runDeskRecordContractSuite(
    () => memoryRecordContractSubject(),
    (name, fn) => it(name, fn),
  );
});

describe("shared record/pick/indicator contract suite: provider omitting optional hooks", () => {
  runDeskRecordContractSuite(
    () => {
      const memory = createMemoryDeskBackend({ actions: DESK_V2_ACTION_TYPES });
      const minimal: DeskBackend = {
        kind: "minimal",
        actions: memory.actions,
        act: memory.act.bind(memory),
      };
      return { backend: minimal };
    },
    (name, fn) => it(name, fn),
  );
});

describe("the record/pick/indicator suite catches broken providers", () => {
  const byName = (prefix: string) => {
    const found = deskRecordContractCases.find((c) => c.name.startsWith(prefix));
    if (!found) throw new Error(`no case ${prefix}`);
    return found;
  };

  it("catches unsubscribed leak and invalid record input", async () => {
    const listeners: Array<
      (
        e: Parameters<NonNullable<DeskBackend["onRecordInput"]>>[0] extends (e: infer E) => void
          ? E
          : never,
      ) => void
    > = [];
    const leaky: DeskRecordContractSubject = {
      backend: {
        kind: "leaky",
        actions: DESK_V2_ACTION_TYPES,
        act: async () => ({ ok: true }),
        onRecordInput: (cb) => {
          listeners.push(cb);
          return () => {};
        },
      },
      emitLocalInput: (ev) => {
        for (const l of listeners) l(ev);
      },
    };
    await expect(byName("onRecordInput").run(leaky)).rejects.toThrow("after unsubscribe");

    const missingEmitter: DeskRecordContractSubject = {
      backend: {
        kind: "no-emitter",
        actions: DESK_V2_ACTION_TYPES,
        act: async () => ({ ok: true }),
        onRecordInput: () => () => {},
      },
    };
    await expect(byName("onRecordInput").run(missingEmitter)).rejects.toThrow("emitLocalInput");
  });

  it("catches invalid pickPoint and inconsistent capability flags", async () => {
    const badPick: DeskRecordContractSubject = {
      backend: {
        kind: "bad-pick",
        actions: DESK_V2_ACTION_TYPES,
        act: async () => ({ ok: true }),
        pickPoint: async () => ({ x: 1, y: 1 }),
      },
    };
    await expect(byName("pickPoint").run(badPick)).rejects.toThrow("aborted");

    const badCaps: DeskRecordContractSubject = {
      backend: {
        kind: "bad-caps",
        actions: DESK_V2_ACTION_TYPES,
        act: async () => ({ ok: true }),
        capabilities: () => ({
          actions: [...DESK_V2_ACTION_TYPES],
          targetKinds: ["point"],
          selectorPlatforms: [],
          nativeRecordInput: true,
        }),
      },
    };
    await expect(byName("capabilities flags").run(badCaps)).rejects.toThrow("onRecordInput");

    const badPickCap: DeskRecordContractSubject = {
      backend: {
        kind: "bad-pick-cap",
        actions: DESK_V2_ACTION_TYPES,
        act: async () => ({ ok: true }),
        capabilities: () => ({
          actions: [...DESK_V2_ACTION_TYPES],
          targetKinds: ["point"],
          selectorPlatforms: [],
          nativePickPoint: true,
        }),
      },
    };
    await expect(byName("capabilities flags").run(badPickCap)).rejects.toThrow("pickPoint");

    const badIndCap: DeskRecordContractSubject = {
      backend: {
        kind: "bad-ind-cap",
        actions: DESK_V2_ACTION_TYPES,
        act: async () => ({ ok: true }),
        // Control-only showIndicator does not satisfy recordingIndicator: true.
        showIndicator: () => {},
        capabilities: () => ({
          actions: [...DESK_V2_ACTION_TYPES],
          targetKinds: ["point"],
          selectorPlatforms: [],
          recordingIndicator: true,
        }),
      },
    };
    await expect(byName("capabilities flags").run(badIndCap)).rejects.toThrow("showRecording");

    const recordWithoutIndicator: DeskRecordContractSubject = {
      backend: {
        kind: "rec-no-ind",
        actions: DESK_V2_ACTION_TYPES,
        act: async () => ({ ok: true }),
        onRecordInput: () => () => {},
        capabilities: () => ({
          actions: [...DESK_V2_ACTION_TYPES],
          targetKinds: ["point"],
          selectorPlatforms: [],
          nativeRecordInput: true,
        }),
      },
    };
    await expect(byName("capabilities flags").run(recordWithoutIndicator)).rejects.toThrow(
      "recordingIndicator: true and showRecording()",
    );
  });

  it("catches broken showRecording and showIndicator implementations", async () => {
    const unobservableRecording: DeskRecordContractSubject = {
      backend: {
        kind: "unobservable-rec",
        actions: DESK_V2_ACTION_TYPES,
        act: async () => ({ ok: true }),
        showRecording: () => {},
      },
    };
    await expect(byName("showRecording").run(unobservableRecording)).rejects.toThrow(
      "currentRecordingIndicator",
    );

    const brokenRecording: DeskRecordContractSubject = {
      backend: {
        kind: "broken-rec",
        actions: DESK_V2_ACTION_TYPES,
        act: async () => ({ ok: true }),
        showRecording: () => {},
      },
      currentRecordingIndicator: () => null,
    };
    await expect(byName("showRecording").run(brokenRecording)).rejects.toThrow("remain active");

    let activeRec: import("../../src/desk/index.js").DeskRecordingState | null = null;
    const clobberingRecording: DeskRecordContractSubject = {
      backend: {
        kind: "clobber-rec",
        actions: DESK_V2_ACTION_TYPES,
        act: async () => ({ ok: true }),
        showRecording: (state) => {
          activeRec = state;
        },
        showViewing: () => {
          activeRec = null;
        },
      },
      currentRecordingIndicator: () => activeRec,
    };
    await expect(byName("showRecording").run(clobberingRecording)).rejects.toThrow(
      "showViewing update",
    );

    const controlOnlyIndicator: DeskRecordContractSubject = {
      backend: {
        kind: "control-only-ind",
        actions: DESK_V2_ACTION_TYPES,
        act: async () => ({ ok: true }),
        showIndicator: () => {},
      },
      currentIndicator: () => ({
        stewardId: "workflow:invoices",
        stewardName: "FluidGrids recording — Stop",
        since: "2026-12-09T00:00:00.000Z",
        holderKind: "workflow",
      }),
    };
    await expect(byName("showIndicator").run(controlOnlyIndicator)).rejects.toThrow(
      "recording mode",
    );
  });
});
