import { app, BrowserWindow, Menu, nativeTheme, screen, shell } from "electron";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

// Isolate user data from app code
const DEFAULT_USER_DATA = path.join(os.homedir(), ".local", "share", "grok-ripeoff", "user-data");
const USER_DATA_DIR = process.env.GROK_USER_DATA || DEFAULT_USER_DATA;
app.setPath("userData", path.join(USER_DATA_DIR, "electron"));

app.setName("Grok Ripeoff");
if (process.platform === "linux") {
  app.setDesktopName("grok-ripeoff.desktop");
}

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
  process.exit(0);
}

const START_URL = process.env.ELECTRON_START_URL || "http://127.0.0.1:8787";
const DIRNAME = path.dirname(fileURLToPath(import.meta.url));
const ICON_PNG = path.join(DIRNAME, "..", "icon.png");
const ICON_SVG = path.join(DIRNAME, "..", "icon.svg");

// The downloaded app carries its own Python and starts the bridge itself. From
// source, the launcher script does that.
if (app.isPackaged) {
  const root = path.join(process.resourcesPath, "root");
  const env = { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONNOUSERSITE: "1" };
  // Set by AppImage for the app itself; they would break ssh and docker.
  for (const name of ["LD_LIBRARY_PATH", "PYTHONHOME", "PYTHONPATH"]) delete env[name];
  const bridge = spawn(path.join(root, "python", "bin", "python3"), ["-m", "bridge", "--with-parent"], {
    cwd: root,
    env,
    stdio: ["ignore", "inherit", "inherit"],
  });
  bridge.on("error", (err) => console.error(`Could not start the bridge: ${err.message}`));
  app.on("will-quit", () => bridge.kill());
}

function openExternal(url) {
  try {
    const { protocol } = new URL(url);
    if (protocol === "https:" || protocol === "http:") {
      shell.openExternal(url);
      return;
    }
  } catch {
    /* malformed */
  }
  console.warn(`Blocked external URL: ${url}`);
}

let mainWindow = null;
let retryCount = 0;

const WINDOW_FILE = path.join(USER_DATA_DIR, "electron", "window.json");

/** Where the window was last time, unless that screen is gone. */
function lastWindow() {
  const fallback = { width: 1440, height: 920 };
  try {
    const { x, y, width, height, maximized } = JSON.parse(fs.readFileSync(WINDOW_FILE, "utf8"));
    if (![x, y, width, height].every(Number.isFinite)) return fallback;
    const visible = screen.getAllDisplays().some(
      ({ workArea: a }) => x < a.x + a.width - 80 && x + width > a.x + 80 && y >= a.y - 10 && y < a.y + a.height - 80,
    );
    return visible ? { x, y, width, height, maximized } : { width, height, maximized };
  } catch {
    return fallback; // the first start
  }
}

function rememberWindow(win) {
  try {
    fs.writeFileSync(WINDOW_FILE, JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }));
  } catch {
    /* only a convenience */
  }
}

/** The bridge starts next to this window and needs a moment. */
async function bridgeReady() {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(new URL("/api/health", START_URL))).ok) return;
    } catch {
      /* not listening yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
}

/** Electron has no right-click menu of its own. */
function editMenu(win, params) {
  const { editFlags: can, isEditable, selectionText, linkURL, misspelledWord, dictionarySuggestions } = params;
  const items = [];
  if (misspelledWord) {
    for (const word of dictionarySuggestions.slice(0, 4)) {
      items.push({ label: word, click: () => win.webContents.replaceMisspelling(word) });
    }
    if (items.length) items.push({ type: "separator" });
  }
  if (/^https?:/.test(linkURL)) items.push({ label: "Open link", click: () => openExternal(linkURL) });
  if (isEditable) items.push({ role: "cut", enabled: can.canCut });
  if (isEditable || selectionText.trim()) items.push({ role: "copy", enabled: can.canCopy });
  if (isEditable) items.push({ role: "paste", enabled: can.canPaste }, { role: "selectAll" });
  if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
}

function createWindow() {
  const { maximized, ...bounds } = lastWindow();
  mainWindow = new BrowserWindow({
    ...bounds,
    minWidth: 960,
    minHeight: 640,
    title: "Grok Ripeoff",
    icon: ICON_PNG || ICON_SVG,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#0d1526" : "#e4f2ff",
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      navigateOnDragDrop: false,
    },
  });

  mainWindow.once("ready-to-show", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (maximized) mainWindow.maximize();
      mainWindow.show();
    }
  });
  const win = mainWindow;
  win.on("close", () => rememberWindow(win));
  win.webContents.on("context-menu", (_event, params) => editMenu(win, params));

  // The app needs no camera, microphone, location or notifications; only its copy buttons.
  mainWindow.webContents.session.setPermissionRequestHandler((_wc, permission, done) =>
    done(permission === "clipboard-sanitized-write"),
  );

  // Safe external link handling: allow only http/https schemes
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: "deny" };
  });

  // Guard in-window navigation: do not allow navigating away from the local app
  mainWindow.webContents.on("will-navigate", (event, navigationUrl) => {
    try {
      const allowedOrigin = new URL(START_URL).origin;
      const targetOrigin = new URL(navigationUrl).origin;
      if (targetOrigin !== allowedOrigin) {
        event.preventDefault();
        openExternal(navigationUrl);
      }
    } catch {
      event.preventDefault();
    }
  });

  // Handle load failure: only act on main frame errors, ignoring aborted loads and subframes
  mainWindow.webContents.on("did-fail-load", (_event, code, description, url, isMainFrame) => {
    if (!isMainFrame || code === -3) {
      // Ignore subframe failures (e.g. noVNC or iframes) and user-aborted navigations
      return;
    }
    console.error(`Failed to load ${url}: ${description} (${code})`);

    if (retryCount < 10) {
      retryCount++;
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.loadURL(START_URL).catch(() => {});
        }
      }, 1000);
    } else {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.show();
      }
    }
  });

  mainWindow.webContents.on("did-finish-load", () => {
    retryCount = 0;
  });

  // The UI is served by the local bridge. Drop the HTTP cache first so a
  // rebuilt app never shows a stale bundle from a previous version.
  Promise.all([bridgeReady(), mainWindow.webContents.session.clearCache().catch(() => {})])
    .then(() => mainWindow?.loadURL(START_URL))
    .catch((err) => {
      console.error(`Could not reach the bridge at ${START_URL}: ${err.message}`);
    });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

app.on("second-instance", () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    if (!mainWindow.isVisible()) mainWindow.show();
    mainWindow.focus();
  }
});

app.whenReady().then(createWindow);

app.on("window-all-closed", () => {
  app.quit();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});
