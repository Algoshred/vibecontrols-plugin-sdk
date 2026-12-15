/**
 * @vibecontrols/plugin-sdk/contract
 *
 * The plugin contract v2 surface. Mirrors the agent's `HostServices` /
 * `ProfileContext` / `PluginCapabilities` types but every host-side field
 * is **optional** so a plugin author writing against the SDK can rely on
 * partial host implementations (tests, alt-hosts, future agents that drop
 * obsolete services). Plugins MUST optional-chain every host-side call.
 *
 * Source of truth (READ-ONLY mirror): vibecontrols-agent/src/core/plugin-system.ts:155-242,
 *                                    vibecontrols-agent/src/core/profile-context.ts:62-151,
 *                                    vibecontrols-agent/src/core/plugin-capabilities.ts.
 */

import type { OsAdapter } from "../host/os.js";
import type { PathHelpers } from "../host/paths.js";

// ── Capabilities ───────────────────────────────────────────────────────

export interface PluginCapabilities {
  storage?: "none" | "read" | "rw";
  secrets?: "none" | "read" | "rw";
  gateway?: boolean;
  broadcast?: boolean;
  subprocess?: boolean;
  audit?: boolean;
  telemetry?: boolean;
  singletonOnly?: boolean;
  requiresIsolation?: boolean;
}

export const FULL_TRUST_CAPS: Required<PluginCapabilities> = {
  storage: "rw",
  secrets: "rw",
  gateway: true,
  broadcast: true,
  subprocess: true,
  audit: true,
  telemetry: true,
  singletonOnly: false,
  requiresIsolation: false,
};

// ── Tags & Prerequisites ───────────────────────────────────────────────

export type PluginTag = "backend" | "frontend" | "cli" | "provider" | "adapter" | "integration";

export type PrerequisiteKind = "binary" | "npm" | "pip" | "cargo" | "manual";

export type SupportedOS = "linux" | "darwin" | "win32";

/**
 * Provider-registry type a META plugin's providers register under, mirroring
 * the agent `ServiceRegistry`'s provider types. Declared on `MetaProviderRef`
 * so a META can ELECT a platform default (not merely install it) without
 * having to scan every registry type to discover which one a provider owns.
 *
 * Kept in lockstep with the agent `ServiceRegistry` provider types
 * (vibecontrols-agent/src/core/service-registry.ts). The agent's test suite
 * imports this runtime list and asserts its own `PROVIDER_TYPES` matches it
 * value-for-value, so the two cannot drift silently.
 *
 * `desk` is the BotManor Stewards desk family (plan 09 §5.5): a META
 * `@vibecontrols/vibe-plugin-desk` routing to browser / x11 / macOS / Windows
 * desk providers.
 */
export const PROVIDER_TYPES = [
  "tunnel",
  "session",
  "ai",
  "plan",
  "gitops",
  "security",
  "desk",
] as const;

export type ProviderType = (typeof PROVIDER_TYPES)[number];

export interface Prerequisite {
  name: string;
  kind: PrerequisiteKind;
  requiresSudo: boolean;
  version?: string;
  install?: string;
  /**
   * Human-readable rationale shown in the first-run consent prompt. Lives on
   * the plugin (the agent no longer keeps a hardcoded tool→reason table).
   */
  reason?: string;
}

/**
 * A provider plugin a META plugin routes to. META plugins declare these so the
 * agent never hardcodes provider package names: the agent installs the meta,
 * reads its `providers`, then installs the platform-appropriate default(s).
 */
export interface MetaProviderRef {
  /** Provider package name, e.g. "@vibecontrols/vibe-plugin-session-wezterm". */
  packageName: string;
  /** Short provider name (matches the provider plugin manifest `name`). */
  pluginName?: string;
  /**
   * Platforms on which this provider is the auto-installed DEFAULT for the
   * meta. Empty/undefined = opt-in only (never auto-installed at bootstrap).
   */
  defaultOn?: ReadonlyArray<SupportedOS>;
  /**
   * The agent `ServiceRegistry` provider type this entry registers under
   * (e.g. "session" for tmux/wezterm/zellij). When set, the agent elects the
   * `defaultOn`-matching provider of this type as the registry default for the
   * current platform (win32 → wezterm, linux/darwin → tmux) instead of only
   * installing it. Optional — when omitted the agent infers the type by
   * scanning the registry, so older metas keep working.
   */
  providerType?: ProviderType;
}

