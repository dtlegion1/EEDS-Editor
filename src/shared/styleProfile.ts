import { emptyStyleProfile, type CaptionStyle, type EditCommand, type StyleProfile } from "./types";

const MAX_EVENTS = 400;

export function recordStyleEvent(
  profile: StyleProfile,
  event: StyleProfile["events"][number],
  command?: EditCommand,
): StyleProfile {
  const next: StyleProfile = structuredClone(profile);
  next.events = [...next.events, event].slice(-MAX_EVENTS);

  if (command?.type === "setCaptionStyle") {
    if (command.patch.color) next.captionColors.push(command.patch.color);
    if (command.patch.fontSize) next.captionSizes.push(command.patch.fontSize);
    if (command.patch.karaoke) next.karaokeVotes += 1;
    if (command.patch.karaoke === false) next.karaokeVotes -= 1;
  }
  if (command?.type === "setExportPreset") {
    next.exportPresets[command.preset] = (next.exportPresets[command.preset] ?? 0) + 1;
  }
  if (command?.type === "addHighlight") {
    next.clipDurations.push(command.highlight.end - command.highlight.start);
  }
  if (event.kind === "export" && typeof event.detail?.preset === "string") {
    const preset = event.detail.preset;
    next.exportPresets[preset] = (next.exportPresets[preset] ?? 0) + 1;
  }
  if (typeof event.detail?.silenceMin === "number") {
    next.silenceThresholds.push(event.detail.silenceMin);
  }
  if (typeof event.detail?.removedPhrase === "string") {
    next.removedPhrases.push(event.detail.removedPhrase);
    next.removedPhrases = next.removedPhrases.slice(-40);
  }
  if (event.kind === "accept" && typeof event.detail?.instruction === "string") {
    next.examples.push({
      instruction: String(event.detail.instruction),
      summary: String(event.detail.summary ?? ""),
    });
    next.examples = next.examples.slice(-12);
  }
  return next;
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function mode(values: string[]): string | null {
  if (!values.length) return null;
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

export interface StyleDefaults {
  clipSeconds: number;
  captionColor: string | null;
  captionSize: number | null;
  karaoke: boolean | null;
  silenceMin: number;
  exportPreset: string | null;
  removedPhrases: string[];
}

export function styleDefaults(profile: StyleProfile): StyleDefaults {
  const preset = Object.entries(profile.exportPresets).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  return {
    clipSeconds: median(profile.clipDurations) ?? 60,
    captionColor: mode(profile.captionColors),
    captionSize: median(profile.captionSizes),
    karaoke: profile.karaokeVotes === 0 ? null : profile.karaokeVotes > 0,
    silenceMin: median(profile.silenceThresholds) ?? 2,
    exportPreset: preset,
    removedPhrases: [...new Set(profile.removedPhrases)].slice(-8),
  };
}

export function stylePromptBlock(profile: StyleProfile): string {
  const defaults = styleDefaults(profile);
  const examples = profile.examples
    .slice(-6)
    .map((example) => `- Operator asked: ${example.instruction}\n  Applied: ${example.summary}`)
    .join("\n");
  return [
    "Operator editing style (local, learned from this PC):",
    `- Preferred highlight length: about ${Math.round(defaults.clipSeconds)} seconds`,
    defaults.captionColor ? `- Preferred caption color: ${defaults.captionColor}` : "- No caption color preference yet",
    defaults.captionSize ? `- Preferred caption size: ${defaults.captionSize}` : "- No caption size preference yet",
    defaults.karaoke == null ? "- Karaoke preference unknown" : `- Karaoke captions: ${defaults.karaoke ? "yes" : "no"}`,
    `- Typical silence cut: longer than ${defaults.silenceMin} seconds`,
    defaults.exportPreset ? `- Preferred export: ${defaults.exportPreset}` : "- No export preference yet",
    defaults.removedPhrases.length
      ? `- Often removed phrases: ${defaults.removedPhrases.join("; ")}`
      : "- No repeated removal phrases yet",
    examples ? `Recent accepted instructions:\n${examples}` : "No accepted assistant examples yet.",
  ].join("\n");
}

export function resetStyleProfile(): StyleProfile {
  return emptyStyleProfile();
}

export function applyStyleToCaptions(style: CaptionStyle, profile: StyleProfile): CaptionStyle {
  const defaults = styleDefaults(profile);
  return {
    ...style,
    color: defaults.captionColor ?? style.color,
    fontSize: defaults.captionSize ?? style.fontSize,
    karaoke: defaults.karaoke ?? style.karaoke,
  };
}
