import { useEffect, useMemo, useRef, useState } from "react";
import { planFromInstruction, highlightsToCommands, type AssistantPlan } from "../shared/assistantFallback";
import { EditHistory, timelineDuration } from "../shared/editCommands";
import { t, UI_LANGUAGES } from "../shared/i18n";
import { applyStyleToCaptions, recordStyleEvent, resetStyleProfile, styleDefaults, stylePromptBlock } from "../shared/styleProfile";
import {
  createProject,
  emptyStyleProfile,
  type CaptionStyle,
  type EditCommand,
  type ExportPresetId,
  type Project,
  type StyleProfile,
  type UiLanguage,
  type Word,
} from "../shared/types";

type Page = "editor" | "style" | "settings";

interface Settings {
  uiLanguage: UiLanguage;
  ollamaModel: string;
  whisperModel: string;
  obsFolder: string;
  operatorUrl: string;
  controllerUrl: string;
}

const DEFAULT_SETTINGS: Settings = {
  uiLanguage: "en",
  ollamaModel: "llama3.2:3b",
  whisperModel: "small",
  obsFolder: "",
  operatorUrl: "",
  controllerUrl: "http://127.0.0.1:8090",
};

function mediaUrl(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const withRoot = normalized.startsWith("/") ? normalized : `/${normalized}`;
  const encoded = withRoot.split("/").map(encodeURIComponent).join("/");
  return `eeds-media://local${encoded}`;
}

