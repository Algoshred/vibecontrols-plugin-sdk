import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  type DeskAction,
  type DeskActRequest,
  type DeskBackend,
  type DeskCapabilities,
  type DeskGuardOptions,
  type DeskRunContext,
  type DeskRunOutcome,
  type DeskRunRequest,
  DESK_V2_ACTION_TYPES,
  createDeskGuard,
} from "../../src/desk/index.js";
import { createMemoryDeskBackend } from "../../src/desk/testing.js";

let folder: string;
beforeAll(() => {
  folder = realpathSync.native(mkdtempSync(join(tmpdir(), "vc-desk-run-")));
});
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let n = 0;
const req = (action: DeskAction, over: Partial<DeskActRequest> = {}): DeskActRequest => ({
  deskId: "d1",
  fencingToken: "1",
  idempotencyKey: `k${++n}`,
  timeoutMs: 1000,
  action,
  ...over,
});

const caps = (over: Partial<DeskCapabilities> = {}): DeskCapabilities => ({
  deskContractVersion: 3,
  actions: ["click", "find", "shell", "write_file", "read_file", "screenshot"],
  targetKinds: ["ref", "selector"],
  selectorPlatforms: ["uia"],
  scriptVersions: [1],
  scriptSchemaHashes: ["desk-1"],
  recorder: false,
  stream: false,
  allowShell: false,
  sessions: true,
  ...over,
});

const runReq = (over: Partial<DeskRunRequest> = {}): DeskRunRequest => ({
  deskContractVersion: 3,
  jobId: `job-${++n}`,
  deskId: "default",
  fencingToken: "5",
  idempotencyKey: `run-${n}`,
  subject: { subjectKind: "workflow", subjectRef: "wf", displayName: "WF", apps: [] },
  script: { steps: [] },
  schemaHash: "desk-1",
  allowShell: false,
  screenshots: "failure",
  timeoutMs: 5000,
  ...over,
});

function guardWith(
  options: Partial<DeskGuardOptions> = {},
  backend: DeskBackend = createMemoryDeskBackend(),
) {
  return createDeskGuard(backend, {
    workspaceFolder: folder,
    subjectApproved: () => true,
    capabilities: () => caps(),
    ...options,
  });
}

const done = (stepCount = 0): DeskRunOutcome => ({ status: "succeeded", stepCount });

