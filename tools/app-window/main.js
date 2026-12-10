/* eslint-disable no-console */
// The SWU Desktop window: a program of its own (Electron, with its own copy of the Chromium engine), not a browser.
// tools\launcher.js starts it once the game server and the interface are starting, and stops them when it closes.
// It shows tools\loading.html until the interface answers, then the game at http://localhost:3000/.
//
// What the app keeps (decks, settings, the name you play under) lives in the app's own folder, in .app-data, never in
// a browser's profile. Links to other sites open in your normal browser.

const { app, BrowserWindow, screen, session, shell } = require('electron');
const { spawn } = require('child_process');
const path = require('path');

// the app's folder: given by tools\launcher.js; in this folder's layout it is two folders up
const root = process.env.SWU_ROOT ? path.resolve(process.env.SWU_ROOT) : path.resolve(__dirname, '..', '..');

// On a Mac the window is an app of its own (tools/mac/window-app.js) that can be kept in the Dock and opened from there,
// without the launcher: it then starts the app the way "SWU Desktop.app" does, and the launcher opens it again.
const isMac = process.platform === 'darwin';
if (isMac && app.isPackaged && !process.env.SWU_ROOT) {
    spawn(path.join(root, 'tools', 'node26', 'node'), [path.join(root, 'tools', 'mac', 'starter.js')], { cwd: root, detached: true, stdio: 'ignore' }).unref();
    process.exit(0);
}
const appOrigin = 'http://localhost:3000';
const loadingPage = path.join(root, 'tools', 'loading.html');
const iconFile = path.join(root, 'tools', 'app-window', 'icon.ico');

// for testing the app: SWU_MUTE=true starts it without sound, SWU_DEBUG_PORT=<port> lets a test read its pages
if (process.env.SWU_MUTE === 'true') {
    app.commandLine.appendSwitch('mute-audio');
}
if (/^\d+$/.test(process.env.SWU_DEBUG_PORT ?? '')) {
    app.commandLine.appendSwitch('remote-debugging-port', process.env.SWU_DEBUG_PORT);
    app.commandLine.appendSwitch('remote-debugging-address', '127.0.0.1');
}

app.setName('SWU Desktop');
app.setPath('userData', path.join(root, '.app-data'));
app.setAppUserModelId('SWU Desktop');

/** The developer tools: in this folder's layout, and in an installed copy only when SWU_DEVTOOLS=true. */
const allowsDevTools = !app.isPackaged || process.env.SWU_DEVTOOLS === 'true';

/** What the game's pages may ask the window for: copying to the clipboard and full screen. Nothing else is granted. */
const allowedPermissions = new Set(['clipboard-sanitized-write', 'fullscreen']);

function limitPermissions() {
    const isOwnPage = (url) => typeof url === 'string' && (url.startsWith(`${appOrigin}/`) || url === appOrigin);
    session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
        callback(allowedPermissions.has(permission) && isOwnPage(details.requestingUrl));
    });
    session.defaultSession.setPermissionCheckHandler((contents, permission, requestingOrigin) => allowedPermissions.has(permission) && isOwnPage(requestingOrigin));
}

/** The full height of the main screen's work area (less the taskbar), as wide as a 16:9 table needs, centred. */
function windowBounds() {
    const area = screen.getPrimaryDisplay().workArea;
    const width = Math.min(area.width, Math.round(area.height * 16 / 9));
    return { x: area.x + Math.round((area.width - width) / 2), y: area.y, width, height: area.height };
}

function isAppPage(url) {
    return url.startsWith(`${appOrigin}/`) || url === appOrigin || url.startsWith('file:');
}

function openExternally(url) {
    if (/^https?:\/\//i.test(url)) {
        shell.openExternal(url).catch(() => undefined);
    }
}

function createWindow() {
    const window = new BrowserWindow({
        ...windowBounds(),
        title: 'SWU Desktop',
        icon: iconFile,
        backgroundColor: '#070b12',
        autoHideMenuBar: true,
        show: false,
        webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            devTools: allowsDevTools,
            spellcheck: false,
        },
    });
    window.removeMenu();
    window.once('ready-to-show', () => window.show());

    // the game's own pages stay in the window; anything else opens in the normal browser
    window.webContents.on('will-navigate', (event, url) => {
        if (!isAppPage(url)) {
            event.preventDefault();
            openExternally(url);
        }
    });
    window.webContents.setWindowOpenHandler(({ url }) => {
        if (url.startsWith(`${appOrigin}/`)) {
            return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, icon: iconFile } };
        }
        openExternally(url);
        return { action: 'deny' };
    });

    // the keys a browser window would have: full screen, reload, zoom, and the developer tools for finding faults
    // (Ctrl on Windows, Cmd on a Mac)
    window.webContents.on('before-input-event', (event, input) => {
        if (input.type !== 'keyDown') {
            return;
        }
        const key = input.key.toLowerCase();
        const command = isMac ? input.meta : input.control;
        const contents = window.webContents;
        if (key === 'f11') {
            window.setFullScreen(!window.isFullScreen());
        } else if (key === 'f5' || (command && key === 'r')) {
            contents.reload();
        } else if (command && (key === '=' || key === '+')) {
            contents.setZoomLevel(contents.getZoomLevel() + 0.5);
        } else if (command && key === '-') {
            contents.setZoomLevel(contents.getZoomLevel() - 0.5);
        } else if (command && key === '0') {
            contents.setZoomLevel(0);
        } else if (allowsDevTools && (key === 'f12' || (command && input.shift && key === 'i'))) {
            contents.toggleDevTools();
        } else {
            return;
        }
        event.preventDefault();
    });

    window.loadFile(loadingPage);
    return window;
}

// one window: starting the app again brings the open one to the front
if (!app.requestSingleInstanceLock()) {
    app.quit();
} else {
    let mainWindow = null;
    app.on('second-instance', () => {
        if (mainWindow) {
            if (mainWindow.isMinimized()) {
                mainWindow.restore();
            }
            if (isMac) {
                // a Mac brings a window forward only with its app
                app.focus({ steal: true });
            }
            mainWindow.focus();
        }
    });
    app.whenReady().then(() => {
        limitPermissions();
        mainWindow = createWindow();
    });
    app.on('window-all-closed', () => app.quit());
}
