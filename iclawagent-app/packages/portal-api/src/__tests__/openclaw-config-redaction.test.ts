import { describe, expect, it } from "vitest";
import {
  OPENCLAW_CONFIG_REDACTION_PLACEHOLDER,
  OpenclawConfigRedactionError,
  hashOpenclawConfig,
  redactOpenclawConfigContent,
  restoreOpenclawConfigForSave,
} from "../services/openclaw-config-redaction.js";

const RAW_CONFIG = JSON.stringify({
  channels: {
    telegram: {
      botToken: "real-telegram-token",
      enabled: true,
    },
  },
  models: {
    default: "gpt-5.4",
  },
});

describe("openclaw config redaction", () => {
  it("redacts /channels/telegram/botToken", () => {
    const result = redactOpenclawConfigContent(RAW_CONFIG);
    const body = JSON.parse(result.content) as {
      channels: { telegram: { botToken: string } };
    };

    expect(body.channels.telegram.botToken).toBe(
      OPENCLAW_CONFIG_REDACTION_PLACEHOLDER,
    );
    expect(result.redactedPaths).toEqual(["/channels/telegram/botToken"]);
    expect(result.configHash).toBe(hashOpenclawConfig(RAW_CONFIG));
  });

  it("preserves the current raw botToken when submitted content contains the placeholder", () => {
    const submitted = JSON.stringify({
      channels: {
        telegram: {
          botToken: OPENCLAW_CONFIG_REDACTION_PLACEHOLDER,
          enabled: false,
        },
      },
      models: {
        default: "gpt-5.5",
      },
    });

    const result = restoreOpenclawConfigForSave({
      submittedContent: submitted,
      currentRawContent: RAW_CONFIG,
      baseConfigHash: hashOpenclawConfig(RAW_CONFIG),
    });
    const body = JSON.parse(result.content) as {
      channels: { telegram: { botToken: string; enabled: boolean } };
      models: { default: string };
    };

    expect(body.channels.telegram.botToken).toBe("real-telegram-token");
    expect(body.channels.telegram.enabled).toBe(false);
    expect(body.models.default).toBe("gpt-5.5");
  });

  it("allows replacement of botToken with a non-placeholder value", () => {
    const result = restoreOpenclawConfigForSave({
      submittedContent: JSON.stringify({
        channels: { telegram: { botToken: "replacement-token" } },
      }),
      currentRawContent: RAW_CONFIG,
      baseConfigHash: hashOpenclawConfig(RAW_CONFIG),
    });
    const body = JSON.parse(result.content) as {
      channels: { telegram: { botToken: string } };
    };

    expect(body.channels.telegram.botToken).toBe("replacement-token");
  });

  it("allows unrelated edits while preserving the current token", () => {
    const result = restoreOpenclawConfigForSave({
      submittedContent: JSON.stringify({
        channels: {
          telegram: {
            botToken: OPENCLAW_CONFIG_REDACTION_PLACEHOLDER,
          },
        },
        models: {
          default: "gpt-5.5",
        },
      }),
      currentRawContent: RAW_CONFIG,
      baseConfigHash: hashOpenclawConfig(RAW_CONFIG),
    });
    const body = JSON.parse(result.content) as {
      channels: { telegram: { botToken: string } };
      models: { default: string };
    };

    expect(body.channels.telegram.botToken).toBe("real-telegram-token");
    expect(body.models.default).toBe("gpt-5.5");
  });

  it("handles missing channels.telegram.botToken without creating a new token field", () => {
    const currentRawContent = JSON.stringify({ channels: { telegram: {} } });
    const redacted = redactOpenclawConfigContent(currentRawContent);
    const redactedBody = JSON.parse(redacted.content) as {
      channels: { telegram: Record<string, unknown> };
    };

    expect(redacted.redactedPaths).toEqual([]);
    expect(redactedBody.channels.telegram).not.toHaveProperty("botToken");

    const result = restoreOpenclawConfigForSave({
      submittedContent: JSON.stringify({ channels: { telegram: {} } }),
      currentRawContent,
      baseConfigHash: hashOpenclawConfig(currentRawContent),
    });
    const body = JSON.parse(result.content) as {
      channels: { telegram: Record<string, unknown> };
    };
    expect(body.channels.telegram).not.toHaveProperty("botToken");
  });

  it("rejects malformed submitted JSON with invalid_json", () => {
    expect(() =>
      restoreOpenclawConfigForSave({
        submittedContent: "{",
        currentRawContent: RAW_CONFIG,
        baseConfigHash: hashOpenclawConfig(RAW_CONFIG),
      }),
    ).toThrowError(
      new OpenclawConfigRedactionError("invalid_json", 400),
    );
  });

  it("does not return raw invalid current config content", () => {
    expect(() => redactOpenclawConfigContent("{")).toThrowError(
      new OpenclawConfigRedactionError("current_config_invalid", 502),
    );
  });

  it("rejects stale saves with config_conflict", () => {
    expect(() =>
      restoreOpenclawConfigForSave({
        submittedContent: RAW_CONFIG,
        currentRawContent: RAW_CONFIG,
        baseConfigHash: "stale",
      }),
    ).toThrowError(
      new OpenclawConfigRedactionError("config_conflict", 409),
    );
  });

  it("rejects saves without baseConfigHash", () => {
    expect(() =>
      restoreOpenclawConfigForSave({
        submittedContent: RAW_CONFIG,
        currentRawContent: RAW_CONFIG,
      }),
    ).toThrowError(
      new OpenclawConfigRedactionError("missing_base_config_hash", 400),
    );
  });
});
