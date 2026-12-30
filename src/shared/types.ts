export type UiLanguage = "en" | "fr" | "ht";
export type SpeechLanguage = "en" | "fr" | "ht" | "und";

export interface Word {
  id: string;
  text: string;
  start: number;
  end: number;
  language: SpeechLanguage;
  deleted?: boolean;
}

export interface TranscriptSegment {
  id: string;
  start: number;
  end: number;
  text: string;
  language: SpeechLanguage;
  words: Word[];
}

export interface Transcript {
  language: SpeechLanguage;
  segments: TranscriptSegment[];
}

export interface TimelineClip {
  id: string;
  sourceIn: number;
  sourceOut: number;
  label?: string;
}

export interface CaptionStyle {
  fontFamily: string;
  fontSize: number;
  color: string;
  highlightColor: string;
  position: "bottom" | "middle" | "top";
  karaoke: boolean;
  outline: boolean;
}

export type ExportPresetId =
  | "youtube-1080p"
  | "facebook"
  | "instagram-reel"
  | "shorts-vertical"
  | "sermon-mp3";

export interface HighlightClip {
  id: string;
  title: string;
  start: number;
  end: number;
  aspect: "16:9" | "9:16";
  score: number;
  reason: string;
}

export interface Project {
  id: string;
  title: string;
  sourcePath: string;
  proxyPath: string | null;
  duration: number;
  fps: number;
  width: number;
  height: number;
  clips: TimelineClip[];
  transcript: Transcript | null;
  captionStyle: CaptionStyle;
  highlights: HighlightClip[];
  exportPreset: ExportPresetId;
  introPath: string | null;
  outroPath: string | null;
}

export type EditCommand =
  | { type: "trim"; clipId: string; sourceIn?: number; sourceOut?: number }
  | { type: "split"; clipId: string; atSourceTime: number }
  | { type: "deleteClip"; clipId: string }
  | { type: "reorder"; clipId: string; toIndex: number }
  | { type: "deleteSourceRange"; start: number; end: number }
  | { type: "deleteWords"; wordIds: string[] }
  | { type: "restoreWords"; wordIds: string[] }
  | { type: "applySilenceCuts"; ranges: Array<{ start: number; end: number }> }
  | { type: "setCaptionStyle"; patch: Partial<CaptionStyle> }
  | { type: "setTitle"; title: string }
  | { type: "setExportPreset"; preset: ExportPresetId }
  | { type: "addHighlight"; highlight: HighlightClip }
  | { type: "removeHighlight"; id: string }
  | { type: "replaceClips"; clips: TimelineClip[] }
  | { type: "setTranscript"; transcript: Transcript }
  | { type: "setMedia"; proxyPath: string | null; duration: number; fps: number; width: number; height: number };

export interface StyleEvent {
  at: string;
  kind: "edit" | "accept" | "reject" | "modify" | "export";
  commandType?: string;
  detail?: Record<string, unknown>;
}

export interface StyleProfile {
  version: 1;
  events: StyleEvent[];
  clipDurations: number[];
  captionColors: string[];
  captionSizes: number[];
  karaokeVotes: number;
  silenceThresholds: number[];
  exportPresets: Record<string, number>;
  removedPhrases: string[];
  introPaths: string[];
  outroPaths: string[];
  examples: Array<{ instruction: string; summary: string }>;
}

export const DEFAULT_CAPTION_STYLE: CaptionStyle = {
  fontFamily: "Arial",
  fontSize: 48,
  color: "#FFFFFF",
  highlightColor: "#FFE14A",
  position: "bottom",
  karaoke: true,
  outline: true,
};

export function newId(prefix = "id"): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
}

export function createProject(partial: Partial<Project> & Pick<Project, "sourcePath" | "duration">): Project {
  const duration = partial.duration;
  return {
    id: partial.id ?? newId("proj"),
    title: partial.title ?? "Sunday service",
    sourcePath: partial.sourcePath,
    proxyPath: partial.proxyPath ?? null,
    duration,
    fps: partial.fps ?? 30,
    width: partial.width ?? 1920,
    height: partial.height ?? 1080,
    clips: partial.clips ?? [{ id: newId("clip"), sourceIn: 0, sourceOut: duration }],
    transcript: partial.transcript ?? null,
    captionStyle: partial.captionStyle ?? { ...DEFAULT_CAPTION_STYLE },
    highlights: partial.highlights ?? [],
    exportPreset: partial.exportPreset ?? "youtube-1080p",
    introPath: partial.introPath ?? null,
    outroPath: partial.outroPath ?? null,
  };
}

export function emptyStyleProfile(): StyleProfile {
  return {
    version: 1,
    events: [],
    clipDurations: [],
    captionColors: [],
    captionSizes: [],
    karaokeVotes: 0,
    silenceThresholds: [],
    exportPresets: {},
    removedPhrases: [],
    introPaths: [],
    outroPaths: [],
    examples: [],
  };
}
