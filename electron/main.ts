import "dotenv/config";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { dirname, join, resolve } from "node:path";
import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  screen,
  session,
  Tray,
  type Rectangle as ElectronRectangle,
  type WebPreferences,
} from "electron";
import { createTodoRuntime } from "../server/runtime.ts";
import {
  clampWindow,
  panelAfterAction,
  positionPanel,
  type IconAction,
  type PanelName,
  type Rectangle,
} from "./window-logic.ts";

const SERVICE_PORT = Number(process.env.PORT || 3000);
const SERVICE_URL = `http://127.0.0.1:${SERVICE_PORT}`;
const ICON_SIZE = 60;
const CHAT_SIZE = { width: 360, height: 460 };
const TASK_SIZE = { width: 320, height: 400 };
const DRAG_THRESHOLD = 5;
const PANEL_BLUR_GRACE_MS = 200;

let iconWindow: BrowserWindow;
let chatWindow: BrowserWindow;
let taskWindow: BrowserWindow;
let tray: Tray;
let ownedServer: Server | undefined;
let quitting = false;
let dragPollTimer: ReturnType<typeof setInterval> | undefined;
let dragSafetyTimer: ReturnType<typeof setTimeout> | undefined;
let lastPanelAutoHideAt = 0;
let dragState:
  | {
      startPointer: { x: number; y: number };
      startBounds: ElectronRectangle;
      dragging: boolean;
      panelWasVisible: boolean;
    }
  | undefined;

app.setName("TokeNow");

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    iconWindow?.show();
    iconWindow?.focus();
  });

  app
    .whenReady()
    .then(startDesktopApp)
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      dialog.showErrorBox("小明智能体启动失败", message);
      app.quit();
    });
}

async function startDesktopApp() {
  await ensureTodoService();
  createWindows();
  createTray();
  registerIpc();
  configureMicrophonePermission();
  registerVoiceShortcut();

  if (process.platform === "darwin") app.dock?.hide();

  app.on("activate", () => iconWindow.show());
  app.on("before-quit", () => {
    quitting = true;
    globalShortcut.unregisterAll();
  });
}

async function ensureTodoService() {
  if (await isTodoServiceRunning()) return;

  const { app: expressApp } = createTodoRuntime({ dataDirectory: resolve("data") });
  try {
    ownedServer = await new Promise<Server>((resolveServer, reject) => {
      const server = expressApp.listen(SERVICE_PORT, "127.0.0.1", () => resolveServer(server));
      server.once("error", reject);
    });
  } catch (error) {
    if (await isTodoServiceRunning()) return;
    throw error;
  }
}

async function isTodoServiceRunning(): Promise<boolean> {
  try {
    const response = await fetch(`${SERVICE_URL}/api/health`, {
      signal: AbortSignal.timeout(800),
    });
    if (!response.ok) return false;
    const body: unknown = await response.json();
    return (
      typeof body === "object" &&
      body !== null &&
      "app" in body &&
      body.app === "todo-agent" &&
      "version" in body &&
      body.version === 1
    );
  } catch {
    return false;
  }
}

function createWindows() {
  const preload = join(__dirname, "preload.cjs");
  const commonPreferences = {
    preload,
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
  };

  iconWindow = new BrowserWindow({
    ...loadIconBounds(),
    transparent: true,
    frame: false,
    hasShadow: false,
    alwaysOnTop: true,
    resizable: false,
    skipTaskbar: true,
    show: false,
    webPreferences: commonPreferences,
  });
  chatWindow = createPanelWindow(CHAT_SIZE, commonPreferences);
  taskWindow = createPanelWindow(TASK_SIZE, commonPreferences);

  secureWindow(iconWindow);
  secureWindow(chatWindow);
  secureWindow(taskWindow);

  void iconWindow.loadURL(`${SERVICE_URL}/?surface=floating`);
  void chatWindow.loadURL(`${SERVICE_URL}/?surface=chat`);
  void taskWindow.loadURL(`${SERVICE_URL}/?surface=tasks`);

  iconWindow.once("ready-to-show", () => iconWindow.show());
  iconWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  chatWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  taskWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
}

function createPanelWindow(
  size: { width: number; height: number },
  webPreferences: WebPreferences,
) {
  const panel = new BrowserWindow({
    ...size,
    transparent: true,
    frame: false,
    hasShadow: true,
    alwaysOnTop: true,
    resizable: false,
    skipTaskbar: true,
    show: false,
    webPreferences,
  });
  panel.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    panel.hide();
  });
  panel.on("blur", () => {
    if (!panel.isVisible()) return;
    panel.hide();
    lastPanelAutoHideAt = Date.now();
  });
  return panel;
}