describe("guard routing (v3)", () => {
  it("refuses an action the backend lacks: UNSUPPORTED_ON_DESK for v3, today's DESK_OFFLINE for v2", async () => {
    const backend = createMemoryDeskBackend({ actions: DESK_V2_ACTION_TYPES });
    const guard = createDeskGuard(backend, { workspaceFolder: folder });
    const target = { by: "ref", ref: "n3" } as const;
    const v3 = await guard.act(req({ type: "find", target }, { deskContractVersion: 3 }));
    expect(v3.error).toEqual({
      code: "UNSUPPORTED_ON_DESK",
      message: "this memory desk cannot find",
    });
    const v2 = await guard.act(req({ type: "find", target }));
    expect(v2.error).toEqual({ code: "DESK_OFFLINE", message: "this memory desk cannot find" });
    expect(backend.calls).toHaveLength(0);
  });

  it("refuses target kinds and selector platforms the backend does not resolve", async () => {
    const backend = createMemoryDeskBackend({
      capabilities: { targetKinds: ["ref", "selector"], selectorPlatforms: ["css"] },
    });
    const guard = createDeskGuard(backend, { workspaceFolder: folder });
    const text = await guard.act(
      req({ type: "click", target: { by: "text", text: "Save" } }, { deskContractVersion: 3 }),
    );
    expect(text.error?.code).toBe("UNSUPPORTED_ON_DESK");
    expect(text.error?.message).toContain("text target");
    const uia = await guard.act(
      req(
        { type: "click", target: { by: "selector", path: [{ role: "Button" }], platform: "uia" } },
        { deskContractVersion: 3 },
      ),
    );
    expect(uia.error?.message).toContain("uia selector");
    const scoped = await guard.act(
      req(
        { type: "snapshot", scope: { target: { by: "image", pngBase64: "x" } } },
        { deskContractVersion: 3 },
      ),
    );
    expect(scoped.error?.message).toContain("image target");
    expect(backend.calls).toHaveLength(0);
  });

  it("lets a version 2 backend take only version 2 targets and no snapshot options", async () => {
    const calls: DeskAction[] = [];
    const v2: DeskBackend = {
      kind: "old",
      actions: DESK_V2_ACTION_TYPES,
      async act(action) {
        calls.push(action);
        return { ok: true };
      },
    };
    const guard = createDeskGuard(v2, { workspaceFolder: folder });
    expect((await guard.act(req({ type: "click", target: { by: "ref", ref: "e1" } }))).ok).toBe(
      true,
    );
    expect((await guard.act(req({ type: "snapshot" }))).ok).toBe(true);
    const sel = await guard.act(
      req(
        { type: "click", target: { by: "selector", path: [{ role: "B" }], platform: "uia" } },
        { deskContractVersion: 3 },
      ),
    );
    expect(sel.error?.code).toBe("UNSUPPORTED_ON_DESK");
    const opts = await guard.act(req({ type: "snapshot", depth: 2 }, { deskContractVersion: 3 }));
    expect(opts.error).toEqual({
      code: "UNSUPPORTED_ON_DESK",
      message: "this old desk has no snapshot options",
    });
    expect(calls).toHaveLength(2);
  });

  it("turns a capabilities() failure into DESK_OFFLINE", async () => {
    const backend = createMemoryDeskBackend();
    const broken: DeskBackend = {
      ...backend,
      capabilities: () => {
        throw new Error("helper gone");
      },
    };
    const guard = createDeskGuard(broken, { workspaceFolder: folder });
    const r = await guard.act(req({ type: "click", target: { by: "ref", ref: "n3" } }));
    expect(r.error?.code).toBe("DESK_OFFLINE");
  });

  it("gives v3 callers error.detail and v2 callers the version 2 shape", async () => {
    const guard = createDeskGuard(createMemoryDeskBackend(), { workspaceFolder: folder });
    const target = { by: "ref", ref: "missing" } as const;
    const v3 = await guard.act(req({ type: "click", target }, { deskContractVersion: 3 }));
    expect(v3.error?.detail).toEqual({ matches: 0, candidates: [] });
    const v2 = await guard.act(req({ type: "click", target }));
    expect(v2.error).toEqual({
      code: "TARGET_NOT_FOUND",
      message: "no element matches the target",
    });
  });
});