// ── Nuke lifecycle ─────────────────────────────────────────────────────

/**
 * Context passed to a plugin's `onNuke` hook. The agent calls `onNuke`
 * during `vibe nuke` while the daemon is still running — so the plugin's
 * in-memory state and registered provider instances are reachable — and
 * BEFORE the plugin package is uninstalled.
 */
export interface PluginNukeContext {
  /** Absolute per-agent data dir for the active profile, when known. */
  agentDir?: string;
  /** Report-only: enumerate what WOULD be reaped, change nothing. */
  dryRun: boolean;
}

/**
 * What a plugin reaped during `onNuke`, surfaced in the operator's nuke
 * output. Both fields are optional — a plugin that cleans nothing silently
 * may return nothing at all.
 */
export interface NukeResult {
  /** Short labels of processes/resources the plugin reaped. */
  reaped?: string[];
  /** Non-fatal notes (e.g. "left binary installed — shared/user-owned"). */
  notes?: string[];
}

// ── Stop lifecycle ─────────────────────────────────────────────────────

/**
 * Why the agent is stopping a plugin. `reload` is a hot reload or an
 * in-place update — the plugin is started again immediately, so it should
 * preserve long-lived state (terminal sessions, tunnels). `shutdown` is a
 * full daemon stop — tear everything down.
 */
export type PluginStopReason = "reload" | "shutdown";

/**
 * The single argument the agent passes to `onServerStop`. Mirrors the agent's
 * real call sites (vibecontrols-agent/src/core/plugin-system.ts
 * `dispatchServerStop`, and the plugin-mgr update/reload routes).
 *
 * The argument is OPTIONAL: the agent omits it when it removes a plugin and on
 * some stop paths, so a plugin must treat `undefined` as "reason unknown" and
 * tear down safely. It is NOT `HostServices` — earlier SDK releases declared
 * that, but the agent has never passed host services here.
 */
export interface PluginStopContext {
  reason: PluginStopReason;
}

// ── Storage Provider ───────────────────────────────────────────────────

export interface StorageProvider {
  get<T = unknown>(namespace: string, key: string): Promise<T | null>;
  set<T = unknown>(namespace: string, key: string, value: T): Promise<void>;
  delete(namespace: string, key: string): Promise<boolean>;
  list?(namespace: string): Promise<string[]>;
}

// ── Service Registry (minimal façade) ──────────────────────────────────

/**
 * Minimal façade over the agent's ServiceRegistry. Mirrors the agent's
 * actual signatures (vibecontrols-agent/src/core/service-registry.ts):
 *
 *   - `registerProvider(type, provider, pluginName)` — register a
 *     provider implementation under a provider type ("session", "tunnel",
 *     "ai"). The agent multiplexes providers per type and resolves a
 *     default via `getProvider<T>(type)`.
 *   - `getProvider<T>(type)` — return the default-resolved provider for
 *     the given type.
 *   - `registerService(pluginName, serviceName, service)` /
 *     `getService(pluginName, serviceName)` — namespaced bag for plugin-
 *     to-plugin services that aren't provider implementations.
 *
 * Every member is optional so SDK consumers tolerate partial or alt
 * hosts. The SDK's `ProviderRegistry` wrapper picks the right method.
 */
export interface ServiceRegistry {
  registerProvider?(type: string, provider: unknown, pluginName: string): void;
  getProvider?<T>(type: string): T | undefined;
  /**
   * Resolve a *specific* provider by `(type, pluginName)`. Mirrors the
   * agent's `serviceRegistry.getProviderByName<T>(type, pluginName)`
   * (`vibecontrols-agent/src/core/service-registry.ts:168`). Lets
   * `ProviderRegistry.getProvider(type, name)` actually return the
   * named provider instead of silently falling back to the type's
   * default — without this the session-manager's `/providers` route
   * returns the same default-provider object for every plugin name it
   * looks up.
   */
  getProviderByName?<T>(type: string, pluginName: string): T | undefined;
  registerService?(pluginName: string, serviceName: string, service: unknown): void;
  getService?<T>(pluginName: string, serviceName: string): T | undefined;
  listProvidersForType?(type: string): string[] | Array<{ pluginName: string; isDefault: boolean }>;
}

