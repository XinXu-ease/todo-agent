interface DesktopAPI {
  floatingPointer(phase: "down" | "move" | "up" | "cancel"): void;
  openTasks(): void;
  hidePanels(): void;
  onVoiceToggle(listener: () => void): () => void;
  onVoiceStop(listener: () => void): () => void;
}

interface Window {
  desktopAPI?: DesktopAPI;
}
