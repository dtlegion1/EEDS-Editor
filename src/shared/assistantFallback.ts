import type { EditCommand, ExportPresetId, Project } from "./types";
import { newId } from "./types";
import { styleDefaults, type StyleDefaults } from "./styleProfile";
import type { StyleProfile } from "./types";

export interface AssistantPlan {
  summary: string;
  commands: EditCommand[];
  needsMediaJob?: "highlights" | "silence" | "transcribe";
  jobArgs?: Record<string, unknown>;
}

const COLOR_WORDS: Record<string, string> = {
  yellow: "#FFE14A",
  jaune: "#FFE14A",
  jòn: "#FFE14A",
  white: "#FFFFFF",
  blanc: "#FFFFFF",
  blan: "#FFFFFF",
  gold: "#F5C542",
};

function parseCountAndDuration(text: string, defaults: StyleDefaults): { count: number; seconds: number } {
  const countMatch = text.match(/(\d+)\s+(best|meilleurs|pi bon)/i) || text.match(/\b(\d+)\b/);
  const durMatch = text.match(/(\d+)\s*(?:-| )? *(?:second|seconde|segond|s)\b/i);
  return {
    count: countMatch ? Math.max(1, Math.min(8, Number(countMatch[1]))) : 3,
    seconds: durMatch ? Math.max(15, Math.min(180, Number(durMatch[1]))) : Math.round(defaults.clipSeconds),
  };
}

function findPhraseRanges(project: Project, phrase: string): Array<{ start: number; end: number }> {
  if (!project.transcript) return [];
  const needle = phrase.toLowerCase();
  const ranges: Array<{ start: number; end: number }> = [];
  for (const segment of project.transcript.segments) {
    if (segment.text.toLowerCase().includes(needle)) {
      ranges.push({ start: segment.start, end: segment.end });
    }
  }
  return ranges;
}

/** Rule-based planner used when Ollama is not installed. */
export function planFromInstruction(
  instruction: string,
  project: Project,
  profile: StyleProfile,
): AssistantPlan {
  const text = instruction.trim();
  const lower = text.toLowerCase();
  const defaults = styleDefaults(profile);
  const commands: EditCommand[] = [];

  const titleMatch = text.match(/(?:title it|titre|titre li|name it)\s*[:\-]?\s*["“]?(.+?)["”]?$/i);
  if (titleMatch) {
    commands.push({ type: "setTitle", title: titleMatch[1].trim() });
  }

  for (const [word, hex] of Object.entries(COLOR_WORDS)) {
    if (lower.includes(word) && /(caption|subtitle|sous-titre|stit)/i.test(lower)) {
      commands.push({ type: "setCaptionStyle", patch: { color: hex, highlightColor: hex } });
    }
  }

  if (/(karaoke|karaok)/i.test(lower)) {
    commands.push({ type: "setCaptionStyle", patch: { karaoke: !/off|disable|san/i.test(lower) } });
  }

  const silenceMatch = lower.match(/(?:silence|silences|silans|blanc)s?.{0,24}?(\d+(?:\.\d+)?)\s*(?:second|seconde|segond|s)/i)
    || lower.match(/(\d+(?:\.\d+)?)\s*(?:second|seconde|segond|s).{0,16}(?:silence|silans)/i);
  if (/(silence|silans|dead air|blanc)/i.test(lower) && /(remove|cut|retire|koupe|enleve|enlève)/i.test(lower)) {
    const min = silenceMatch ? Number(silenceMatch[1]) : defaults.silenceMin;
    return {
      summary: `Remove silences longer than ${min} seconds.`,
      commands,
      needsMediaJob: "silence",
      jobArgs: { minDuration: min },
    };
  }

  if (/(announce|annonce|anons)/i.test(lower) && /(cut|remove|retire|koupe)/i.test(lower)) {
    const ranges = [
      ...findPhraseRanges(project, "announce"),
      ...findPhraseRanges(project, "annonce"),
      ...findPhraseRanges(project, "anons"),
      ...findPhraseRanges(project, "announcement"),
    ];
    for (const range of ranges) commands.push({ type: "deleteSourceRange", start: range.start, end: range.end });
    if (!ranges.length) {
      return {
        summary: "No transcript lines mention announcements yet. Transcribe first, or cut the range on the timeline.",
        commands,
      };
    }
  }

  if (/(highlight|moment|clip|extrait)/i.test(lower) && /(best|meilleur|pi bon|make|fè|faire|vertical|reel|short)/i.test(lower)) {
    const { count, seconds } = parseCountAndDuration(lower, defaults);
    const vertical = /(vertical|reel|short|tiktok|9:16)/i.test(lower);
    return {
      summary: `Find the ${count} best ${seconds}-second moments and add them as ${vertical ? "vertical" : "widescreen"} clips.`,
      commands,
      needsMediaJob: "highlights",
      jobArgs: { count, seconds, aspect: vertical ? "9:16" : "16:9" },
    };
  }

  if (/(youtube)/i.test(lower)) commands.push({ type: "setExportPreset", preset: "youtube-1080p" });
  if (/(facebook)/i.test(lower)) commands.push({ type: "setExportPreset", preset: "facebook" });
  if (/(mp3|audio only|odyo)/i.test(lower)) commands.push({ type: "setExportPreset", preset: "sermon-mp3" as ExportPresetId });
  if (/(reel|tiktok|shorts)/i.test(lower) && /(export|preset)/i.test(lower)) {
    commands.push({ type: "setExportPreset", preset: "instagram-reel" });
  }

  if (!commands.length) {
    return {
      summary: "I could not turn that into an edit. Try asking to cut silences, change captions, set a title, or find highlight clips.",
      commands: [],
    };
  }

  return {
    summary: commands.map((command) => command.type).join(", "),
    commands,
  };
}

export function highlightsToCommands(
  highlights: Array<{ title: string; start: number; end: number; score: number; reason: string; aspect: "16:9" | "9:16" }>,
): EditCommand[] {
  return highlights.map((highlight) => ({
    type: "addHighlight" as const,
    highlight: { id: newId("hl"), ...highlight },
  }));
}
