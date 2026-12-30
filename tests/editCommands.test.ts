import { describe, expect, it } from "vitest";
import { EditHistory, applyCommand, timelineDuration } from "../src/shared/editCommands";
import { createProject, type Transcript } from "../src/shared/types";

function sampleTranscript(): Transcript {
  return {
    language: "en",
    segments: [
      {
        id: "seg1",
        start: 0,
        end: 4,
        text: "grace and peace",
        language: "en",
        words: [
          { id: "w1", text: "grace", start: 0.2, end: 0.8, language: "en" },
          { id: "w2", text: "and", start: 0.9, end: 1.2, language: "en" },
          { id: "w3", text: "peace", start: 1.3, end: 2.0, language: "en" },
        ],
      },
    ],
  };
}

describe("edit command API", () => {
  it("trims a clip", () => {
    const project = createProject({ sourcePath: "service.mkv", duration: 100 });
    const next = applyCommand(project, {
      type: "trim",
      clipId: project.clips[0].id,
      sourceIn: 10,
      sourceOut: 40,
    });
    expect(next.clips[0].sourceIn).toBe(10);
    expect(next.clips[0].sourceOut).toBe(40);
    expect(timelineDuration(next)).toBe(30);
  });

  it("splits a clip and can reorder the pieces", () => {
    const project = createProject({ sourcePath: "service.mkv", duration: 100 });
    const split = applyCommand(project, {
      type: "split",
      clipId: project.clips[0].id,
      atSourceTime: 25,
    });
    expect(split.clips).toHaveLength(2);
    expect(split.clips[0].sourceOut).toBe(25);
    expect(split.clips[1].sourceIn).toBe(25);
    const reordered = applyCommand(split, {
      type: "reorder",
      clipId: split.clips[1].id,
      toIndex: 0,
    });
    expect(reordered.clips[0].sourceIn).toBe(25);
  });

  it("deletes transcript words and cuts the matching source range", () => {
    const project = createProject({
      sourcePath: "service.mkv",
      duration: 10,
      transcript: sampleTranscript(),
    });
    const next = applyCommand(project, { type: "deleteWords", wordIds: ["w2"] });
    expect(next.transcript?.segments[0].words.find((word) => word.id === "w2")?.deleted).toBe(true);
    expect(next.clips.length).toBeGreaterThan(1);
    expect(timelineDuration(next)).toBeLessThan(10);
    expect(timelineDuration(next)).toBeGreaterThan(9);
  });

  it("removes silence ranges", () => {
    const project = createProject({ sourcePath: "service.mkv", duration: 30 });
    const next = applyCommand(project, {
      type: "applySilenceCuts",
      ranges: [
        { start: 5, end: 8 },
        { start: 20, end: 23 },
      ],
    });
    expect(timelineDuration(next)).toBeCloseTo(24, 5);
  });

  it("undoes and redoes commands", () => {
    const project = createProject({ sourcePath: "service.mkv", duration: 50 });
    const history = new EditHistory(project);
    history.apply({ type: "setTitle", title: "Sunday sermon" });
    expect(history.present.title).toBe("Sunday sermon");
    history.undo();
    expect(history.present.title).toBe("Sunday service");
    history.redo();
    expect(history.present.title).toBe("Sunday sermon");
  });

  it("rejects an empty title and an out-of-range trim", () => {
    const project = createProject({ sourcePath: "service.mkv", duration: 20 });
    expect(() => applyCommand(project, { type: "setTitle", title: "  " })).toThrow(/empty/i);
    expect(() =>
      applyCommand(project, { type: "trim", clipId: project.clips[0].id, sourceIn: 5, sourceOut: 5 }),
    ).toThrow(/after/i);
  });
});