// ── Logger surface ─────────────────────────────────────────────────────

export interface SdkLogger {
  debug?(source: string, message: string, metadata?: Record<string, unknown>): void;
  info?(source: string, message: string, metadata?: Record<string, unknown>): void;
  warn?(source: string, message: string, metadata?: Record<string, unknown>): void;
  error?(source: string, message: string, metadata?: Record<string, unknown>): void;
  setLevel?(level: string): void;
}

// ── Host-driven plugin provisioning (META plugins only) ────────────────

/**
 * The provisioning façade the agent injects into a META plugin's
 * `provisionProviders` / `bootstrapTunnel` hooks. It lets a META install,
 * load, prereq-install and elect ITS OWN provider plugins WITHOUT the agent
 * enumerating providers — the agent only knows metas; metas drive providers.
 *
 * The agent gates this surface behind the capability proxy: only trusted/core
 * META plugins receive a populated `plugins`. Untrusted plugins see it absent,
 * so every member is optional and a META must defensively optional-chain.
 */
export interface HostPlugins {
  /**
   * Install a provider package (npm) into the active install scope. Idempotent
   * — a no-op when already installed unless `refreshLatest` forces `@latest`.
   */
  install?(packageName: string, opts?: { refreshLatest?: boolean }): Promise<void>;
  /**
   * Import + register + mount an already-installed provider, firing its
   * `onServerStart` / `onServerReady`. After this resolves the provider's
   * implementation is live in the agent `ServiceRegistry`.
   */
  loadProvider?(packageName: string): Promise<void>;
  /**
   * Drive a loaded plugin's `/prereqs/{status,install}` protocol so the
   * provider installs its OWN binary/tool. `skipInstall` honours the
   * operator's `--no-install-deps`. Returns whether prerequisites are satisfied.
   */
  runPrereqs?(
    packageName: string,
    opts?: { skipInstall?: boolean },
  ): Promise<{ satisfied: boolean }>;
  /**
   * Elect `pluginName` as the registry default for `type`, respecting a prior
   * user/operator override (never clobbers an explicit choice).
   */
  electDefault?(type: ProviderType, pluginName: string): Promise<void>;
  /** True if a provider of this `(type, pluginName)` is registered. */
  isProviderRegistered?(type: ProviderType, pluginName: string): boolean;
  /** True when the operator passed `--no-install-deps` (VIBE_SKIP_PREREQ_INSTALL=1). */
  skipInstall?(): boolean;
}

// ── Package Signature & Trust Signal (BOFF-16561 / BOFF-17532) ─────────

/**
 * Cryptographic package signature verification status reported by the host
 * agent's BOFF-16561 signature gate.
 *
 * - `"verified"` — package files on disk passed cryptographic signature
 *   verification against the agent's trust root before import.
 * - `"legacy-unsigned"` — grandfathered pre-signing first-party pin allowed
 *   without a signature; NOT cryptographically verified.
 * - `"unsigned"` — loaded without a verified signature (for example under an
 *   explicit dev override or an unverified host path).
 */
export type PluginSignatureStatus = "verified" | "legacy-unsigned" | "unsigned";

/**
 * Read-only package signature and trust metadata exposed to a plugin on
 * `HostServices` (BOFF-17532). Security-sensitive plugins (such as OS desk
 * providers) inspect this at runtime to fail closed when their own package was
 * not cryptographically verified by the host agent.
 */
export interface PluginTrustInfo {
  /** True ONLY when the package passed cryptographic signature verification. */
  readonly packageSignatureVerified: boolean;
  /** Detailed outcome from the agent's signature verification gate. */
  readonly signatureStatus: PluginSignatureStatus;
  /** Trust-root key identifier that verified the signature (present when `"verified"`). */
  readonly keyId?: string;
  /** Package version attested by the signature or legacy pin, if available. */
  readonly signedVersion?: string;
}

/**
 * Fail-closed helper for plugins checking whether their own package signature
 * was cryptographically verified by the host agent (BOFF-16561 / BOFF-17532).
 *
 * Returns `true` ONLY when the host explicitly attests cryptographic
 * verification, and `false` whenever the signal is absent, `undefined`,
 * `false`, or `"unsigned"` / `"legacy-unsigned"`.
 */
