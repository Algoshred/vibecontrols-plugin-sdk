/**
 * @vibecontrols/plugin-sdk — root barrel.
 *
 * Re-exports the most commonly-used helpers so a downstream plugin can:
 *
 *   import {
 *     createLifecycleHooks,
 *     TelemetryEmitter,
 *     BoundLogger,
 *     TypedStore,
 *     ConfigManager,
 *     gracefulKill,
 *     ProviderRegistry,
 *     AuditLogger,
 *     BroadcastEmitter,
 *     RoutesBuilder,
 *     redact,
 *     pickOutputMode,
 *     CliCommandBuilder,
 *     HttpClient,
 *     type VibePlugin,
 *     type HostServices,
 *   } from "@vibecontrols/plugin-sdk";
 *
 * Subpath imports (`@vibecontrols/plugin-sdk/cli`, etc.) remain available
 * for tighter tree-shaking on big plugins.
 */

// contract
export {
  FULL_TRUST_CAPS,
  PROVIDER_TYPES,
  isPluginSignatureVerified,
  type PluginCapabilities,
  type PluginSignatureStatus,
  type PluginTag,
  type PluginTrustInfo,
  type Prerequisite,
  type PrerequisiteKind,
  type SupportedOS,
  type MetaProviderRef,
  type ProviderType,
  type StorageProvider,
  type ServiceRegistry,
  type SdkLogger,
  type HostServices,
  type HostPlugins,
  type ProfileContext,
  type VibePlugin,
  type VibePluginFactory,
  type PluginNukeContext,
  type NukeResult,
  type PluginStopContext,
  type PluginStopReason,
} from "./contract/index.js";

// lifecycle
export {
  createLifecycleHooks,
  type LifecycleSpec,
  type LifecycleHooks,
} from "./lifecycle/index.js";

// cli
export {
  runMultimode,
  pickOutputMode,
  maybePrintJson,
  redact,
  CliCommandBuilder,
  type OutputMode,
  type OutputFlags,
  type MultimodeOptions,
  type StatusCommandSpec,
} from "./cli/index.js";

// routes
export {
  RoutesBuilder,
  AGENT_API_KEY_HEADER,
  apiKeyFromRequest,
  type ApiKeyResolver,
} from "./routes/index.js";

// telemetry
export { TelemetryEmitter } from "./telemetry/index.js";

// log
export { BoundLogger } from "./log/index.js";

// storage
export { TypedStore, NamespaceStore } from "./storage/index.js";

// config
export { ConfigManager } from "./config/index.js";

// subprocess
export { gracefulKill, isProcessAlive, findAvailablePort, sleep } from "./subprocess/index.js";

// desk (Stewards desk providers, BOFF-16556)
export {
  DESK_ACTION_TYPES,
  DESK_ERROR_CODES,
  confineToFolder,
  createDeskGuard,
  type ConfinedPaths,
  type DeskAction,
  type DeskActionType,
  type DeskActRequest,
  type DeskActResult,
  type DeskBackend,
  type DeskBackendResult,
  type DeskErrorCode,
  type DeskGuard,
  type DeskGuardOptions,
  type DeskTarget,
} from "./desk/index.js";

// http
export { HttpClient, type HttpClientOptions, type RequestOptions } from "./http/index.js";

// providers
export {
  ProviderRegistry,
  provisionMetaProviders,
  currentSupportedOS,
  type CliContribution,
} from "./providers/index.js";

// context (LLM-context contributions)
export {
  CONTEXT_PROVIDER_TYPE,
  registerContextProvider,
  listContextProviders,
  getContextProvider,
  type ContextProvider,
  type ContextContribution,
  type ContextRequest,
} from "./context/index.js";

// audit / broadcast
export { AuditLogger } from "./audit/index.js";
export { BroadcastEmitter } from "./broadcast/index.js";

// host — cross-platform helpers (os, paths)
export {
  platformLabel,
  manualInstallHint,
  type OsAdapter,
  type SupportedPlatform,
  type PlatformLabel,
} from "./host/os.js";
export { paths, type PathHelpers } from "./host/paths.js";
