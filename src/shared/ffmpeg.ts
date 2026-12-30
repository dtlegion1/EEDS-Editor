import type { CaptionStyle, ExportPresetId, Project, TimelineClip } from "./types";

export type EncoderName = "h264_nvenc" | "h264_qsv" | "h264_amf" | "libx264";

export interface EncoderChoice {
  video: EncoderName;
  hardware: boolean;
}

const HARDWARE_ORDER: EncoderName[] = ["h264_nvenc", "h264_qsv", "h264_amf"];

/** Pick a hardware H.264 encoder when ffmpeg reports one, otherwise libx264. */
export function chooseEncoder(encoderList: string): EncoderChoice {
  const available = new Set(
    encoderList
      .split(/\r?\n/)
      .map((line) => line.trim().split(/\s+/)[1])
      .filter(Boolean),
  );
  for (const name of HARDWARE_ORDER) {
    if (available.has(name)) return { video: name, hardware: true };
  }
  return { video: "libx264", hardware: false };
}

export function videoEncodeArgs(encoder: EncoderChoice, crfOrCq = 23): string[] {
  if (encoder.video === "libx264") {
    return ["-c:v", "libx264", "-preset", "veryfast", "-crf", String(crfOrCq), "-pix_fmt", "yuv420p"];
  }
  if (encoder.video === "h264_nvenc") {
    return ["-c:v", "h264_nvenc", "-preset", "p4", "-cq", String(crfOrCq), "-pix_fmt", "yuv420p"];
  }
  if (encoder.video === "h264_qsv") {
    return ["-c:v", "h264_qsv", "-global_quality", String(crfOrCq), "-pix_fmt", "nv12"];
  }
  return ["-c:v", "h264_amf", "-quality", "balanced", "-rc", "cqp", "-qp_i", String(crfOrCq), "-qp_p", String(crfOrCq)];
}

export function buildProxyArgs(input: string, output: string, encoder: EncoderChoice): string[] {
  return [
    "-y",
    "-i", input,
    "-vf", "scale=1280:-2",
    ...videoEncodeArgs(encoder, 28),
    "-c:a", "aac",
    "-b:a", "128k",
    "-movflags", "+faststart",
    output,
  ];
}

export function buildProbeArgs(input: string): string[] {
  return ["-v", "error", "-show_format", "-show_streams", "-of", "json", input];
}

/** Fast stream-copy trim. Cuts land on keyframes, same idea as lossless editors. */
export function buildLosslessTrimArgs(input: string, output: string, start: number, end: number): string[] {
  return [
    "-y",
    "-ss", formatTime(start),
    "-to", formatTime(end),
    "-i", input,
    "-c", "copy",
    "-avoid_negative_ts", "make_zero",
    output,
  ];
}