describe("DeskGuard.run", () => {
  it("accepts a run, passes every action through the guard and finishes", async () => {
    const backend = createMemoryDeskBackend();
    const guard = guardWith({}, backend);
    let seen: DeskRunContext | undefined;
    const handle = await guard.run(runReq(), async (ctx) => {
      seen = ctx;
      expect(guard.runningJob("default")).toBe(ctx.request.jobId);
      const r = await ctx.act(
        { type: "click", target: { by: "ref", ref: "n3" } },
        { stepId: "s1" },
      );
      expect(r).toMatchObject({ ok: true, provenance: "UNTRUSTED" });
      const missing = await ctx.act(
        { type: "invoke", target: { by: "ref", ref: "nope" } },
        { stepId: "s2", timeoutMs: 500 },
      );
      expect(missing.error?.detail?.["matches"]).toBe(0);
      return { status: "succeeded", outputs: { total: 3 }, stepCount: 2 };
    });
    expect(handle.ack).toEqual({ jobId: handle.ack.jobId, accepted: true });
    const result = await handle.finished;
    expect(result).toMatchObject({ status: "succeeded", outputs: { total: 3 }, stepCount: 2 });
    expect(result?.durationMs).toBeGreaterThanOrEqual(0);
    expect(backend.calls.map((c) => c.type)).toEqual(["click", "invoke"]);
    expect(seen?.fencingToken()).toBe(5n);
    expect(seen?.fenced()).toBe(false);
    expect(guard.runningJob("default")).toBeNull();
    // Acting after the job finished is refused.
    expect((await seen?.act({ type: "screenshot" }, { stepId: "late" }))?.ok).toBe(false);
  });

  it("refuses a stale fencing token on run (P2-02 test: stale fence)", async () => {
    const guard = guardWith();
    guard.raiseFence("default", "9");
    const handle = await guard.run(runReq({ fencingToken: "5" }), async () => done());
    expect(handle.ack.accepted).toBe(false);
    expect(handle.ack.error?.code).toBe("STALE_FENCING_TOKEN");
    expect(handle.finished).toBeNull();
    for (const fencingToken of ["", "x", "-3"]) {
      const bad = await guard.run(runReq({ fencingToken }), async () => done());
      expect(bad.ack.error?.code).toBe("STALE_FENCING_TOKEN");
    }
  });

  it("returns the stored answer on a repeated idempotency key without running again (P2-02 test: idempotent repeat)", async () => {
    const guard = guardWith();
    let runs = 0;
    const request = runReq();
    const first = await guard.run(request, async () => {
      runs += 1;
      return done(1);
    });
    const firstResult = await first.finished;
    const again = await guard.run(request, async () => {
      runs += 1;
      return done(9);
    });
    expect(runs).toBe(1);
    expect(again.ack).toEqual({ ...first.ack, replay: true });
    expect<unknown>(await again.finished).toEqual(firstResult);

    // While the owner has stopped the machine, a replay is refused like any
    // other run; once the stop is lifted the stored answer comes back.
    let killed = false;
    let remote = true;
    const stoppable = guardWith({
      killSwitchEngaged: () => killed,
      consentGranted: () => remote,
    });
    const kept = runReq();
    const keptFirst = await stoppable.run(kept, async () => done(2));
    await keptFirst.finished;
    killed = true;
    expect((await stoppable.run(kept, async () => done())).ack).toEqual({
      jobId: kept.jobId,
      accepted: false,
      error: { code: "KILL_SWITCH", message: "the kill switch is engaged" },
    });
    killed = false;
    remote = false;
    expect((await stoppable.run(kept, async () => done())).ack.error?.code).toBe(
      "LOCAL_CONSENT_OFF",
    );
    remote = true;
    expect((await stoppable.run(kept, async () => done())).ack).toEqual({
      ...keptFirst.ack,
      replay: true,
    });

    // A refusal is not stored: the same key is checked again once the cause is gone.
    let approved = false;
    const consenting = guardWith({ subjectApproved: () => approved });
    const refusedReq = runReq();
    const refused = await consenting.run(refusedReq, async () => done());
    expect(refused.ack.error?.code).toBe("CONSENT_REQUIRED");
    approved = true;
    const retried = await consenting.run(refusedReq, async () => done());
    expect(retried.ack).toEqual({ jobId: refusedReq.jobId, accepted: true });
    await retried.finished;
  });

  it("does not raise the session's fence for a refused run", async () => {
    const guard = guardWith();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let staleSeen: string | undefined;
    const first = await guard.run(runReq({ fencingToken: "5" }), async (ctx) => {
      await gate;
      staleSeen = (await ctx.act({ type: "screenshot" }, { stepId: "a" })).error?.code;
      return done(1);
    });
    const second = await guard.run(runReq({ fencingToken: "6" }), async () => done());
    expect(second.ack.error?.code).toBe("DESK_UNAVAILABLE");
    expect(guard.fenceOf("default")).toBe(5n);
    release();
    expect((await first.finished)?.status).toBe("succeeded");
    expect(staleSeen).toBeUndefined();
  });

  it("runs one script per session and refuses a second with DESK_UNAVAILABLE and busyJobId", async () => {
    const guard = guardWith();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = await guard.run(runReq(), async () => {
      await gate;
      return done();
    });
    const second = await guard.run(runReq(), async () => done());
    expect(second.ack.error?.code).toBe("DESK_UNAVAILABLE");
    expect(second.ack.error?.detail).toEqual({ busyJobId: first.ack.jobId });
    const sameJob = await guard.run(runReq({ jobId: first.ack.jobId, deskId: "other" }), async () =>
      done(),
    );
    expect(sameJob.ack.error?.detail).toEqual({ busyJobId: first.ack.jobId });
    release();
    await first.finished;
    expect((await guard.run(runReq(), async () => done())).ack.accepted).toBe(true);
  });

  it("checks in the contract's order: kill switch, remote control, fence, consent subject, session, schema, capabilities, shell", async () => {
    const state = { killed: false, consent: true, subject: true, usable: true };
    const guard = guardWith({
      killSwitchEngaged: () => state.killed,
      consentGranted: () => state.consent,
      subjectApproved: () => state.subject,
      sessionCheck: () => (state.usable ? { usable: true } : { usable: false, reason: "locked" }),
    });
    // Raise the session's fence to 7 with one accepted run.
    const fenced = await guard.run(runReq({ fencingToken: "7" }), async () => done());
    expect(fenced.ack.accepted).toBe(true);
    await fenced.finished;

    Object.assign(state, { killed: true, consent: false, subject: false, usable: false });
    const codeOf = async (over: Partial<DeskRunRequest> = {}, needs = {}) =>
      (await guard.run(runReq({ fencingToken: "7", ...over }), async () => done(), needs)).ack
        .error;
    // Every check fails at once: the kill switch wins, even over a stale token.
    expect((await codeOf({ fencingToken: "6" }))?.code).toBe("KILL_SWITCH");
    state.killed = false;
    expect((await codeOf({ fencingToken: "6" }))?.code).toBe("LOCAL_CONSENT_OFF");
    state.consent = true;
    expect((await codeOf({ fencingToken: "6" }))?.code).toBe("STALE_FENCING_TOKEN");
    expect((await codeOf())?.code).toBe("CONSENT_REQUIRED");
    state.subject = true;
    expect(await codeOf()).toEqual({
      code: "DESK_UNAVAILABLE",
      message: "the session cannot run a script now",
      detail: { reason: "locked" },
    });
    state.usable = true;
    expect(await codeOf({ schemaHash: "web-1" })).toMatchObject({
      code: "UNSUPPORTED_ON_DESK",
      detail: { schemaHash: "web-1" },
    });
    expect(
      await codeOf(
        {},
        { actions: ["find", "open_app"], targetKinds: ["image"], selectorPlatforms: ["ax"] },
      ),
    ).toMatchObject({
      code: "UNSUPPORTED_ON_DESK",
      detail: { actions: ["open_app"], targetKinds: ["image"], selectorPlatforms: ["ax"] },
    });
    expect((await codeOf({}, { needsShell: true }))?.message).toBe(
      "the run does not allow shell or file writes",
    );
    expect((await codeOf({ allowShell: true }, { needsShell: true }))?.message).toBe(
      "shell and file writes are switched off on this machine",
    );
  });

  it("fails closed without consent or capability hooks, and on a capabilities() error", async () => {
    const plain = createDeskGuard(createMemoryDeskBackend(), { workspaceFolder: folder });
    expect((await plain.run(runReq(), async () => done())).ack.error?.code).toBe(
      "CONSENT_REQUIRED",
    );
    const noCaps = createDeskGuard(createMemoryDeskBackend(), {
      workspaceFolder: folder,
      subjectApproved: () => true,
    });
    expect((await noCaps.run(runReq(), async () => done())).ack.error?.code).toBe(
      "UNSUPPORTED_ON_DESK",
    );
    const broken = guardWith({
      capabilities: () => {
        throw new Error("x");
      },
    });
    expect((await broken.run(runReq(), async () => done())).ack.error?.code).toBe("DESK_OFFLINE");
  });

  it("refuses malformed keys and timeouts before anything else", async () => {
    const guard = guardWith();
    expect(
      (await guard.run(runReq({ idempotencyKey: "" }), async () => done())).ack.error?.code,
    ).toBe("DESK_OFFLINE");
    for (const timeoutMs of [999, 14_400_001, 1.5]) {
      expect((await guard.run(runReq({ timeoutMs }), async () => done())).ack.error?.code).toBe(
        "TIMEOUT",
      );
    }
  });

  it("refuses shell and file writes inside a run without allowShell, and allows them with it", async () => {
    const backend = createMemoryDeskBackend();
    const noShell = guardWith({}, backend);
    await (
      await noShell.run(runReq(), async (ctx) => {
        const shell = await ctx.act(
          { type: "shell", command: "ls", timeoutMs: 100 },
          { stepId: "s" },
        );
        expect(shell.error?.code).toBe("SHELL_NOT_ALLOWED");
        const write = await ctx.act(
          { type: "write_file", path: "a.txt", content: "x" },
          { stepId: "w" },
        );
        expect(write.error?.code).toBe("SHELL_NOT_ALLOWED");
        const read = await ctx.act(
          { type: "read_file", path: "a.txt", maxBytes: 5 },
          { stepId: "r" },
        );
        expect(read.error?.code).toBe("TARGET_NOT_FOUND");
        return done(3);
      })
    ).finished;
    expect(backend.calls.map((c) => c.type)).toEqual(["read_file"]);

    const shellOk = guardWith({ allowShell: () => true }, createMemoryDeskBackend());
    const handle = await shellOk.run(
      runReq({ allowShell: true }),
      async (ctx) => {
        const write = await ctx.act(
          { type: "write_file", path: "a.txt", content: "x" },
          { stepId: "w" },
        );
        expect(write.ok).toBe(true);
        return done(1);
      },
      { needsShell: true },
    );
    expect((await handle.finished)?.status).toBe("succeeded");
  });

  it("fences the job out after a takeover and resumes it with the new highest token", async () => {
    const guard = guardWith();
    const handle = await guard.run(runReq({ deskId: "s1", fencingToken: "5" }), async (ctx) => {
      guard.raiseFence("s1", "8");
      expect(ctx.fenced()).toBe(true);
      const stale = await ctx.act({ type: "screenshot" }, { stepId: "a" });
      expect(stale.error?.code).toBe("STALE_FENCING_TOKEN");
      expect(guard.resume(ctx.request.jobId, "7")).toMatchObject({ ok: false });
      expect(guard.resume(ctx.request.jobId, "x")).toMatchObject({ ok: false });
      expect(guard.resume("no-such-job", "8")).toMatchObject({
        ok: false,
        error: { code: "DESK_UNAVAILABLE" },
      });
      expect(guard.resume(ctx.request.jobId, "8")).toEqual({ ok: true });
      expect(guard.resume(ctx.request.jobId, "8")).toMatchObject({ ok: false });
      expect(ctx.fencingToken()).toBe(8n);
      expect(ctx.fenced()).toBe(false);
      expect((await ctx.act({ type: "screenshot" }, { stepId: "a" })).ok).toBe(true);
      return done(1);
    });
    expect((await handle.finished)?.status).toBe("succeeded");
    // A run with the old token is now stale.
    expect(
      (await guard.run(runReq({ deskId: "s1", fencingToken: "5" }), async () => done())).ack.error
        ?.code,
    ).toBe("STALE_FENCING_TOKEN");
  });

  it("hands back a takeover during a secret fill with one fresh reference for that step", async () => {
    const guard = guardWith();
    const handle = await guard.run(
      runReq({
        deskId: "s2",
        fencingToken: "5",
        secretRefs: [
          { stepId: "pw", ref: "r1" },
          { stepId: "later", ref: "r9" },
        ],
      }),
      async (ctx) => {
        expect(ctx.secretRef("pw")).toBe("r1");
        expect(ctx.secretRef("none")).toBeUndefined();
        // The person takes over after "pw" redeemed r1.
        guard.raiseFence("s2", "8");
        // A refused hand back changes nothing.
        expect(
          guard.resume(ctx.request.jobId, "8", [
            { stepId: "pw", ref: "r2" },
            { stepId: "later", ref: "r3" },
          ]),
        ).toMatchObject({ ok: false, error: { code: "DESK_OFFLINE" } });
        expect(guard.resume(ctx.request.jobId, "8", [{ stepId: "", ref: "r2" }])).toMatchObject({
          ok: false,
        });
        expect(guard.resume(ctx.request.jobId, "7", [{ stepId: "pw", ref: "r2" }])).toMatchObject({
          ok: false,
          error: { code: "STALE_FENCING_TOKEN" },
        });
        expect(ctx.secretRef("pw")).toBe("r1");
        expect(ctx.fencingToken()).toBe(5n);
        // The accepted hand back swaps in the fresh reference; other steps keep theirs.
        expect(guard.resume(ctx.request.jobId, "8", [{ stepId: "pw", ref: "r2" }])).toEqual({
          ok: true,
        });
        expect(ctx.secretRef("pw")).toBe("r2");
        expect(ctx.secretRef("later")).toBe("r9");
        return done(2);
      },
    );
    expect((await handle.finished)?.status).toBe("succeeded");
    // A hand back with no reference keeps the run's references.
    const plain = await guard.run(
      runReq({ deskId: "s3", fencingToken: "5", secretRefs: [{ stepId: "pw", ref: "r1" }] }),
      async (ctx) => {
        guard.raiseFence("s3", "6");
        expect(guard.resume(ctx.request.jobId, "6")).toEqual({ ok: true });
        expect(ctx.secretRef("pw")).toBe("r1");
        return done(1);
      },
    );
    expect((await plain.finished)?.status).toBe("succeeded");
  });

  it("cancels: the signal aborts, the executor may clean up, and it finishes cancelled", async () => {
    const guard = guardWith();
    let started!: () => void;
    const running = new Promise<void>((resolve) => {
      started = resolve;
    });
    const handle = await guard.run(runReq(), async (ctx) => {
      started();
      await new Promise((resolve) => ctx.signal.addEventListener("abort", resolve, { once: true }));
      const after = await ctx.act({ type: "screenshot" }, { stepId: "cleanup" });
      expect(after.error).toEqual({
        code: "DESK_UNAVAILABLE",
        message: "the job was cancelled",
        detail: { reason: "cancelled" },
      });
      return { status: "cancelled", stepCount: 1 };
    });
    await running;
    expect(guard.cancel(handle.ack.jobId)).toBe(true);
    expect(guard.cancel(handle.ack.jobId)).toBe(true);
    expect(guard.cancel("unknown")).toBe(false);
    expect(await handle.finished).toMatchObject({ status: "cancelled", stepCount: 1 });
  });

  it("finishes cancelled within the grace time when the executor ignores the cancel", async () => {
    const guard = guardWith();
    const handle = await guard.run(runReq(), () => new Promise<DeskRunOutcome>(() => {}));
    const realSetTimeout = globalThis.setTimeout;
    // Shorten only the 10-second clean-up bound for this test. Cast justified:
    // the wrapper has setTimeout's call signature but not Bun's extra members.
    globalThis.setTimeout = ((fn: () => void, ms?: number) =>
      realSetTimeout(fn, ms === 10_000 ? 5 : ms)) as typeof setTimeout;
    try {
      guard.cancel(handle.ack.jobId);
    } finally {
      globalThis.setTimeout = realSetTimeout;
    }
    expect(await handle.finished).toMatchObject({ status: "cancelled", stepCount: 0 });
  });

  it("stops every job on the kill switch, aborting the action in flight", async () => {
    let actionAborted = false;
    const slow: DeskBackend = {
      kind: "slow",
      actions: DESK_V2_ACTION_TYPES,
      act: (_action, { signal }) =>
        new Promise((resolve) => {
          signal.addEventListener("abort", () => {
            actionAborted = true;
          });
          setTimeout(() => resolve({ ok: true }), 2000);
        }),
    };
    const guard = guardWith({}, slow);
    let inFlight: Promise<unknown> | undefined;
    const handle = await guard.run(runReq(), (ctx) => {
      inFlight = ctx.act({ type: "screenshot" }, { stepId: "s1" });
      return new Promise<DeskRunOutcome>(() => {});
    });
    await sleep(5);
    expect(guard.killRuns()).toBe(1);
    expect(await handle.finished).toMatchObject({
      status: "failed",
      error: { code: "KILL_SWITCH" },
      stepCount: 1,
    });
    expect(await inFlight).toMatchObject({ ok: false, error: { code: "KILL_SWITCH" } });
    expect(actionAborted).toBe(true);
    expect(guard.killRuns()).toBe(0);
  });

  it("fails a job that overruns its timeout, and an action past the deadline", async () => {
    let now = 0;
    const guard = guardWith({ now: () => now });
    const handle = await guard.run(runReq({ timeoutMs: 1000 }), async (ctx) => {
      now = 2000;
      const late = await ctx.act({ type: "screenshot" }, { stepId: "s" });
      expect(late.error?.code).toBe("TIMEOUT");
      return new Promise<DeskRunOutcome>(() => {});
    });
    expect(await handle.finished).toMatchObject({ status: "failed", error: { code: "TIMEOUT" } });
  });

  it("reports an executor exception as a failed job", async () => {
    const guard = guardWith();
    const thrown = await guard.run(runReq(), async () => {
      throw new Error("engine crashed");
    });
    expect(await thrown.finished).toMatchObject({
      status: "failed",
      error: { code: "DESK_OFFLINE", message: "engine crashed" },
    });
    const rejected = await guard.run(runReq(), () => Promise.reject("nope"));
    expect(await rejected.finished).toMatchObject({
      error: { message: "the script runner failed" },
    });
  });

  it("bounds the stored run answers", async () => {
    const guard = guardWith({ maxIdempotencyEntries: 1 });
    const a = runReq();
    await (
      await guard.run(a, async () => done())
    ).finished;
    await (
      await guard.run(runReq(), async () => done())
    ).finished;
    let ranAgain = false;
    const again = await guard.run(a, async () => {
      ranAgain = true;
      return done();
    });
    expect(again.ack.replay).toBeUndefined();
    await again.finished;
    expect(ranAgain).toBe(true);
  });
});

