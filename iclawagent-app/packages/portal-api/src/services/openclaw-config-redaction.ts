import { createHash } from "node:crypto";

type JsonObject = Record<string, unknown>;

export type ConfigFieldPolicy = {
  pointer: string;
  redacted: boolean;
  placeholder: string;
  preservePlaceholderOnSave: boolean;
};

export const OPENCLAW_CONFIG_REDACTION_PLACEHOLDER = "{ENCRYPTED}";

export const OPENCLAW_CONFIG_FIELD_POLICIES: ConfigFieldPolicy[] = [
  {
    pointer: "/channels/telegram/botToken",
    redacted: true,
    placeholder: OPENCLAW_CONFIG_REDACTION_PLACEHOLDER,
    preservePlaceholderOnSave: true,
  },
];

export class OpenclawConfigRedactionError extends Error {
  constructor(
    public code:
      | "invalid_json"
      | "missing_base_config_hash"
      | "current_config_invalid"
      | "config_conflict"
      | "config_too_large",
    public status: 400 | 409 | 502,
  ) {
    super(code);
  }
}

export function hashOpenclawConfig(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

export function redactOpenclawConfigContent(content: string): {
  content: string;
  configHash: string;
  redactedPaths: string[];
  redactionPlaceholder: string;
} {
  const current = parseJsonObject(content, "current_config_invalid");
  const redactedPaths: string[] = [];

  for (const policy of OPENCLAW_CONFIG_FIELD_POLICIES) {
    if (!policy.redacted) continue;
    if (setExistingPointerValue(current, policy.pointer, policy.placeholder)) {
      redactedPaths.push(policy.pointer);
    }
  }

  return {
    content: JSON.stringify(current, null, 2),
    configHash: hashOpenclawConfig(content),
    redactedPaths,
    redactionPlaceholder: OPENCLAW_CONFIG_REDACTION_PLACEHOLDER,
  };
}

export function restoreOpenclawConfigForSave(args: {
  submittedContent: string;
  currentRawContent: string;
  baseConfigHash?: string | null;
}): { content: string; configHash: string } {
  if (!args.baseConfigHash) {
    throw new OpenclawConfigRedactionError("missing_base_config_hash", 400);
  }

  const submitted = parseJsonObject(args.submittedContent, "invalid_json");
  const current = parseJsonObject(args.currentRawContent, "current_config_invalid");
  const currentHash = hashOpenclawConfig(args.currentRawContent);

  if (args.baseConfigHash !== currentHash) {
    throw new OpenclawConfigRedactionError("config_conflict", 409);
  }

  for (const policy of OPENCLAW_CONFIG_FIELD_POLICIES) {
    if (!policy.preservePlaceholderOnSave) continue;
    if (getPointerValue(submitted, policy.pointer) !== policy.placeholder) continue;

    const currentValue = getPointerValue(current, policy.pointer);
    if (currentValue === undefined) continue;
    setExistingPointerValue(submitted, policy.pointer, currentValue);
  }

  const content = `${JSON.stringify(submitted, null, 2)}\n`;
  return { content, configHash: hashOpenclawConfig(content) };
}

function parseJsonObject(
  content: string,
  code: "invalid_json" | "current_config_invalid",
): JsonObject {
  try {
    const parsed = JSON.parse(content) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("openclaw_config_must_be_object");
    }
    return parsed as JsonObject;
  } catch {
    throw new OpenclawConfigRedactionError(code, code === "invalid_json" ? 400 : 502);
  }
}

function pointerParts(pointer: string): string[] {
  if (pointer === "") return [];
  return pointer
    .split("/")
    .slice(1)
    .map((part) => part.replace(/~1/g, "/").replace(/~0/g, "~"));
}

function getPointerValue(root: unknown, pointer: string): unknown {
  let cursor = root;
  for (const part of pointerParts(pointer)) {
    if (!cursor || typeof cursor !== "object" || Array.isArray(cursor)) {
      return undefined;
    }
    cursor = (cursor as JsonObject)[part];
  }
  return cursor;
}

function setExistingPointerValue(
  root: unknown,
  pointer: string,
  value: unknown,
): boolean {
  const parts = pointerParts(pointer);
  if (parts.length === 0) return false;

  let cursor = root;
  for (const part of parts.slice(0, -1)) {
    if (!cursor || typeof cursor !== "object" || Array.isArray(cursor)) {
      return false;
    }
    cursor = (cursor as JsonObject)[part];
  }

  if (!cursor || typeof cursor !== "object" || Array.isArray(cursor)) {
    return false;
  }

  const last = parts[parts.length - 1];
  if (!Object.prototype.hasOwnProperty.call(cursor, last)) {
    return false;
  }

  (cursor as JsonObject)[last] = value;
  return true;
}
