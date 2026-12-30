import {
  type EditCommand,
  type Project,
  type TimelineClip,
  type Transcript,
  type Word,
  newId,
} from "./types";

export class EditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EditError";
  }
}

function cloneProject(project: Project): Project {
  return structuredClone(project);
}

function clipDuration(clip: TimelineClip): number {
  return Math.max(0, clip.sourceOut - clip.sourceIn);
}

export function timelineDuration(project: Project): number {
  return project.clips.reduce((sum, clip) => sum + clipDuration(clip), 0);
}

export function findClip(project: Project, clipId: string): TimelineClip {
  const clip = project.clips.find((item) => item.id === clipId);
  if (!clip) throw new EditError(`Unknown clip ${clipId}`);
  return clip;
}

function assertRange(start: number, end: number, duration: number): void {
  if (!Number.isFinite(start) || !Number.isFinite(end)) {
    throw new EditError("Range times must be finite numbers");
  }
  if (end <= start) throw new EditError("Range end must be after start");
  if (start < -0.001 || end > duration + 0.05) {
    throw new EditError("Range is outside the source duration");
  }
}

/** Remove a source-time range from every timeline clip, splitting clips when needed. */
export function subtractRange(clips: TimelineClip[], start: number, end: number): TimelineClip[] {
  const next: TimelineClip[] = [];
  for (const clip of clips) {
    if (end <= clip.sourceIn || start >= clip.sourceOut) {
      next.push(clip);
      continue;
    }
    if (start > clip.sourceIn + 0.01) {
      next.push({
        id: newId("clip"),
        sourceIn: clip.sourceIn,
        sourceOut: Math.min(start, clip.sourceOut),
        label: clip.label,
      });
    }
    if (end < clip.sourceOut - 0.01) {
      next.push({
        id: newId("clip"),
        sourceIn: Math.max(end, clip.sourceIn),
        sourceOut: clip.sourceOut,
        label: clip.label,
      });
    }
  }
  return next.filter((clip) => clipDuration(clip) > 0.02);
}

function mergeRanges(ranges: Array<{ start: number; end: number }>): Array<{ start: number; end: number }> {
  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  const merged: Array<{ start: number; end: number }> = [];
  for (const range of sorted) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end + 0.02) {
      last.end = Math.max(last.end, range.end);
    } else {
      merged.push({ ...range });
    }
  }
  return merged;
}

function allWords(transcript: Transcript | null): Word[] {
  if (!transcript) return [];
  return transcript.segments.flatMap((segment) => segment.words);
}

function markWords(transcript: Transcript, wordIds: Set<string>, deleted: boolean): Transcript {
  return {
    ...transcript,
    segments: transcript.segments.map((segment) => {
      const words = segment.words.map((word) =>
        wordIds.has(word.id) ? { ...word, deleted } : word,
      );
      const text = words.filter((word) => !word.deleted).map((word) => word.text).join(" ");
      return { ...segment, words, text };
    }),
  };
}

function rangesForWords(transcript: Transcript, wordIds: string[]): Array<{ start: number; end: number }> {
  const wanted = new Set(wordIds);
  const ranges: Array<{ start: number; end: number }> = [];
  for (const word of allWords(transcript)) {
    if (wanted.has(word.id)) ranges.push({ start: word.start, end: word.end });
  }
  if (ranges.length !== wanted.size) {
    const found = new Set(allWords(transcript).map((word) => word.id));
    const missing = wordIds.filter((id) => !found.has(id));
    if (missing.length) throw new EditError(`Unknown word ids: ${missing.join(", ")}`);
  }
  return mergeRanges(ranges);
}

