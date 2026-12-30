import { describe, expect, it } from "vitest";
import {
  buildExportArgs,
  buildLosslessTrimArgs,
  buildProxyArgs,
  chooseEncoder,
  parseSilenceLog,
  verticalCropFilter,
} from "../src/shared/ffmpeg";
import { buildAss, buildSrt } from "../src/shared/captions";
import { createProject } from "../src/shared/types";
import { recordingFolderFromIni } from "../src/shared/obsPaths";
import { planFromInstruction } from "../src/shared/assistantFallback";
import { emptyStyleProfile } from "../src/shared/types";

describe("encoder selection", () => {
  it("prefers NVENC, then QSV, then AMF, then libx264", () => {
    expect(chooseEncoder(" V..... h264_nvenc\n V..... libx264").video).toBe("h264_nvenc");
    expect(chooseEncoder(" V..... h264_qsv\n V..... libx264").video).toBe("h264_qsv");
    expect(chooseEncoder(" V..... h264_amf").video).toBe("h264_amf");
    expect(chooseEncoder(" V..... libx264").video).toBe("libx264");
    expect(chooseEncoder(" V..... libx264").hardware).toBe(false);
  });
});

describe("ffmpeg command generation", () => {
  it("builds a fast proxy command", () => {
    const args = buildProxyArgs("in.mkv", "proxy.mp4", { video: "libx264", hardware: false });
    expect(args).toContain("scale=1280:-2");
    expect(args).toContain("libx264");
    expect(args.at(-1)).toBe("proxy.mp4");
  });

  it("builds a stream-copy trim", () => {
    const args = buildLosslessTrimArgs("in.mkv", "cut.mkv", 12.5, 40);
    expect(args).toContain("-c");
    expect(args).toContain("copy");
    expect(args.join(" ")).toContain("-ss 00:00:12.500");
  });

  it("builds a vertical export with crop and burned captions", () => {
    const args = buildExportArgs({
      input: "service.mkv",
      output: "reel.mp4",
      clips: [{ id: "c1", sourceIn: 10, sourceOut: 70 }],
      encoder: { video: "h264_nvenc", hardware: true },
      preset: "instagram-reel",
      assPath: "C:/tmp/caps.ass",
      cropX: 400,
      sourceWidth: 1920,
      sourceHeight: 1080,
    });
    const joined = args.join(" ");
    expect(joined).toContain("h264_nvenc");
    expect(joined).toContain("crop=");
    expect(joined).toContain("ass=");
    expect(joined).toContain("concat=n=1");
  });

  it("falls back to software encoding arguments", () => {
    const args = buildExportArgs({
      input: "service.mkv",
      output: "yt.mp4",
      clips: [
        { id: "c1", sourceIn: 0, sourceOut: 5 },
        { id: "c2", sourceIn: 10, sourceOut: 12 },
      ],
      encoder: { video: "libx264", hardware: false },
      preset: "youtube-1080p",
      sourceWidth: 1920,
      sourceHeight: 1080,
    });
    expect(args.join(" ")).toContain("libx264");
    expect(args.join(" ")).toContain("concat=n=2");
  });

  it("exports sermon audio as mp3", () => {
    const args = buildExportArgs({
      input: "service.mkv",
      output: "sermon.mp3",
      clips: [{ id: "c1", sourceIn: 100, sourceOut: 200 }],
      encoder: { video: "libx264", hardware: false },
      preset: "sermon-mp3",
      sourceWidth: 1920,
      sourceHeight: 1080,
    });
    expect(args).toContain("libmp3lame");
  });

  it("centers a 9:16 crop inside 1080p", () => {
    expect(verticalCropFilter(1920, 1080)).toBe("crop=608:1080:656:0,scale=1080:1920");
    expect(verticalCropFilter(1920, 1080, 100)).toContain(":100:0");
  });

  it("parses silencedetect output", () => {
    const log = "silence_start: 1.5\nsilence_end: 4.0 | silence_duration: 2.5\n";
    expect(parseSilenceLog(log)).toEqual([{ start: 1.5, end: 4 }]);
  });
});

describe("captions and OBS paths", () => {
  it("writes karaoke ASS and SRT", () => {
    const project = createProject({
      sourcePath: "service.mkv",
      duration: 5,
      transcript: {
        language: "fr",
        segments: [
          {
            id: "s",
            start: 0,
            end: 2,
            text: "Bonjour famille",
            language: "fr",
            words: [
              { id: "a", text: "Bonjour", start: 0.1, end: 0.6, language: "fr" },
              { id: "b", text: "famille", start: 0.7, end: 1.4, language: "fr" },
            ],
          },
        ],
      },
    });
    const ass = buildAss(project);
    expect(ass).toContain("{\\k");
    expect(ass).toContain("Bonjour");
    const srt = buildSrt(project.transcript!, project);
    expect(srt).toContain("-->");
    expect(srt).toContain("[fr]");
  });

  it("reads the OBS recording folder from basic.ini", () => {
    const ini = "[Output]\nMode=Simple\n[SimpleOutput]\nFilePath=D:\\\\Services\n[AdvOut]\nRecFilePath=E:\\\\Other\n";
    expect(recordingFolderFromIni(ini)).toBe("D:\\\\Services");
  });
});

describe("assistant fallback", () => {
  it("plans silence removal and caption color without a model", () => {
    const project = createProject({ sourcePath: "service.mkv", duration: 100 });
    const silence = planFromInstruction("remove silences longer than 2 seconds", project, emptyStyleProfile());
    expect(silence.needsMediaJob).toBe("silence");
    expect(silence.jobArgs?.minDuration).toBe(2);
    const captions = planFromInstruction("make the captions yellow", project, emptyStyleProfile());
    expect(captions.commands[0]).toMatchObject({ type: "setCaptionStyle" });
  });
});
