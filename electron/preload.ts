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
});