function secureWindow(window: BrowserWindow) {
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event, navigationUrl) => {
    if (new URL(navigationUrl).origin !== SERVICE_URL) event.preventDefault();
  });
}

function createTray() {
  const trayImage = nativeImage
    .createFromPath(resolve("public", "logo.png"))
    .resize({ width: 18, height: 18 });
  tray = new Tray(trayImage);
  tray.setToolTip("小明智能体");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "打开聊天", click: () => showPanel("chat") },
      { label: "打开任务列表", click: () => showPanel("tasks") },
      { label: "开始/停止语音输入", click: toggleVoiceInput },
      { label: "停止语音输入", click: stopVoiceInput },
      { label: "隐藏全部", click: hidePanels },
      { type: "separator" },
      { label: "退出", click: quitDesktopApp },
    ]),
  );
  tray.on("click", () => showPanel("chat"));
}

function configureMicrophonePermission() {
  session.defaultSession.setPermissionRequestHandler(
    (webContents, permission, callback, details) => {
      const isLocalTodoPage = new URL(webContents.getURL()).origin === SERVICE_URL;
      const requestsOnlyMicrophone = Boolean(
        permission === "media" &&
        "mediaTypes" in details &&
        details.mediaTypes?.length &&
        details.mediaTypes?.every((type) => type === "audio"),
      );
      callback(isLocalTodoPage && requestsOnlyMicrophone);
    },
  );
  session.defaultSession.setPermissionCheckHandler((_webContents, permission, requestingOrigin) => {
    return permission === "media" && requestingOrigin === SERVICE_URL;
  });
}

function registerVoiceShortcut() {
  const shortcuts = [
    ["CommandOrControl+Shift+Space", toggleVoiceInput],
    ["CommandOrControl+Shift+Enter", stopVoiceInput],
  ] as const;
  for (const [shortcut, handler] of shortcuts) {
    if (!globalShortcut.register(shortcut, handler)) {
      console.warn(`无法注册全局语音快捷键：${shortcut}。它可能已被其他应用占用。`);
    }
  }
}

function toggleVoiceInput() {
  showPanel("chat");
  setTimeout(() => chatWindow.webContents.send("voice:toggle"), 0).unref();
}

function stopVoiceInput() {
  if (chatWindow?.isDestroyed()) return;
  chatWindow.webContents.send("voice:stop");
}

function registerIpc() {
  ipcMain.on("floating:pointer", (event, payload: unknown) => {
    if (event.sender !== iconWindow.webContents || !isPointerPhase(payload)) return;
    handlePointer(payload);
  });
  ipcMain.on("floating:open-tasks", (event) => {
    if (event.sender !== iconWindow.webContents) return;
    if (activePanel() || wasPanelJustAutoHidden()) {
      lastPanelAutoHideAt = 0;
      hidePanels();
      return;
    }
    scheduleIconAction("secondary");
  });
  ipcMain.on("panels:hide", (event) => {
    if (
      event.sender === iconWindow.webContents ||
      event.sender === chatWindow.webContents ||
      event.sender === taskWindow.webContents
    ) {
      hidePanels();
    }
  });
}

function handlePointer(phase: "down" | "move" | "up" | "cancel") {
  if (phase === "down") {
    beginDragTracking();
    return;
  }
  if (!dragState) return;

  if (phase === "cancel") {
    finishDragTracking(false);
    return;
  }

  updateDragPosition();
  if (phase === "move") return;

  finishDragTracking(true);
}

function beginDragTracking() {
  stopDragTimers();
  dragState = {
    startPointer: screen.getCursorScreenPoint(),
    startBounds: iconWindow.getBounds(),
    dragging: false,
    panelWasVisible: Boolean(activePanel()) || wasPanelJustAutoHidden(),
  };
  dragPollTimer = setInterval(updateDragPosition, 16);
  dragPollTimer.unref();
  dragSafetyTimer = setTimeout(() => finishDragTracking(false), 10_000);
  dragSafetyTimer.unref();
}

function updateDragPosition() {
  if (!dragState) return;

  // Electron 的 screen API 始终返回可安全用于窗口定位的整数坐标；不要直接使用
  // renderer 的 MouseEvent.screenX/screenY，它们在高 DPI 屏幕上可能是小数。
  const point = screen.getCursorScreenPoint();
  const deltaX = point.x - dragState.startPointer.x;
  const deltaY = point.y - dragState.startPointer.y;
  if (!dragState.dragging && Math.hypot(deltaX, deltaY) > DRAG_THRESHOLD) {
    dragState.dragging = true;
    hidePanels();
  }
  if (dragState.dragging) {
    const desired = {
      ...dragState.startBounds,
      x: dragState.startBounds.x + deltaX,
      y: dragState.startBounds.y + deltaY,
    };
    const workArea = screen.getDisplayNearestPoint(point).workArea;
    const clamped = clampWindow(desired, workArea);
    iconWindow.setPosition(clamped.x, clamped.y);
  }
}