export function App() {
  const [page, setPage] = useState<Page>("editor");
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [style, setStyle] = useState<StyleProfile>(emptyStyleProfile());
  const [history, setHistory] = useState<EditHistory | null>(null);
  const [status, setStatus] = useState("");
  const [health, setHealth] = useState({ sidecarOk: false, ollamaOk: false, ffmpegOk: false });
  const [selectedClip, setSelectedClip] = useState<string | null>(null);
  const [selectedWords, setSelectedWords] = useState<string[]>([]);
  const [playhead, setPlayhead] = useState(0);
  const [chat, setChat] = useState<Array<{ role: "user" | "assistant"; text: string }>>([]);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState<AssistantPlan | null>(null);
  const [integrationStatus, setIntegrationStatus] = useState<string>("");
  const [usePycaps, setUsePycaps] = useState(false);
  const [, setRevision] = useState(0);
  const bump = () => setRevision((value) => value + 1);
  const videoRef = useRef<HTMLVideoElement>(null);
  const lang = settings.uiLanguage;
  const project = history?.present ?? null;

  useEffect(() => {
    void (async () => {
      const savedSettings = await window.eeds.invoke("store:get", "settings.json");
      const savedStyle = await window.eeds.invoke("store:get", "style.json");
      if (savedSettings) setSettings({ ...DEFAULT_SETTINGS, ...savedSettings });
      if (savedStyle) setStyle(savedStyle);
      setHealth(await window.eeds.invoke("app:status"));
      setStatus(t((savedSettings?.uiLanguage as UiLanguage) || "en", "statusReady"));
    })();
    return window.eeds.onProgress((event) => {
      if (event?.message) setStatus(String(event.message).trim());
    });
  }, []);

  const persistStyle = async (next: StyleProfile) => {
    setStyle(next);
    await window.eeds.invoke("store:set", { name: "style.json", value: next });
  };

  const apply = async (command: EditCommand, kind: StyleProfile["events"][number]["kind"] = "edit") => {
    if (!history) return;
    history.apply(command);
    bump();
    const nextStyle = recordStyleEvent(style, { at: new Date().toISOString(), kind, commandType: command.type }, command);
    await persistStyle(nextStyle);
  };

  const importPath = async (filePath: string) => {
    setStatus(t(lang, "proxyWorking"));
    const meta = await window.eeds.invoke("media:import", filePath);
    const created = createProject({
      sourcePath: filePath,
      proxyPath: meta.proxyPath,
      duration: meta.duration,
      fps: meta.fps,
      width: meta.width,
      height: meta.height,
      title: filePath.split(/[/\\]/).pop() || "Sunday service",
      captionStyle: applyStyleToCaptions(createProject({ sourcePath: filePath, duration: meta.duration }).captionStyle, style),
    });
    const next = new EditHistory(created);
    setHistory(next);
    setSelectedClip(created.clips[0].id);
    setStatus(t(lang, "imported"));
  };

  const words: Word[] = useMemo(() => {
    if (!project?.transcript) return [];
    return project.transcript.segments.flatMap((segment) => segment.words);
  }, [project]);

  const runPlan = async (plan: AssistantPlan) => {
    if (!history || !project) return;
    let commands = [...plan.commands];
    if (plan.needsMediaJob === "silence") {
      const result = await window.eeds.invoke("media:silence", {
        path: project.sourcePath,
        minDuration: Number(plan.jobArgs?.minDuration || 2),
      });
      commands = [...commands, { type: "applySilenceCuts", ranges: result.ranges || [] }];
    }
    if (plan.needsMediaJob === "highlights") {
      const result = await window.eeds.invoke("media:highlights", {
        path: project.sourcePath,
        transcript: project.transcript,
        count: plan.jobArgs?.count || 3,
        seconds: plan.jobArgs?.seconds || 60,
        aspect: plan.jobArgs?.aspect || "9:16",
      });
      setStatus(`Highlights via ${result.engine || "transcript"}`);
      commands = [...commands, ...highlightsToCommands(result.highlights || [])];
    }
    setPending({ ...plan, commands });
  };

  const sendChat = async () => {
    if (!draft.trim() || !project) return;
    const instruction = draft.trim();
    setDraft("");
    setChat((items) => [...items, { role: "user", text: instruction }]);
    let plan = planFromInstruction(instruction, project, style);
    if (health.ollamaOk) {
      try {
        const response = await window.eeds.invoke("assistant:chat", {
          model: settings.ollamaModel,
          messages: [
            {
              role: "system",
              content:
                "You edit church service videos. Reply with a short summary, then a JSON array of edit commands. " +
                "Allowed command types: trim, split, deleteClip, reorder, deleteSourceRange, deleteWords, applySilenceCuts, setCaptionStyle, setTitle, setExportPreset, addHighlight. " +
                "If a media job is required, say JOB silence or JOB highlights.\n" +
                stylePromptBlock(style),
            },
            { role: "user", content: instruction },
          ],
          tools: [],
        });
        const text = response?.message?.content || "";
        const jsonMatch = text.match(/\[[\s\S]*\]/);
        if (jsonMatch) {
          const commands = JSON.parse(jsonMatch[0]) as EditCommand[];
          plan = { summary: text.replace(jsonMatch[0], "").trim() || plan.summary, commands };
        } else if (/JOB silence/i.test(text)) {
          plan = { ...planFromInstruction("remove silences longer than 2 seconds", project, style), summary: text };
        } else if (/JOB highlights/i.test(text)) {
          plan = { ...planFromInstruction(instruction, project, style), summary: text };
        }
      } catch {
        // Keep the rule-based plan.
      }
    }
    setChat((items) => [...items, { role: "assistant", text: plan.summary }]);
    await runPlan(plan);
  };

  const confirmPlan = async () => {
    if (!pending || !history) return;
    for (const command of pending.commands) {
      try {
        history.apply(command);
      } catch (error) {
        setStatus(String(error));
      }
    }
    bump();
    const nextStyle = recordStyleEvent(style, {
      at: new Date().toISOString(),
      kind: "accept",
      detail: { instruction: chat.filter((item) => item.role === "user").at(-1)?.text, summary: pending.summary },
    });
    await persistStyle(nextStyle);
    setPending(null);
  };

  return (
    <div className="app">
      <header className="top">
        <div className="brand">EEDS <span>Editor</span></div>
        <button onClick={() => setPage("editor")}>{t(lang, "editor")}</button>
        <button onClick={() => setPage("style")}>{t(lang, "style")}</button>
        <button onClick={() => setPage("settings")}>{t(lang, "settings")}</button>
        <span className="spacer" />
        <select
          value={lang}
          onChange={(event) => {
            const uiLanguage = event.target.value as UiLanguage;
            const next = { ...settings, uiLanguage };
            setSettings(next);
            void window.eeds.invoke("store:set", { name: "settings.json", value: next });
          }}
        >
          {UI_LANGUAGES.map((item) => (
            <option key={item.id} value={item.id}>{item.label}</option>
          ))}
        </select>
        <button className="primary" onClick={async () => {
          const file = await window.eeds.invoke("dialog:openMedia");
          if (file) await importPath(file);
        }}>{t(lang, "importRecording")}</button>
        <button onClick={async () => {
          setStatus(t(lang, "pulling"));
          const latest = await window.eeds.invoke("obs:latest", settings.obsFolder || null);
          if (!latest?.recording?.path) {
            setStatus(`No recording found in ${latest?.folder || "OBS folder"}`);
            return;
          }
          await importPath(latest.recording.path);
        }}>{t(lang, "pullObs")}</button>
        <button disabled={!project} onClick={async () => {
          if (!project) return;
          setStatus(t(lang, "transcribing"));
          const transcript = await window.eeds.invoke("media:transcribe", { path: project.sourcePath, model: settings.whisperModel });
          history!.apply({ type: "setTranscript", transcript });
          bump();
          setStatus(t(lang, "statusReady"));
        }}>{t(lang, "transcribe")}</button>
        <button disabled={!history?.canUndo} onClick={() => { history?.undo(); bump(); }}>{t(lang, "undo")}</button>
        <button disabled={!history?.canRedo} onClick={() => { history?.redo(); bump(); }}>{t(lang, "redo")}</button>
        <button disabled={!project} onClick={async () => {
          if (!project) return;
          const ext = project.exportPreset === "sermon-mp3" ? "mp3" : "mp4";
          const output = await window.eeds.invoke("dialog:save", {
            defaultPath: `${project.title}.${ext}`,
            filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
          });
          if (!output) return;
          setStatus(t(lang, "exporting"));
          let cropX: number | null = null;
          if (project.exportPreset === "instagram-reel" || project.exportPreset === "shorts-vertical") {
            const framed = await window.eeds.invoke("media:reframe", {
              path: project.sourcePath,
              start: project.clips[0].sourceIn,
              end: project.clips[0].sourceOut,
              width: project.width,
              height: project.height,
            });
            cropX = framed.cropX;
          }
          await window.eeds.invoke("media:export", {
            project,
            output,
            burnCaptions: Boolean(project.transcript) && project.exportPreset !== "sermon-mp3",
            cropX,
            usePycaps,
          });
          const nextStyle = recordStyleEvent(style, {
            at: new Date().toISOString(),
            kind: "export",
            detail: { preset: project.exportPreset },
          });
          await persistStyle(nextStyle);
          setStatus(t(lang, "statusReady"));
        }}>{t(lang, "export")}</button>
      </header>

      {!health.sidecarOk && <div className="banner">{t(lang, "sidecarDown")}</div>}
      {!health.ollamaOk && <div className="banner">{t(lang, "ollamaDown")}</div>}

      {page === "editor" && (
        <div className="workspace">
          <aside className="panel">
            <h2>{t(lang, "transcript")}</h2>
            <div className="row" style={{ padding: "0 10px" }}>
              <button disabled={!selectedWords.length} onClick={() => apply({ type: "deleteWords", wordIds: selectedWords })}>
                {t(lang, "deleteSelected")}
              </button>
            </div>
            <div className="words">
              {!project?.transcript && <p className="muted">{t(lang, "noProject")}</p>}
              {project?.transcript?.segments.map((segment) => (
                <p key={segment.id}>
                  <span className="lang">{segment.language}</span>
                  {segment.words.map((word) => (
                    <span
                      key={word.id}
                      className={`word ${selectedWords.includes(word.id) ? "selected" : ""} ${word.deleted ? "deleted" : ""}`}
                      onClick={() => {
                        setSelectedWords((current) =>
                          current.includes(word.id) ? current.filter((id) => id !== word.id) : [...current, word.id],
                        );
                        if (videoRef.current) videoRef.current.currentTime = word.start;
                      }}
                    >
                      {word.text}{" "}
                    </span>
                  ))}
                </p>
              ))}
            </div>
          </aside>

          <section className="stage">
            {project?.proxyPath ? (
              <video
                ref={videoRef}
                src={mediaUrl(project.proxyPath)}
                controls
                onTimeUpdate={(event) => setPlayhead(event.currentTarget.currentTime)}
              />
            ) : (
              <div className="page muted">{t(lang, "noProject")}</div>
            )}
            <div className="timeline">
              <div className="row">
                <strong>{t(lang, "timeline")}</strong>
                <span className="muted">{project ? `${timelineDuration(project).toFixed(1)}s` : ""}</span>
                <button disabled={!project || !selectedClip} onClick={() => {
                  if (!project || !selectedClip) return;
                  apply({ type: "split", clipId: selectedClip, atSourceTime: playhead });
                }}>{t(lang, "split")}</button>
                <button disabled={!project} onClick={async () => {
                  if (!project || !history) return;
                  const result = await window.eeds.invoke("media:scenes", { path: project.sourcePath });
                  const cuts = (result.scenes || []).map((scene: { start: number }) => scene.start).filter((time: number) => time > 0.2);
                  for (const time of cuts) {
                    const clip = history.present.clips.find((item) => time > item.sourceIn + 0.05 && time < item.sourceOut - 0.05);
                    if (!clip) continue;
                    try { history.apply({ type: "split", clipId: clip.id, atSourceTime: time }); } catch { /* skip edge cuts */ }
                  }
                  bump();
                  setStatus(`Scene splits via ${result.engine || "none"}: ${cuts.length}`);
                }}>{t(lang, "detectScenes")}</button>
                <button disabled={!project || !selectedClip} onClick={() => selectedClip && apply({ type: "deleteClip", clipId: selectedClip })}>{t(lang, "deleteClip")}</button>
                <button disabled={!project || !selectedClip} onClick={() => {
                  if (!project || !selectedClip) return;
                  const index = project.clips.findIndex((clip) => clip.id === selectedClip);
                  if (index > 0) apply({ type: "reorder", clipId: selectedClip, toIndex: index - 1 });
                }}>{t(lang, "moveLeft")}</button>
                <button disabled={!project || !selectedClip} onClick={() => {
                  if (!project || !selectedClip) return;
                  const index = project.clips.findIndex((clip) => clip.id === selectedClip);
                  if (index >= 0 && index < project.clips.length - 1) apply({ type: "reorder", clipId: selectedClip, toIndex: index + 1 });
                }}>{t(lang, "moveRight")}</button>
              </div>
              <div className="clips">
                {project?.clips.map((clip, index) => (
                  <div key={clip.id} className={`clip ${selectedClip === clip.id ? "active" : ""}`} onClick={() => setSelectedClip(clip.id)}>
                    #{index + 1}
                    <small>{clip.sourceIn.toFixed(1)} – {clip.sourceOut.toFixed(1)}</small>
                    <div className="row">
                      <button onClick={(event) => {
                        event.stopPropagation();
                        apply({ type: "trim", clipId: clip.id, sourceIn: Math.min(clip.sourceOut - 0.1, clip.sourceIn + 0.5) });
                      }}>{t(lang, "trimIn")}</button>
                      <button onClick={(event) => {
                        event.stopPropagation();
                        apply({ type: "trim", clipId: clip.id, sourceOut: Math.max(clip.sourceIn + 0.1, clip.sourceOut - 0.5) });
                      }}>{t(lang, "trimOut")}</button>
                    </div>
                  </div>
                ))}
              </div>
              {project && <CaptionBar project={project} lang={lang} onPatch={(patch) => apply({ type: "setCaptionStyle", patch })} onSrt={async () => {
                const output = await window.eeds.invoke("dialog:save", { defaultPath: `${project.title}.srt`, filters: [{ name: "SRT", extensions: ["srt"] }] });
                if (output) await window.eeds.invoke("media:srt", { project, output });
              }} onPreset={(preset) => apply({ type: "setExportPreset", preset })} />}
              {project && project.highlights.length > 0 && (
                <div>
                  <strong>{t(lang, "highlights")}</strong>
                  {project.highlights.map((highlight) => (
                    <div className="row" key={highlight.id}>
                      <span>{highlight.title}: {highlight.start.toFixed(1)}–{highlight.end.toFixed(1)} ({highlight.aspect})</span>
                      <button onClick={() => apply({
                        type: "replaceClips",
                        clips: [{ id: highlight.id, sourceIn: highlight.start, sourceOut: highlight.end, label: highlight.title }],
                      })}>{highlight.aspect === "9:16" ? t(lang, "makeVertical") : t(lang, "makeWide")}</button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          <aside className="panel chat">
            <h2>{t(lang, "assistant")}</h2>
            <div className="messages">
              {chat.map((item, index) => <div key={index} className="bubble">{item.text}</div>)}
              {pending && (
                <div className="bubble">
                  <div>{t(lang, "confirmPlan")}</div>
                  <div className="muted">{pending.commands.map((command) => command.type).join(", ") || pending.summary}</div>
                  <div className="row">
                    <button className="primary" onClick={() => void confirmPlan()}>{t(lang, "apply")}</button>
                    <button onClick={async () => {
                      const nextStyle = recordStyleEvent(style, { at: new Date().toISOString(), kind: "reject", detail: { summary: pending.summary } });
                      await persistStyle(nextStyle);
                      setPending(null);
                    }}>{t(lang, "discard")}</button>
                  </div>
                </div>
              )}
            </div>
            <div className="composer">
              <textarea value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Find the 3 best 60-second moments…" />
              <button className="primary" disabled={!project} onClick={() => void sendChat()}>{t(lang, "send")}</button>
            </div>
          </aside>
        </div>
      )}

      {page === "style" && (
        <div className="page">
          <h1>{t(lang, "style")}</h1>
          {style.events.length === 0 && <p className="muted">{t(lang, "styleEmpty")}</p>}
          <div className="card">
            <pre>{stylePromptBlock(style)}</pre>
            <p className="muted">Defaults: {JSON.stringify(styleDefaults(style))}</p>
            <button onClick={async () => {
              const next = resetStyleProfile();
              await persistStyle(next);
            }}>{t(lang, "resetStyle")}</button>
          </div>
          <div className="card">
            {style.events.slice().reverse().slice(0, 40).map((event, index) => (
              <div key={index} className="muted">{event.at} · {event.kind} · {event.commandType || ""}</div>
            ))}
          </div>
        </div>
      )}

      {page === "settings" && (
        <div className="page">
          <h1>{t(lang, "settings")}</h1>
          <div className="card">
            <label className="row">{t(lang, "ollamaModel")}
              <input value={settings.ollamaModel} onChange={(event) => setSettings({ ...settings, ollamaModel: event.target.value })} />
            </label>
            <label className="row">{t(lang, "whisperModel")}
              <select value={settings.whisperModel} onChange={(event) => setSettings({ ...settings, whisperModel: event.target.value })}>
                <option value="tiny">tiny</option>
                <option value="base">base</option>
                <option value="small">small</option>
                <option value="medium">medium</option>
              </select>
            </label>
            <label className="row">{t(lang, "obsFolder")}
              <input style={{ minWidth: 320 }} value={settings.obsFolder} onChange={(event) => setSettings({ ...settings, obsFolder: event.target.value })} placeholder="Leave blank to read the OBS profile" />
            </label>
            <h3>{t(lang, "integrations")}</h3>
            <label className="row">EEDS-AI-Operator URL
              <input style={{ minWidth: 320 }} value={settings.operatorUrl} onChange={(event) => setSettings({ ...settings, operatorUrl: event.target.value })} placeholder="http://192.168.1.148:8710" />
            </label>
            <label className="row">EEDS OBS controller URL
              <input style={{ minWidth: 320 }} value={settings.controllerUrl} onChange={(event) => setSettings({ ...settings, controllerUrl: event.target.value })} />
            </label>
            <label className="row">
              <input type="checkbox" checked={usePycaps} onChange={(event) => setUsePycaps(event.target.checked)} />
              {t(lang, "animatedCaptions")}
            </label>
            <button className="primary" onClick={() => window.eeds.invoke("store:set", { name: "settings.json", value: settings })}>{t(lang, "save")}</button>
            <button onClick={async () => {
              await window.eeds.invoke("store:set", { name: "settings.json", value: settings });
              const result = await window.eeds.invoke("integrations:status");
              setIntegrationStatus(JSON.stringify(result, null, 2));
            }}>{t(lang, "checkIntegrations")}</button>
            {integrationStatus && <pre>{integrationStatus}</pre>}
          </div>
        </div>
      )}

      <footer className="status">
        <span>{status}</span>
        <span>FFmpeg {health.ffmpegOk ? "ready" : "missing"}</span>
        <span>Helper {health.sidecarOk ? "ready" : "offline"}</span>
        <span>Ollama {health.ollamaOk ? "ready" : "offline"}</span>
      </footer>
    </div>
  );
}

function CaptionBar(props: {
  project: Project;
  lang: UiLanguage;
  onPatch: (patch: Partial<CaptionStyle>) => void;
  onSrt: () => void;
  onPreset: (preset: ExportPresetId) => void;
}) {
  const style = props.project.captionStyle;
  return (
    <div className="row">
      <strong>{t(props.lang, "captions")}</strong>
      <label>{t(props.lang, "font")} <input value={style.fontFamily} onChange={(event) => props.onPatch({ fontFamily: event.target.value })} /></label>
      <label>{t(props.lang, "size")} <input type="number" value={style.fontSize} onChange={(event) => props.onPatch({ fontSize: Number(event.target.value) })} /></label>
      <label>{t(props.lang, "color")} <input type="color" value={style.color} onChange={(event) => props.onPatch({ color: event.target.value })} /></label>
      <label>{t(props.lang, "highlight")} <input type="color" value={style.highlightColor} onChange={(event) => props.onPatch({ highlightColor: event.target.value })} /></label>
      <label>{t(props.lang, "position")}
        <select value={style.position} onChange={(event) => props.onPatch({ position: event.target.value as CaptionStyle["position"] })}>
          <option value="bottom">bottom</option>
          <option value="middle">middle</option>
          <option value="top">top</option>
        </select>
      </label>
      <label><input type="checkbox" checked={style.karaoke} onChange={(event) => props.onPatch({ karaoke: event.target.checked })} /> {t(props.lang, "karaoke")}</label>
      <button onClick={props.onSrt}>{t(props.lang, "exportSrt")}</button>
      <label>{t(props.lang, "preset")}
        <select value={props.project.exportPreset} onChange={(event) => props.onPreset(event.target.value as ExportPresetId)}>
          <option value="youtube-1080p">YouTube 1080p</option>
          <option value="facebook">Facebook</option>
          <option value="instagram-reel">Instagram Reel</option>
          <option value="shorts-vertical">Shorts vertical</option>
          <option value="sermon-mp3">Sermon MP3</option>
        </select>
      </label>
    </div>
  );
}