export function isPluginSignatureVerified(
  hostServices:
    | Pick<HostServices, "packageSignatureVerified" | "isPackageSignatureVerified" | "pluginTrust">
    | null
    | undefined,
): boolean {
  if (!hostServices) return false;
  if (typeof hostServices.isPackageSignatureVerified === "function") {
    return hostServices.isPackageSignatureVerified() === true;
  }
  if (typeof hostServices.packageSignatureVerified === "boolean") {
    return hostServices.packageSignatureVerified;
  }
  return hostServices.pluginTrust?.packageSignatureVerified === true;
}

// ── Host Services ──────────────────────────────────────────────────────

/**
 * The host surface a plugin can rely on. Every member is optional —
 * downstream plugins must defensively use optional chaining or check
 * presence before invoking. Mirrors agent's `HostServices` (plugin-system.ts:155-242)
 * but type-loosened so SDK consumers don't need to depend on the agent.
 */
export interface HostServices {
  storage?: StorageProvider;
  logger?: SdkLogger;
  serviceRegistry?: ServiceRegistry;
  getProvider?<T = unknown>(type: string): T | undefined;
  getAgentBaseUrl?(): string;
  getAgentVersion?(): string;
  broadcast?(type: string, payload: unknown): void;
  workspaceQuery?<T = Record<string, unknown>>(
    query: string,
    variables?: Record<string, unknown>,
  ): Promise<{ data?: T; errors?: Array<{ message: string }> }>;
  isGatewayConfigured?(): boolean;
  getAgentRecordId?(): Promise<string | null>;
  getWorkspaceId?(): Promise<string | null>;
  getConfig?(key: string): Promise<string | undefined>;
  getPluginRegistry?(): string;
  getDataDir?(): string;
  cliContributors?: {
    addStatusSection?(section: unknown): void;
    addDoctorCheck?(check: unknown): void;
  };
  audit?: { emit(event: string, payload?: Record<string, unknown>): void };
  telemetry?: { emit(event: string, payload?: Record<string, unknown>): void };
  /**
   * OS adapter — the agent injects an instance of its own OsAdapter at
   * boot (see vibecontrols-agent/src/core/os-adapter.ts). Plugins should
   * import the `OsAdapter` type from `@vibecontrols/plugin-sdk/host/os`
   * for type-only references and treat every field as optional.
   */
  os?: OsAdapter;
  /**
   * Cross-platform path helpers. Defaults to the pure-functions impl
   * exported from `@vibecontrols/plugin-sdk/host/paths` (`paths`); the
   * agent overrides only if it needs to override scope behaviour.
   */
  paths?: PathHelpers;
  /**
   * Iframe-bridge primitives. The agent injects implementations of the
   * single-use signed iframe-ticket + scoped UI-cookie family that the
   * `/ui/<plugin>` and other iframe-mount surfaces use. Meta plugins
   * that mount their own auth-shim against an upstream proxy (e.g. the
   * generic `/plan/<sid>/*` reverse proxy in `vibe-plugin-plan`) consume
   * these instead of importing agent internals — keeps the agent
   * provider-agnostic.
   *
   * Cookie-name convention: the host plants `vt_ui_<sid>` for the scoped
   * UI cookie family. Meta plugins must NOT hardcode an upstream proxy's
   * own cookie name; the upstream's 200/401 verdict is the authority.
   *
   * Optional — older agents may not provide this; plugins must check.
   */
  iframeBridge?: IframeBridge;
  /**
   * Provisioning façade — META plugins drive their OWN providers through this
   * (install → loadProvider → runPrereqs → electDefault) inside their
   * `provisionProviders` / `bootstrapTunnel` hooks. The agent injects it only
   * for trusted/core metas (capability-gated); absent on older agents and for
   * untrusted plugins. Optional — metas must defensively optional-chain.
   */
  plugins?: HostPlugins;
  /**
   * Read-only signal set to `true` ONLY when the host agent cryptographically
   * verified this plugin's package signature against its trust root before
   * loading (BOFF-16561 / BOFF-17532). `false` for unsigned, dev-override,
   * legacy-unsigned, or unverified plugins.
   *
   * Optional for backward compatibility with older agents; security-sensitive
   * plugins MUST fail closed and treat `undefined` as `false`.
   */
  readonly packageSignatureVerified?: boolean;
  /**
   * Functional counterpart to `packageSignatureVerified` — returns `true` ONLY
   * when this plugin's package signature was cryptographically verified by the
   * host agent (BOFF-16561 / BOFF-17532). Optional for backward compatibility
   * with older hosts; callers must fail closed.
   */
  isPackageSignatureVerified?(): boolean;
  /**
   * Read-only package signature and trust metadata for the current plugin
   * (BOFF-17532). Optional for backward compatibility with older hosts.
   */
  readonly pluginTrust?: Readonly<PluginTrustInfo>;
}