function finishDragTracking(allowClick: boolean) {
  if (!dragState) return;
  const wasDragging = dragState.dragging;
  const panelWasVisible = dragState.panelWasVisible;
  dragState = undefined;
  stopDragTimers();
  if (wasDragging) {
    saveIconBounds(iconWindow.getBounds());
    return;
  }
  if (!allowClick) return;
  if (panelWasVisible) {
    lastPanelAutoHideAt = 0;
    hidePanels();
    return;
  }
  scheduleIconAction("primary");
}

function stopDragTimers() {
  if (dragPollTimer) clearInterval(dragPollTimer);
  if (dragSafetyTimer) clearTimeout(dragSafetyTimer);
  dragPollTimer = undefined;
  dragSafetyTimer = undefined;
}

function applyIconAction(action: IconAction) {
  const nextPanel = panelAfterAction(activePanel(), action);
  if (nextPanel) showPanel(nextPanel);
  else hidePanels();
}

function scheduleIconAction(action: IconAction) {
  // 等图标自身的 mouseup/contextmenu 事件完全结束后再转移焦点；否则 macOS
  // 可能立即把焦点还给图标，触发刚打开面板的 blur。
  setTimeout(() => applyIconAction(action), 0).unref();
}

function activePanel(): PanelName | null {
  if (chatWindow?.isVisible()) return "chat";
  if (taskWindow?.isVisible()) return "tasks";
  return null;
}

function showPanel(panelName: PanelName) {
  const panel = panelName === "chat" ? chatWindow : taskWindow;
  const otherPanel = panelName === "chat" ? taskWindow : chatWindow;
  otherPanel.hide();

  const iconBounds = iconWindow.getBounds();
  const workArea = screen.getDisplayMatching(iconBounds).workArea;
  const bounds = positionPanel(iconBounds, panelName === "chat" ? CHAT_SIZE : TASK_SIZE, workArea);
  panel.setBounds(bounds);
  panel.show();
  panel.focus();
}

function hidePanels() {
  chatWindow?.hide();
  taskWindow?.hide();
}

function wasPanelJustAutoHidden() {
  return Date.now() - lastPanelAutoHideAt <= PANEL_BLUR_GRACE_MS;
}

function loadIconBounds(): Rectangle {
  const primaryWorkArea = screen.getPrimaryDisplay().workArea;
  const fallback = {
    x: primaryWorkArea.x + primaryWorkArea.width - ICON_SIZE - 24,
    y: primaryWorkArea.y + primaryWorkArea.height - ICON_SIZE - 24,
    width: ICON_SIZE,
    height: ICON_SIZE,
  };
  try {
    const value: unknown = JSON.parse(readFileSync(windowStateFilename(), "utf8"));
    if (!isStoredBounds(value)) return fallback;
    const candidate = { ...value, width: ICON_SIZE, height: ICON_SIZE };
    const workArea = screen.getDisplayMatching(candidate).workArea;
    return clampWindow(candidate, workArea);
  } catch {
    return fallback;
  }
}

function saveIconBounds(bounds: ElectronRectangle) {
  const filename = windowStateFilename();
  mkdirSync(dirname(filename), { recursive: true });
  writeFileSync(filename, JSON.stringify({ x: bounds.x, y: bounds.y }, null, 2) + "\n");
}

function windowStateFilename() {
  return join(app.getPath("userData"), "window-state.json");
}

function isStoredBounds(value: unknown): value is { x: number; y: number } {
  return (
    typeof value === "object" &&
    value !== null &&
    "x" in value &&
    typeof value.x === "number" &&
    Number.isInteger(value.x) &&
    "y" in value &&
    typeof value.y === "number" &&
    Number.isInteger(value.y)
  );
}

function isPointerPhase(value: unknown): value is "down" | "move" | "up" | "cancel" {
  return typeof value === "string" && ["down", "move", "up", "cancel"].includes(value);
}

function quitDesktopApp() {
  quitting = true;
  stopDragTimers();
  if (ownedServer) {
    ownedServer.closeAllConnections();
    ownedServer.close(() => app.quit());
    setTimeout(() => app.quit(), 500).unref();
  } else {
    app.quit();
  }
}
