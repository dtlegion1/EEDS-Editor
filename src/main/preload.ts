import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("eeds", {
  invoke: (channel: string, payload?: unknown) => ipcRenderer.invoke(channel, payload),
  onProgress: (handler: (event: unknown) => void) => {
    const listener = (_event: unknown, data: unknown) => handler(data);
    ipcRenderer.on("progress", listener);
    return () => ipcRenderer.removeListener("progress", listener);
  },
});