// ── IframeBridge ───────────────────────────────────────────────────────

/**
 * Iframe-bridge primitives exposed by the agent host. Mirror the
 * helpers in vibecontrols-agent/src/core/iframe-tokens.ts +
 * core/ui-server.ts + middleware/auth.ts.
 *
 * Used by meta plugins (e.g. plan) that mount their own auth-shim in
 * front of a provider's reverse proxy: the meta plugin owns the
 * generic `/plan/<sid>/*` bridge, the provider owns the proxy itself,
 * and the agent stays provider-agnostic — its `/plan/*` route is a
 * blind `pluginRoutesApp.handle(request)` delegator.
 */
export interface IframeBridge {
  /**
   * The agent's current API key. Plugins inject this server-side into
   * forwarded sub-requests so the upstream proxy authenticates them.
   * MUST NOT be sent to the browser. Resolved lazily each call so key
   * rotations are picked up without snapshotting.
   */
  getAgentApiKey(): string;
  /**
   * Verify a single-use signed iframe ticket against an expected request
   * path. Consumes the ticket's JTI on success — replays return false.
   */
  verifyIframeToken(token: string, expectedPath: string): boolean;
  /**
   * Verify a scoped UI-cookie token against an expected sid (the cookie
   * is `vt_ui_<sid>`). NOT single-use — long-lived (≤ TTL) credential
   * the browser sends with every sub-request after the bootstrap exchange.
   */
  verifyUiCookieToken(token: string, sid: string): boolean;
  /**
   * Mint a scoped UI-cookie token for `sid` with the given TTL (seconds).
   * Returns the token (caller assembles the `Set-Cookie` header) plus the
   * absolute expiry in epoch milliseconds.
   */
  issueUiCookieToken(sid: string, ttlSeconds: number): { token: string; expiresAt: number };
  /**
   * Extract an iframe ticket from a Request — honours
   * `x-vibe-iframe-token` header first, then `?vt=` query. Returns null
   * if neither is present. `path` is reserved for future per-path
   * source selection; pass the request's URL pathname.
   */
  getIframeTokenFromRequest(req: Request, path: string): string | null;
  /**
   * Extract the `vt_ui_<sid>` cookie value from a Request, or null when
   * absent. Cookie-name lookup, not signature verification — pair with
   * `verifyUiCookieToken` to authenticate.
   */
  getUiCookieFromRequest(req: Request, sid: string): string | null;
  /**
   * True when `sid` is safe to interpolate into a cookie name + Path
   * attribute (charset gate matching the agent's UI-cookie family).
   * Plugins should fall through to ticket-only flow when this returns
   * false to avoid cookie-name / Path injection.
   */
  isValidUiPluginName(sid: string): boolean;
  /**
   * The agent's canonical `Content-Security-Policy` `frame-ancestors`
   * source list (incl. the `VIBE_UI_FRAME_ANCESTORS` override). Plugins
   * that serve their own bootstrap HTML MUST reuse this — keeps the
   * allowed embedders consistent with `/ui/<plugin>` and prevents
   * drift-prone copies.
   */
  frameAncestorsCsp(): string;
}

// ── ProfileContext (minimal SDK shape) ─────────────────────────────────

export interface ProfileContext {
  name: string;
  dataDir: string;
  logger?: SdkLogger;
  audit?: { emit(source: string, event: string, payload?: Record<string, unknown>): void };
  telemetry?: { emit(event: string, payload?: Record<string, unknown>): void };
}

