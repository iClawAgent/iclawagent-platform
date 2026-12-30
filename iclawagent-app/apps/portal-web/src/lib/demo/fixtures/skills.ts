import type { GogStatusResponse, SkillStatusResponse } from "@iclawagent/shared";
import { demoMember } from "./member";

export const demoSkillStatus: SkillStatusResponse = {
  workspaceDir: "/data/workspace",
  skills: [
    {
      name: "gog",
      description: "Gmail, Calendar, Drive, Contacts, Docs and Sheets for your agent.",
      eligible: true,
      enabled: true,
      source: "openclaw-managed",
    },
    {
      name: "bird",
      description: "Read timelines and draft posts on X/Twitter.",
      eligible: true,
      enabled: true,
      source: "openclaw-managed",
    },
    {
      name: "meeting-notes",
      description: "Turn raw meeting notes into decisions, owners and due dates.",
      eligible: true,
      enabled: true,
      source: "openclaw-workspace",
    },
    {
      name: "weekly-report",
      description: "Draft a weekly status report from workspace notes.",
      eligible: true,
      enabled: true,
      source: "openclaw-workspace",
    },
    {
      name: "weather",
      description: "Current conditions and forecasts for any city.",
      eligible: true,
      enabled: false,
      source: "openclaw-bundled",
    },
  ],
};

export const demoGogStatus: GogStatusResponse = {
  installed: true,
  connected: true,
  accountEmail: demoMember.email,
  authMode: "oauth",
  lastVerifiedAt: "2026-06-22T00:45:00.000Z",
};
