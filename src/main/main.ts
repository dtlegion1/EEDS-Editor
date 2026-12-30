import { app, BrowserWindow, dialog, ipcMain, protocol, net } from "electron";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { buildAss, buildSrt, sourceToTimeline } from "../shared/captions";
import { chooseEncoder, buildExportArgs, buildProbeArgs, buildProxyArgs, buildSilenceDetectArgs, parseSilenceLog } from "../shared/ffmpeg";
import { currentProfileFromGlobalIni, isRecordingFile, recordingFolderFromIni } from "../shared/obsPaths";
import type { Project } from "../shared/types";

protocol.registerSchemesAsPrivileged([
  { scheme: "eeds-media", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true } },
]);

const SIDECAR_PORT = 8765;
let mainWindow: BrowserWindow | null = null;
let sidecar: ChildProcess | null = null;

function resourcesRoot(): string {
  if (app.isPackaged) return process.resourcesPath;
  return path.join(app.getAppPath());
}

function ffmpegBinary(name: "ffmpeg" | "ffprobe"): string {
  const exe = process.platform === "win32" ? `${name}.exe` : name;
  const bundled = path.join(resourcesRoot(), app.isPackaged ? "ffmpeg" : "resources/ffmpeg", exe);
  if (fs.existsSync(bundled)) return bundled;
  return exe;
}

function sidecarDir(): string {
  if (app.isPackaged) return path.join(process.resourcesPath, "sidecar");
  return path.join(app.getAppPath(), "sidecar");
}

function userFile(name: string): string {
  return path.join(app.getPath("userData"), name);
}

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return fallback;
  }
}

function writeJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
}