export function applyCommand(project: Project, command: EditCommand): Project {
  const next = cloneProject(project);

  switch (command.type) {
    case "trim": {
      const clip = findClip(next, command.clipId);
      const sourceIn = command.sourceIn ?? clip.sourceIn;
      const sourceOut = command.sourceOut ?? clip.sourceOut;
      if (sourceOut <= sourceIn) throw new EditError("Trim out must be after trim in");
      if (sourceIn < 0 || sourceOut > next.duration + 0.05) {
        throw new EditError("Trim is outside the source");
      }
      clip.sourceIn = sourceIn;
      clip.sourceOut = sourceOut;
      return next;
    }
    case "split": {
      const index = next.clips.findIndex((clip) => clip.id === command.clipId);
      if (index < 0) throw new EditError(`Unknown clip ${command.clipId}`);
      const clip = next.clips[index];
      if (command.atSourceTime <= clip.sourceIn + 0.02 || command.atSourceTime >= clip.sourceOut - 0.02) {
        throw new EditError("Split point must fall inside the clip");
      }
      const left: TimelineClip = { ...clip, sourceOut: command.atSourceTime };
      const right: TimelineClip = {
        id: newId("clip"),
        sourceIn: command.atSourceTime,
        sourceOut: clip.sourceOut,
        label: clip.label,
      };
      next.clips.splice(index, 1, left, right);
      return next;
    }
    case "deleteClip": {
      const before = next.clips.length;
      next.clips = next.clips.filter((clip) => clip.id !== command.clipId);
      if (next.clips.length === before) throw new EditError(`Unknown clip ${command.clipId}`);
      if (next.clips.length === 0) throw new EditError("Cannot delete the last remaining clip");
      return next;
    }
    case "reorder": {
      const index = next.clips.findIndex((clip) => clip.id === command.clipId);
      if (index < 0) throw new EditError(`Unknown clip ${command.clipId}`);
      if (command.toIndex < 0 || command.toIndex >= next.clips.length) {
        throw new EditError("Reorder index is out of range");
      }
      const [clip] = next.clips.splice(index, 1);
      next.clips.splice(command.toIndex, 0, clip);
      return next;
    }
    case "deleteSourceRange": {
      assertRange(command.start, command.end, next.duration);
      next.clips = subtractRange(next.clips, command.start, command.end);
      if (next.clips.length === 0) throw new EditError("Cut would remove the entire timeline");
      if (next.transcript) {
        const ids = allWords(next.transcript)
          .filter((word) => word.start >= command.start - 0.01 && word.end <= command.end + 0.01)
          .map((word) => word.id);
        next.transcript = markWords(next.transcript, new Set(ids), true);
      }
      return next;
    }
    case "deleteWords": {
      if (!next.transcript) throw new EditError("No transcript loaded");
      if (command.wordIds.length === 0) throw new EditError("No words selected");
      const ranges = rangesForWords(next.transcript, command.wordIds);
      for (const range of ranges) {
        next.clips = subtractRange(next.clips, range.start, range.end);
      }
      if (next.clips.length === 0) throw new EditError("Deleting those words would remove the entire timeline");
      next.transcript = markWords(next.transcript, new Set(command.wordIds), true);
      return next;
    }
    case "restoreWords": {
      if (!next.transcript) throw new EditError("No transcript loaded");
      next.transcript = markWords(next.transcript, new Set(command.wordIds), false);
      return next;
    }
    case "applySilenceCuts": {
      const ranges = mergeRanges(command.ranges);
      for (const range of ranges) {
        assertRange(range.start, range.end, next.duration);
        next.clips = subtractRange(next.clips, range.start, range.end);
      }
      if (next.clips.length === 0) throw new EditError("Silence removal would remove the entire timeline");
      return next;
    }
    case "setCaptionStyle": {
      next.captionStyle = { ...next.captionStyle, ...command.patch };
      return next;
    }
    case "setTitle": {
      const title = command.title.trim();
      if (!title) throw new EditError("Title cannot be empty");
      next.title = title;
      return next;
    }
    case "setExportPreset": {
      next.exportPreset = command.preset;
      return next;
    }
    case "addHighlight": {
      assertRange(command.highlight.start, command.highlight.end, next.duration);
      next.highlights = [...next.highlights.filter((item) => item.id !== command.highlight.id), command.highlight];
      return next;
    }
    case "removeHighlight": {
      next.highlights = next.highlights.filter((item) => item.id !== command.id);
      return next;
    }
    case "replaceClips": {
      if (command.clips.length === 0) throw new EditError("Timeline cannot be empty");
      for (const clip of command.clips) {
        if (clip.sourceOut <= clip.sourceIn) throw new EditError("Clip out must be after clip in");
      }
      next.clips = command.clips.map((clip) => ({ ...clip }));
      return next;
    }
    case "setTranscript": {
      next.transcript = command.transcript;
      return next;
    }
    case "setMedia": {
      next.proxyPath = command.proxyPath;
      next.duration = command.duration;
      next.fps = command.fps;
      next.width = command.width;
      next.height = command.height;
      return next;
    }
    default: {
      const exhaustive: never = command;
      throw new EditError(`Unknown command ${(exhaustive as EditCommand).type}`);
    }
  }
}

export class EditHistory {
  private past: Project[] = [];
  private future: Project[] = [];
  constructor(public present: Project) {}

  apply(command: EditCommand): Project {
    const next = applyCommand(this.present, command);
    this.past.push(this.present);
    this.present = next;
    this.future = [];
    return this.present;
  }

  undo(): Project {
    const previous = this.past.pop();
    if (!previous) return this.present;
    this.future.push(this.present);
    this.present = previous;
    return this.present;
  }

  redo(): Project {
    const next = this.future.pop();
    if (!next) return this.present;
    this.past.push(this.present);
    this.present = next;
    return this.present;
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }
}

export const EDIT_TOOL_SCHEMAS = [
  { name: "trim", description: "Trim a timeline clip", args: ["clipId", "sourceIn", "sourceOut"] },
  { name: "split", description: "Split a clip at a source time", args: ["clipId", "atSourceTime"] },
  { name: "deleteClip", description: "Delete a timeline clip", args: ["clipId"] },
  { name: "reorder", description: "Move a clip to a new index", args: ["clipId", "toIndex"] },
  { name: "deleteSourceRange", description: "Cut a source time range out of the timeline", args: ["start", "end"] },
  { name: "deleteWords", description: "Delete transcript words and the matching video", args: ["wordIds"] },
  { name: "applySilenceCuts", description: "Remove silent ranges", args: ["ranges"] },
  { name: "setCaptionStyle", description: "Change caption font, size, color, position, karaoke", args: ["patch"] },
  { name: "setTitle", description: "Set the project title", args: ["title"] },
  { name: "setExportPreset", description: "Choose an export preset", args: ["preset"] },
  { name: "addHighlight", description: "Add a highlight clip", args: ["highlight"] },
] as const;