// ── Plugin Contract ────────────────────────────────────────────────────

export interface VibePlugin {
  name: string;
  version: string;
  description?: string;
  tags?: PluginTag[];
  capabilities?: PluginCapabilities;
  prerequisites?: Prerequisite[];
  /**
   * META plugins (session, tunnel, ai, storage, gitops) declare the provider
   * plugins they route to + per-platform defaults here. The thin agent reads
   * this to decide what to install at bootstrap, so it never hardcodes
   * provider package names or their prerequisites. Named `metaProviders` (not
   * `providers`) to avoid colliding with the agent's runtime provider-
   * registration descriptor of the same short name.
   */
  metaProviders?: ReadonlyArray<MetaProviderRef>;
  /**
   * META plugins ONLY. The agent calls this AFTER the meta's own
   * `onServerStart`, in the background once the daemon reaches `ready`. The
   * meta installs, loads, runs-prereqs-for and elects ITS OWN providers via
   * `hostServices.plugins` — typically by delegating to the shared
   * `provisionMetaProviders(host, this.metaProviders)` helper from
   * `@vibecontrols/plugin-sdk/providers`. The agent enumerates NO provider
   * here; it just fires this hook on each loaded meta. Best-effort — a throw
   * never aborts boot.
   */
  provisionProviders?: (hostServices: HostServices) => void | Promise<void>;
  /**
   * Tunnel META ONLY. Open a MINIMAL pre-registration tunnel and return its
   * public URL (or null). The agent calls this BEFORE it has backend auth so
   * it can register — breaking the chicken-and-egg (need a URL to register →
   * need auth for the encrypted DB → need the DB for the real provider → need
   * the provider for a URL). The meta installs+loads its platform-default
   * tunnel provider in bootstrap mode and asks it for a quick-tunnel URL; the
   * provider keeps the process alive for later adoption/handover. The agent
   * never names cloudflared — the provider owns its binary + manifest.
   */
  bootstrapTunnel?: (port: number, hostServices: HostServices) => Promise<string | null>;
  /**
   * Tunnel PROVIDER plugins only: the public DNS suffix(es) the tunnels this
   * provider opens live under, e.g. `[".trycloudflare.com"]`. The agent adds
   * these to its allow-list of advertise-able / reachable tunnel URLs at
   * provider registration, so the thin agent never hardcodes a provider's
   * domain in its URL-security layer. Each entry SHOULD start with a dot and
   * be a registrable suffix (matched with `host.endsWith(suffix)`).
   */
  tunnelDomainSuffixes?: ReadonlyArray<string>;
  cliCommand?: string;
  apiPrefix?: string;
  createRoutes?: () => unknown;
  onServerStart?: (app: unknown, hostServices: HostServices) => void | Promise<void>;
  /**
   * Optional post-start hook — agent fires this AFTER `onServerStart` and
   * after the Elysia app is listening, so plugins can schedule background
   * work (queue processors, watchers) or register context providers.
   */
  onServerReady?: (app: unknown, hostServices: HostServices) => void | Promise<void>;
  /**
   * Stop hook. Receives a `PluginStopContext` (or `undefined`), never
   * `HostServices` — capture any host services you need in `onServerStart`.
   */
  onServerStop?: (context?: PluginStopContext) => void | Promise<void>;
  /**
   * Nuke lifecycle. The agent invokes this on `vibe nuke` BEFORE the plugin
   * package is uninstalled, while the daemon is still running, so the plugin
   * reaps ITS OWN detached processes (a tunnel binary, a terminal server, …),
   * clears ITS OWN persisted state, and releases any other resource it created.
   *
   * This keeps every provider-specific name (process names, ports, binaries)
   * inside the plugin: the agent loops over installed plugins and calls this
   * uniform hook without referencing any provider or its prerequisites. The
   * agent isolates failures and continues, so a throw never aborts the nuke.
   * Honour `ctx.dryRun` (report, change nothing).
   */
  onNuke?: (
    hostServices: HostServices,
    ctx: PluginNukeContext,
  ) => void | NukeResult | Promise<void | NukeResult>;
  onCliSetup?: (program: unknown, hostServices: HostServices) => void;
}

export type VibePluginFactory = (ctx: ProfileContext) => VibePlugin;