function run(bin: string, args: string[], onStderr?: (chunk: string) => void): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { windowsHide: true });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (data) => {
      stdout += data.toString();
    });
    child.stderr.on("data", (data) => {
      const text = data.toString();
      stderr += text;
      onStderr?.(text);
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

async function detectEncoder() {
  const result = await run(ffmpegBinary("ffmpeg"), ["-hide_banner", "-encoders"]);
  return chooseEncoder(result.stdout + result.stderr);
}

function venvBin(name: string): string | null {
  const root = path.join(sidecarDir(), ".venv");
  const candidate = process.platform === "win32"
    ? path.join(root, "Scripts", name.endsWith(".exe") ? name : `${name}.exe`)
    : path.join(root, "bin", name);
  return fs.existsSync(candidate) ? candidate : null;
}

function pythonCommand(): string {
  return venvBin("python") || (process.platform === "win32" ? "python" : "python3");
}

function startSidecar(): void {
  const script = path.join(sidecarDir(), "eeds_sidecar", "server.py");
  if (!fs.existsSync(script)) return;
  const venvScripts = process.platform === "win32"
    ? path.join(sidecarDir(), ".venv", "Scripts")
    : path.join(sidecarDir(), ".venv", "bin");
  sidecar = spawn(pythonCommand(), [script, "--port", String(SIDECAR_PORT)], {
    cwd: sidecarDir(),
    windowsHide: true,
    env: {
      ...process.env,
      PATH: `${venvScripts}${path.delimiter}${process.env.PATH || ""}`,
      EEDS_FFMPEG: ffmpegBinary("ffmpeg"),
      EEDS_FFPROBE: ffmpegBinary("ffprobe"),
      EEDS_AUTO_EDITOR: venvBin("auto-editor") || "",
    },
  });
  sidecar.stderr?.on("data", (data) => {
    console.error(`[sidecar] ${data}`);
  });
}

async function sidecarFetch(route: string, body?: unknown): Promise<any> {
  const response = await fetch(`http://127.0.0.1:${SIDECAR_PORT}${route}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `Sidecar error ${response.status}`);
  return data;
}

function obsConfigRoot(): string {
  if (process.platform === "win32") {
    return path.join(process.env.APPDATA || "", "obs-studio");
  }
  return path.join(app.getPath("home"), ".config", "obs-studio");
}

function detectObsRecordingFolder(override?: string | null): { folder: string | null; source: string } {
  if (override && fs.existsSync(override)) return { folder: override, source: "settings" };
  const root = obsConfigRoot();
  const globalIni = path.join(root, "global.ini");
  let profile = "Untitled";
  if (fs.existsSync(globalIni)) {
    profile = currentProfileFromGlobalIni(fs.readFileSync(globalIni, "utf8")) || profile;
  }
  const basicIni = path.join(root, "basic", "profiles", profile, "basic.ini");
  if (fs.existsSync(basicIni)) {
    const folder = recordingFolderFromIni(fs.readFileSync(basicIni, "utf8"));
    if (folder) return { folder, source: "obs-profile" };
  }
  const videos = app.getPath("videos");
  return { folder: videos, source: "videos-default" };
}

function latestRecording(folder: string): { path: string; mtime: number; size: number } | null {
  if (!fs.existsSync(folder)) return null;
  const entries = fs.readdirSync(folder, { withFileTypes: true });
  let best: { path: string; mtime: number; size: number } | null = null;
  for (const entry of entries) {
    if (!entry.isFile() || !isRecordingFile(entry.name)) continue;
    const full = path.join(folder, entry.name);
    const stat = fs.statSync(full);
    if (!best || stat.mtimeMs > best.mtime) {
      best = { path: full, mtime: stat.mtimeMs, size: stat.size };
    }
  }
  return best;
}

async function probe(filePath: string) {
  const result = await run(ffmpegBinary("ffprobe"), buildProbeArgs(filePath));
  if (result.code !== 0) throw new Error(result.stderr || "ffprobe failed");
  const info = JSON.parse(result.stdout);
  const video = (info.streams || []).find((stream: any) => stream.codec_type === "video");
  const duration = Number(info.format?.duration || video?.duration || 0);
  const fpsRaw = String(video?.avg_frame_rate || "30/1");
  const [num, den] = fpsRaw.split("/").map(Number);
  return {
    duration,
    width: Number(video?.width || 1920),
    height: Number(video?.height || 1080),
    fps: den ? num / den : 30,
  };
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    backgroundColor: "#12141a",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(path.join(app.getAppPath(), "dist", "index.html"));
  }
}

app.whenReady().then(() => {
  protocol.handle("eeds-media", (request) => {
    const url = new URL(request.url);
    let filePath = decodeURIComponent(url.pathname);
    if (/^\/[A-Za-z]:\//.test(filePath)) filePath = filePath.slice(1);
    return net.fetch(pathToFileURL(filePath).toString());
  });
  startSidecar();
  createWindow();
});

app.on("window-all-closed", () => {
  sidecar?.kill();
  if (process.platform !== "darwin") app.quit();
});

ipcMain.handle("app:status", async () => {
  let sidecarOk = false;
  let ollamaOk = false;
  try {
    await sidecarFetch("/health");
    sidecarOk = true;
  } catch {
    sidecarOk = false;
  }
  try {
    const response = await fetch("http://127.0.0.1:11434/api/tags");
    ollamaOk = response.ok;
  } catch {
    ollamaOk = false;
  }
  let ffmpegOk = false;
  try {
    const result = await run(ffmpegBinary("ffmpeg"), ["-version"]);
    ffmpegOk = result.code === 0;
  } catch {
    ffmpegOk = false;
  }
  return { sidecarOk, ollamaOk, ffmpegOk, ffmpegPath: ffmpegBinary("ffmpeg") };
});

ipcMain.handle("dialog:openMedia", async () => {
  const result = await dialog.showOpenDialog({
    properties: ["openFile"],
    filters: [{ name: "Recordings", extensions: ["mkv", "mp4", "mov", "flv", "ts"] }],
  });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle("dialog:save", async (_event, payload: { defaultPath: string; filters: Electron.FileFilter[] }) => {
  const result = await dialog.showSaveDialog({ defaultPath: payload.defaultPath, filters: payload.filters });
  return result.canceled ? null : result.filePath;
});

ipcMain.handle("obs:latest", async (_event, override?: string | null) => {
  const detected = detectObsRecordingFolder(override);
  if (!detected.folder) return { ...detected, recording: null };
  return { ...detected, recording: latestRecording(detected.folder) };
});

ipcMain.handle("media:import", async (_event, filePath: string) => {
  const meta = await probe(filePath);
  const proxyDir = path.join(app.getPath("userData"), "proxies");
  fs.mkdirSync(proxyDir, { recursive: true });
  const proxyPath = path.join(proxyDir, `${path.parse(filePath).name}-proxy.mp4`);
  const encoder = await detectEncoder();
  mainWindow?.webContents.send("progress", { stage: "proxy", message: "Building preview" });
  const result = await run(ffmpegBinary("ffmpeg"), buildProxyArgs(filePath, proxyPath, encoder), (chunk) => {
    mainWindow?.webContents.send("progress", { stage: "proxy", message: chunk.slice(-180) });
  });
  if (result.code !== 0) throw new Error(result.stderr.slice(-500) || "Proxy generation failed");
  return { ...meta, proxyPath, encoder };
});

ipcMain.handle("media:transcribe", async (_event, payload: { path: string; model: string }) => {
  return sidecarFetch("/transcribe", payload);
});

ipcMain.handle("media:silence", async (_event, payload: { path: string; minDuration: number }) => {
  try {
    return await sidecarFetch("/silence", payload);
  } catch {
    const result = await run(ffmpegBinary("ffmpeg"), buildSilenceDetectArgs(payload.path, -35, payload.minDuration));
    return { ranges: parseSilenceLog(result.stderr), engine: "ffmpeg-silencedetect" };
  }
});

ipcMain.handle("media:highlights", async (_event, payload: unknown) => {
  return sidecarFetch("/highlights", payload);
});

ipcMain.handle("media:scenes", async (_event, payload: { path: string }) => {
  return sidecarFetch("/scenes", payload);
});

ipcMain.handle("media:reframe", async (_event, payload: unknown) => {
  try {
    return await sidecarFetch("/reframe", payload);
  } catch {
    return { cropX: null, engine: "center" };
  }
});

ipcMain.handle("media:export", async (_event, payload: { project: Project; output: string; burnCaptions: boolean; cropX?: number | null; usePycaps?: boolean }) => {
  const encoder = await detectEncoder();
  let assPath: string | null = null;
  if (payload.burnCaptions && payload.project.transcript) {
    assPath = path.join(app.getPath("temp"), `eeds-${payload.project.id}.ass`);
    fs.writeFileSync(assPath, buildAss(payload.project), "utf8");
  }
  const args = buildExportArgs({
    input: payload.project.sourcePath,
    output: payload.output,
    clips: payload.project.clips,
    encoder,
    preset: payload.project.exportPreset,
    assPath,
    cropX: payload.cropX,
    sourceWidth: payload.project.width,
    sourceHeight: payload.project.height,
  });
  const result = await run(ffmpegBinary("ffmpeg"), args, (chunk) => {
    mainWindow?.webContents.send("progress", { stage: "export", message: chunk.slice(-180) });
  });
  if (result.code !== 0) {
    if (encoder.hardware) {
      const fallback = buildExportArgs({
        input: payload.project.sourcePath,
        output: payload.output,
        clips: payload.project.clips,
        encoder: { video: "libx264", hardware: false },
        preset: payload.project.exportPreset,
        assPath,
        cropX: payload.cropX,
        sourceWidth: payload.project.width,
        sourceHeight: payload.project.height,
      });
      const retry = await run(ffmpegBinary("ffmpeg"), fallback);
      if (retry.code !== 0) throw new Error(retry.stderr.slice(-500));
      return { output: payload.output, encoder: "libx264", fallback: true };
    }
    throw new Error(result.stderr.slice(-500));
  }
  if (payload.usePycaps && payload.project.transcript && payload.project.exportPreset !== "sermon-mp3") {
    try {
      const remapped = {
        segments: payload.project.transcript.segments.map((segment) => ({
          ...segment,
          words: segment.words.flatMap((word) => {
            if (word.deleted) return [];
            const start = sourceToTimeline(payload.project, word.start);
            const end = sourceToTimeline(payload.project, word.end);
            if (start == null || end == null) return [];
            return [{ ...word, start, end }];
          }),
        })),
      };
      const animated = await sidecarFetch("/captions/pycaps", {
        path: payload.output,
        transcript: remapped,
        output: payload.output.replace(/(\.\w+)$/, "-pycaps$1"),
      });
      if (animated?.ok) return { output: animated.output, encoder: encoder.video, fallback: false, captions: "pycaps" };
    } catch {
      // Keep the ASS burn-in export when pycaps is unavailable.
    }
  }
  return { output: payload.output, encoder: encoder.video, fallback: false, captions: assPath ? "ass" : "none" };
});

ipcMain.handle("media:srt", async (_event, payload: { project: Project; output: string }) => {
  if (!payload.project.transcript) throw new Error("No transcript");
  fs.writeFileSync(payload.output, buildSrt(payload.project.transcript, payload.project), "utf8");
  return { output: payload.output };
});

ipcMain.handle("assistant:chat", async (_event, payload: { model: string; messages: unknown[]; tools: unknown[] }) => {
  const response = await fetch("http://127.0.0.1:11434/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: payload.model,
      messages: payload.messages,
      tools: payload.tools,
      stream: false,
    }),
  });
  if (!response.ok) throw new Error(`Ollama returned ${response.status}`);
  return response.json();
});

ipcMain.handle("store:get", async (_event, name: string) => readJson(userFile(name), null));
ipcMain.handle("store:set", async (_event, payload: { name: string; value: unknown }) => {
  writeJson(userFile(payload.name), payload.value);
  return true;
});

ipcMain.handle("integrations:status", async () => {
  const settings = readJson<Record<string, string>>(userFile("settings.json"), {});
  const operatorUrl = settings.operatorUrl || "";
  const controllerUrl = settings.controllerUrl || "http://127.0.0.1:8090";
  const status = { operator: "not-configured", controller: "unreachable", controllerUrl, operatorUrl };
  try {
    const base = controllerUrl.replace(/\/$/, "");
    let response = await fetch(`${base}/api/status`);
    if (!response.ok) response = await fetch(`${base}/`);
    status.controller = response.ok ? "reachable" : `http-${response.status}`;
  } catch {
    status.controller = "unreachable";
  }
  if (operatorUrl) {
    try {
      const response = await fetch(`${operatorUrl.replace(/\/$/, "")}/health`);
      status.operator = response.ok ? "reachable" : `http-${response.status}`;
    } catch {
      status.operator = "unreachable";
    }
  }
  let engines = {};
  try {
    const health = await sidecarFetch("/health");
    engines = health.engines || {};
  } catch {
    engines = {};
  }
  return { ...status, engines };
});
