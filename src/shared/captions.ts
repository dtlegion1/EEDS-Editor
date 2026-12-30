import type { CaptionStyle, Project, Transcript, Word } from "./types";

function assColor(hex: string): string {
  const clean = hex.replace("#", "").padEnd(6, "0");
  const r = clean.slice(0, 2);
  const g = clean.slice(2, 4);
  const b = clean.slice(4, 6);
  return `&H00${b}${g}${r}`.toUpperCase();
}

function assTime(seconds: number): string {
  const clamped = Math.max(0, seconds);
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  const s = Math.floor(clamped % 60);
  const cs = Math.round((clamped - Math.floor(clamped)) * 100);
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

function srtTime(seconds: number): string {
  const clamped = Math.max(0, seconds);
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  const s = Math.floor(clamped % 60);
  const ms = Math.round((clamped - Math.floor(clamped)) * 1000);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

function alignment(position: CaptionStyle["position"]): number {
  if (position === "top") return 8;
  if (position === "middle") return 5;
  return 2;
}

/** Map source time onto the edited timeline. Returns null when the time was cut. */
export function sourceToTimeline(project: Project, sourceTime: number): number | null {
  let cursor = 0;
  for (const clip of project.clips) {
    if (sourceTime >= clip.sourceIn && sourceTime <= clip.sourceOut) {
      return cursor + (sourceTime - clip.sourceIn);
    }
    cursor += clip.sourceOut - clip.sourceIn;
  }
  return null;
}

function keptWords(project: Project): Word[] {
  if (!project.transcript) return [];
  return project.transcript.segments.flatMap((segment) =>
    segment.words.filter((word) => !word.deleted && sourceToTimeline(project, word.start) != null),
  );
}

export function buildAss(project: Project, style: CaptionStyle = project.captionStyle): string {
  const words = keptWords(project);
  const primary = assColor(style.color);
  const highlight = assColor(style.highlightColor);
  const outline = style.outline ? 3 : 0;
  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,${style.fontFamily},${style.fontSize},${primary},${highlight},&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,${outline},0,${alignment(style.position)},60,60,50,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const lines: string[] = [];
  const groups = groupWords(words, 8);
  for (const group of groups) {
    const start = sourceToTimeline(project, group[0].start);
    const end = sourceToTimeline(project, group[group.length - 1].end);
    if (start == null || end == null || end <= start) continue;
    const text = style.karaoke
      ? group
          .map((word) => {
            const dur = Math.max(1, Math.round((word.end - word.start) * 100));
            return `{\\k${dur}}${escapeAss(word.text)}`;
          })
          .join(" ")
      : group.map((word) => escapeAss(word.text)).join(" ");
    lines.push(`Dialogue: 0,${assTime(start)},${assTime(end)},Default,,0,0,0,,${text}`);
  }
  return header + lines.join("\n") + "\n";
}

function escapeAss(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\{/g, "\\{").replace(/\}/g, "\\}");
}

function groupWords(words: Word[], maxWords: number): Word[][] {
  const groups: Word[][] = [];
  let current: Word[] = [];
  for (const word of words) {
    const prev = current[current.length - 1];
    if (current.length >= maxWords || (prev && word.start - prev.end > 0.8)) {
      if (current.length) groups.push(current);
      current = [];
    }
    current.push(word);
  }
  if (current.length) groups.push(current);
  return groups;
}

export function buildSrt(transcript: Transcript, project?: Project): string {
  const blocks: string[] = [];
  let index = 1;
  for (const segment of transcript.segments) {
    const words = segment.words.filter((word) => !word.deleted);
    if (!words.length) continue;
    let start = words[0].start;
    let end = words[words.length - 1].end;
    if (project) {
      const mappedStart = sourceToTimeline(project, start);
      const mappedEnd = sourceToTimeline(project, end);
      if (mappedStart == null || mappedEnd == null) continue;
      start = mappedStart;
      end = mappedEnd;
    }
    const text = words.map((word) => word.text).join(" ");
    const lang = segment.language !== "und" ? `[${segment.language}] ` : "";
    blocks.push(`${index}\n${srtTime(start)} --> ${srtTime(end)}\n${lang}${text}\n`);
    index += 1;
  }
  return blocks.join("\n");
}
