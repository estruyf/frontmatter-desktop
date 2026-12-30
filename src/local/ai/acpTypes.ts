// The parts of the Agent Client Protocol (https://agentclientprotocol.com, version 1) the app
// uses. Only what is read is typed: a tool may send more, and every field is checked where
// it is read.

export interface AcpInitializeResponse {
  protocolVersion?: number;
  agentInfo?: { name?: string; title?: string; version?: string };
  agentCapabilities?: {
    loadSession?: boolean;
    promptCapabilities?: { image?: boolean; audio?: boolean; embeddedContext?: boolean };
    sessionCapabilities?: Record<string, unknown>;
    _meta?: Record<string, unknown>;
  };
  authMethods?: Array<{ id: string; name?: string; description?: string }>;
}

export interface AcpMode {
  id: string;
  name?: string;
  description?: string;
}

export interface AcpModel {
  modelId: string;
  name?: string;
  description?: string;
}

export interface AcpConfigValue {
  value: string;
  name?: string;
  description?: string;
}

/** A setting of a session (`configOptions`): the newer way a tool offers its models and modes. */
export interface AcpConfigOption {
  id: string;
  name?: string;
  /** `mode`, `model`, `thought_level` or the tool's own. */
  category?: string;
  type?: string;
  currentValue?: string;
  /** The values, or groups of them. */
  options?: Array<AcpConfigValue | { group?: string; name?: string; options?: AcpConfigValue[] }>;
}

/** What `session/new` answers: the session, and the modes and models it can switch to. */
export interface AcpSessionResponse {
  sessionId?: string;
  modes?: { availableModes?: AcpMode[]; currentModeId?: string } | null;
  models?: { availableModels?: AcpModel[]; currentModelId?: string } | null;
  configOptions?: AcpConfigOption[] | null;
}

/** One block of a prompt or a message. */
export type AcpContentBlock =
  | { type: 'text'; text: string }
  | { type: 'resource_link'; uri: string; name: string; mimeType?: string }
  | { type: string; [key: string]: unknown };

/** What a tool call shows: content, a file's diff, or a terminal. */
export type AcpToolCallContent =
  | { type: 'content'; content: AcpContentBlock }
  | { type: 'diff'; path: string; oldText?: string | null; newText: string }
  | { type: string; [key: string]: unknown };

/** A tool call (`tool_call`), or what changed in one (`tool_call_update`, where every field but the id may be left out). */
export interface AcpToolCall {
  toolCallId: string;
  title?: string;
  /** `read`, `edit`, `delete`, `move`, `search`, `execute`, `think`, `fetch`, `switch_mode` or `other`. */
  kind?: string;
  /** `pending`, `in_progress`, `completed` or `failed`. */
  status?: string;
  content?: AcpToolCallContent[] | null;
  locations?: Array<{ path: string; line?: number | null }>;
  rawInput?: unknown;
  rawOutput?: unknown;
}

export interface AcpPlanEntry {
  content: string;
  status?: string;
  priority?: string;
}

/** `session/update`'s `update`, by its `sessionUpdate`. */
export type AcpSessionUpdate =
  | { sessionUpdate: 'user_message_chunk' | 'agent_message_chunk' | 'agent_thought_chunk'; content: AcpContentBlock }
  | ({ sessionUpdate: 'tool_call' | 'tool_call_update' } & AcpToolCall)
  | { sessionUpdate: 'plan'; entries: AcpPlanEntry[] }
  | { sessionUpdate: 'current_mode_update'; currentModeId: string }
  | { sessionUpdate: 'config_option_update'; configOptions: AcpConfigOption[] }
  | { sessionUpdate: string; [key: string]: unknown };

export interface AcpSessionNotification {
  sessionId: string;
  update: AcpSessionUpdate;
}

/** One choice a permission request offers. */
export interface AcpPermissionOption {
  optionId: string;
  name?: string;
  /** `allow_once`, `allow_always`, `reject_once` or `reject_always`. */
  kind: string;
}

export interface AcpPermissionRequest {
  sessionId: string;
  toolCall: AcpToolCall;
  options: AcpPermissionOption[];
}

/** The answer to `session/request_permission`. */
export type AcpPermissionOutcome = { outcome: { outcome: 'selected'; optionId: string } } | { outcome: { outcome: 'cancelled' } };

export interface AcpReadTextFileRequest {
  sessionId: string;
  path: string;
  /** The first line wanted, counted from 1. */
  line?: number | null;
  /** How many lines at most. */
  limit?: number | null;
}

export interface AcpWriteTextFileRequest {
  sessionId: string;
  path: string;
  content: string;
}

/** How `session/prompt` ended: `end_turn`, `max_tokens`, `max_turn_requests`, `refusal` or `cancelled`. */
export interface AcpPromptResponse {
  stopReason?: string;
}
