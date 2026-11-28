interface DesktopAPI {
  floatingPointer(phase: "down" | "move" | "up" | "cancel"): void;
  openTasks(): void;
  hidePanels(): void;
}

interface Window {
  desktopAPI?: DesktopAPI;
}