describe("DeskGuard.run: stopping cleanly", () => {
  it("finishes cancelled even when the executor reports another status", async () => {
    const guard = guardWith();
    const handle = await guard.run(runReq(), async (ctx) => {
      await new Promise((resolve) => ctx.signal.addEventListener("abort", resolve, { once: true }));
      return { status: "failed", error: { code: "TIMEOUT", message: "x" }, stepCount: 2 };
    });
    guard.cancel(handle.ack.jobId);
    expect(await handle.finished).toMatchObject({ status: "cancelled", stepCount: 2 });
  });

  it("reports a cancelled in-flight action as cancelled, not as a timeout", async () => {
    const slow: DeskBackend = {
      kind: "slow",
      actions: DESK_V2_ACTION_TYPES,
      act: () => new Promise((resolve) => setTimeout(() => resolve({ ok: true }), 200)),
    };
    const guard = guardWith({}, slow);
    let inFlight: Promise<unknown> | undefined;
    const handle = await guard.run(runReq(), async (ctx) => {
      inFlight = ctx.act({ type: "screenshot" }, { stepId: "s1" });
      await inFlight;
      return { status: "cancelled", stepCount: 1 };
    });
    await sleep(5);
    guard.cancel(handle.ack.jobId);
    expect(await inFlight).toMatchObject({
      ok: false,
      error: { code: "DESK_UNAVAILABLE", detail: { reason: "cancelled" } },
    });
    await handle.finished;
  });

  it("keeps the session busy while a stopped job's provider call is still running", async () => {
    let finishCall!: () => void;
    const stuck: DeskBackend = {
      kind: "stuck",
      actions: DESK_V2_ACTION_TYPES,
      act: () =>
        new Promise((resolve) => {
          finishCall = () => resolve({ ok: true });
        }),
    };
    const guard = guardWith({}, stuck);
    const handle = await guard.run(runReq(), (ctx) => {
      void ctx.act({ type: "screenshot" }, { stepId: "s1" });
      return new Promise<DeskRunOutcome>(() => {});
    });
    await sleep(5);
    guard.killRuns();
    await handle.finished;
    expect(guard.runningJob("default")).toBe(handle.ack.jobId);
    expect((await guard.run(runReq(), async () => done())).ack.error?.code).toBe(
      "DESK_UNAVAILABLE",
    );
    finishCall();
    await sleep(1);
    expect(guard.runningJob("default")).toBeNull();
  });

  it("releases a session whose provider call never ends after the clean-up bound", async () => {
    const never: DeskBackend = {
      kind: "never",
      actions: DESK_V2_ACTION_TYPES,
      act: () => new Promise(() => {}),
    };
    const guard = guardWith({}, never);
    const handle = await guard.run(runReq(), (ctx) => {
      void ctx.act({ type: "screenshot" }, { stepId: "s1" });
      return new Promise<DeskRunOutcome>(() => {});
    });
    await sleep(5);
    const realSetTimeout = globalThis.setTimeout;
    // Shorten only the 10-second clean-up bound. Cast justified: the wrapper
    // has setTimeout's call signature but not Bun's extra members.
    globalThis.setTimeout = ((fn: () => void, ms?: number) =>
      realSetTimeout(fn, ms === 10_000 ? 5 : ms)) as typeof setTimeout;
    try {
      guard.killRuns();
    } finally {
      globalThis.setTimeout = realSetTimeout;
    }
    await handle.finished;
    await sleep(20);
    expect(guard.runningJob("default")).toBeNull();
  });

  it("does not call the backend when the job stopped while paths were resolved", async () => {
    const backend = createMemoryDeskBackend();
    const guard = guardWith({ allowShell: () => true }, backend);
    const handle = await guard.run(runReq({ allowShell: true }), async (ctx) => {
      const pending = ctx.act(
        { type: "write_file", path: "late.txt", content: "x" },
        { stepId: "w" },
      );
      guard.cancel(ctx.request.jobId);
      expect(await pending).toMatchObject({ error: { code: "DESK_UNAVAILABLE" } });
      return { status: "cancelled", stepCount: 1 };
    });
    await handle.finished;
    expect(backend.calls).toHaveLength(0);
  });

  it("ignores a step timeout that is not a positive number", async () => {
    const guard = guardWith();
    const handle = await guard.run(runReq({ stepTimeoutMs: 2000 }), async (ctx) => {
      for (const timeoutMs of [0, -1, Number.NaN]) {
        expect((await ctx.act({ type: "screenshot" }, { stepId: "s", timeoutMs })).ok).toBe(true);
      }
      return done(1);
    });
    expect((await handle.finished)?.status).toBe("succeeded");
  });
});

describe("act replays per caller version", () => {
  it("gives a version 2 caller the version 2 shape of a result a v3 caller stored", async () => {
    const guard = createDeskGuard(createMemoryDeskBackend(), { workspaceFolder: folder });
    const action: DeskAction = { type: "click", target: { by: "ref", ref: "missing" } };
    const v3 = await guard.act(req(action, { idempotencyKey: "same", deskContractVersion: 3 }));
    expect(v3.error?.detail).toBeDefined();
    const v2 = await guard.act(req(action, { idempotencyKey: "same" }));
    expect(v2.error).toEqual({
      code: "TARGET_NOT_FOUND",
      message: "no element matches the target",
    });
  });
});