export function formatTime(seconds: number): string {
  const clamped = Math.max(0, seconds);
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  const s = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${s.toFixed(3).padStart(6, "0")}`;
}

function escapeFilterPath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");
}

export interface ExportOptions {
  input: string;
  output: string;
  clips: TimelineClip[];
  encoder: EncoderChoice;
  preset: ExportPresetId;
  assPath?: string | null;
  cropX?: number | null;
  sourceWidth: number;
  sourceHeight: number;
  audioOnly?: boolean;
}

export function presetSize(preset: ExportPresetId): { width: number; height: number; vertical: boolean } {
  if (preset === "instagram-reel" || preset === "shorts-vertical") {
    return { width: 1080, height: 1920, vertical: true };
  }
  if (preset === "facebook") return { width: 1280, height: 720, vertical: false };
  return { width: 1920, height: 1080, vertical: false };
}

export function verticalCropFilter(sourceWidth: number, sourceHeight: number, cropX?: number | null): string {
  const cropW = Math.round(sourceHeight * 9 / 16);
  const maxX = Math.max(0, sourceWidth - cropW);
  const x = cropX == null ? Math.round(maxX / 2) : Math.max(0, Math.min(maxX, Math.round(cropX)));
  return `crop=${cropW}:${sourceHeight}:${x}:0,scale=1080:1920`;
}

export function buildExportArgs(options: ExportOptions): string[] {
  if (options.preset === "sermon-mp3" || options.audioOnly) {
    return buildAudioExportArgs(options.input, options.output, options.clips);
  }

  const size = presetSize(options.preset);
  const filters: string[] = [];
  const labels: string[] = [];

  options.clips.forEach((clip, index) => {
    const v = `v${index}`;
    const a = `a${index}`;
    filters.push(
      `[0:v]trim=start=${clip.sourceIn.toFixed(3)}:end=${clip.sourceOut.toFixed(3)},setpts=PTS-STARTPTS[${v}]`,
    );
    filters.push(
      `[0:a]atrim=start=${clip.sourceIn.toFixed(3)}:end=${clip.sourceOut.toFixed(3)},asetpts=PTS-STARTPTS[${a}]`,
    );
    labels.push(`[${v}][${a}]`);
  });

  filters.push(`${labels.join("")}concat=n=${options.clips.length}:v=1:a=1[vcat][acat]`);

  let videoLabel = "vcat";
  if (size.vertical) {
    filters.push(`[vcat]${verticalCropFilter(options.sourceWidth, options.sourceHeight, options.cropX)}[vcrop]`);
    videoLabel = "vcrop";
  } else if (size.width !== 1920 || size.height !== 1080) {
    filters.push(`[vcat]scale=${size.width}:${size.height}[vscale]`);
    videoLabel = "vscale";
  }

  if (options.assPath) {
    filters.push(`[${videoLabel}]ass='${escapeFilterPath(options.assPath)}'[vout]`);
    videoLabel = "vout";
  }

  return [
    "-y",
    "-i", options.input,
    "-filter_complex", filters.join(";"),
    "-map", `[${videoLabel}]`,
    "-map", "[acat]",
    ...videoEncodeArgs(options.encoder, options.preset === "facebook" ? 26 : 22),
    "-c:a", "aac",
    "-b:a", "160k",
    "-movflags", "+faststart",
    options.output,
  ];
}

export function buildAudioExportArgs(input: string, output: string, clips: TimelineClip[]): string[] {
  const filters: string[] = [];
  const labels: string[] = [];
  clips.forEach((clip, index) => {
    const a = `a${index}`;
    filters.push(
      `[0:a]atrim=start=${clip.sourceIn.toFixed(3)}:end=${clip.sourceOut.toFixed(3)},asetpts=PTS-STARTPTS[${a}]`,
    );
    labels.push(`[${a}]`);
  });
  filters.push(`${labels.join("")}concat=n=${clips.length}:v=0:a=1[aout]`);
  return [
    "-y",
    "-i", input,
    "-filter_complex", filters.join(";"),
    "-map", "[aout]",
    "-c:a", "libmp3lame",
    "-q:a", "4",
    output,
  ];
}

export function buildSilenceDetectArgs(input: string, noiseDb = -35, minDuration = 2): string[] {
  return [
    "-i", input,
    "-af", `silencedetect=noise=${noiseDb}dB:d=${minDuration}`,
    "-f", "null",
    "-",
  ];
}

export function parseSilenceLog(log: string): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = [];
  let pending: number | null = null;
  for (const line of log.split(/\r?\n/)) {
    const start = line.match(/silence_start:\s*([0-9.]+)/);
    const end = line.match(/silence_end:\s*([0-9.]+)/);
    if (start) pending = Number(start[1]);
    if (end && pending != null) {
      ranges.push({ start: pending, end: Number(end[1]) });
      pending = null;
    }
  }
  return ranges;
}

export function projectExportArgs(
  project: Project,
  output: string,
  encoder: EncoderChoice,
  assPath?: string | null,
  cropX?: number | null,
): string[] {
  return buildExportArgs({
    input: project.sourcePath,
    output,
    clips: project.clips,
    encoder,
    preset: project.exportPreset,
    assPath,
    cropX,
    sourceWidth: project.width,
    sourceHeight: project.height,
  });
}

export type { CaptionStyle };
