import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("desktopAPI", {
  floatingPointer(phase: "down" | "move" | "up" | "cancel") {
    if (!(["down", "move", "up", "cancel"] as const).includes(phase)) return;
    ipcRenderer.send("floating:pointer", phase);
  },
  openTasks() {
    ipcRenderer.send("floating:open-tasks");
  },
  hidePanels() {
    ipcRenderer.send("panels:hide");
  },
  onVoiceToggle(listener: () => void) {
    const callback = () => listener();
    ipcRenderer.on("voice:toggle", callback);
    return () => ipcRenderer.removeListener("voice:toggle", callback);
  },
  onVoiceStop(listener: () => void) {
    const callback = () => listener();
    ipcRenderer.on("voice:stop", callback);
    return () => ipcRenderer.removeListener("voice:stop", callback);
  },
});
