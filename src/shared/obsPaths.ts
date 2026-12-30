/** Parse OBS basic.ini text for the recording folder. */
export function recordingFolderFromIni(iniText: string): string | null {
  const lines = iniText.split(/\r?\n/);
  let section = "";
  let simple: string | null = null;
  let advanced: string | null = null;
  let mode = "Simple";
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith(";") || line.startsWith("#")) continue;
    const sectionMatch = line.match(/^\[(.+)\]$/);
    if (sectionMatch) {
      section = sectionMatch[1];
      continue;
    }
    const eq = line.indexOf("=");
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    if (section === "Output" && key === "Mode") mode = value;
    if (section === "SimpleOutput" && key === "FilePath") simple = value;
    if (section === "AdvOut" && key === "RecFilePath") advanced = value;
  }
  if (mode.toLowerCase() === "advanced") return advanced || simple;
  return simple || advanced;
}

export function currentProfileFromGlobalIni(iniText: string): string | null {
  const lines = iniText.split(/\r?\n/);
  let section = "";
  for (const raw of lines) {
    const line = raw.trim();
    const sectionMatch = line.match(/^\[(.+)\]$/);
    if (sectionMatch) {
      section = sectionMatch[1];
      continue;
    }
    if (section === "Basic" && line.startsWith("Profile=")) {
      return line.slice("Profile=".length).trim() || null;
    }
  }
  return null;
}

const MEDIA_EXT = new Set([".mkv", ".mp4", ".mov", ".flv", ".ts"]);

export function isRecordingFile(name: string): boolean {
  const dot = name.lastIndexOf(".");
  if (dot < 0) return false;
  return MEDIA_EXT.has(name.slice(dot).toLowerCase());
}
