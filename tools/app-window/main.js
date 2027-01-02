/* eslint-disable no-console */
// The SWU Desktop window: a program of its own (Electron, with its own copy of the Chromium engine), not a browser.
// tools\launcher.js starts it once the game server and the interface are starting, and stops them when it closes.
// It shows tools\loading.html until the interface answers, then the game at http://localhost:38917/ (tools\app-ports.js).
//
// The servers listen on 127.0.0.1 at ports the launcher picks at each start; the window maps the app's two addresses
// (localhost:38917 and :38918) onto them, and adds the start's access key to every request it sends them, which the
// servers ask for (tools\server-guard.js). Nothing else on this computer has the key.
//
// What the app keeps (decks, settings, the name you play under) lives in the app's own folder, in .app-data, never in
// a browser's profile. Links to other sites open in your normal browser.

const { app, BrowserWindow, Menu, protocol, screen, session, shell } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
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
// the app's ports, from the app's folder (in an installed copy on Windows this file is built into the window program)
const appPorts = require(path.join(root, 'tools', 'app-ports.js'));
const appOrigin = appPorts.interfaceOrigin;
const loadingPage = path.join(root, 'tools', 'loading.html');

/**
 * This start's servers, from the launcher (tools\launcher.js, spawnWindow): their ports and the access key. Null when
 * the window program is started only to bring the open window to the front. The key is taken out of this program's
 * environment at once, so the programs the window starts (its pages among them) are not given it.
 */
function takeConnection() {
    const { SWU_ACCESS_KEY: accessKey, SWU_INTERFACE_AT: interfaceAt, SWU_GAME_SERVER_AT: gameServerAt, SWU_START_STATUS_PORT: startStatusPort } = process.env;
    delete process.env.SWU_ACCESS_KEY;
    const address = /^127\.0\.0\.1:\d+$/;
    if (!accessKey || !address.test(interfaceAt ?? '') || !address.test(gameServerAt ?? '')) {
        return null;
    }
    return { accessKey, interfaceAt, gameServerAt, startStatusPort: /^\d+$/.test(startStatusPort ?? '') ? startStatusPort : '' };
}
const connection = takeConnection();
// the app's addresses lead to this start's servers, for every page of the window; a server elsewhere on 38917 or
// 38918 is never reached
if (connection) {
    app.commandLine.appendSwitch('host-rules', [
        `MAP localhost:${appPorts.interfacePort} ${connection.interfaceAt}`,
        `MAP localhost:${appPorts.gameServerPort} ${connection.gameServerAt}`,
    ].join(', '));
}
const iconFile = path.join(root, 'tools', 'app-window', 'icon.ico');

/**
 * The window's own log, logs\window.log: when a page or one of the window's helper programs stops, when the window
 * hangs, and how it closed. It is what tells a window that failed from one that was closed or ended from outside (that
 * one's log simply stops). Begun anew at each start; tools\launcher.js keeps the one of the start before. A window
 * program started only to bring the open window to the front writes nothing.
 */
const windowLogFile = path.join(root, 'logs', 'window.log');
function logWindow(message) {
    if (!connection) {
        return;
    }
    try {
        fs.appendFileSync(windowLogFile, `${new Date().toISOString()} ${message}\n`);
    } catch {
        // no log folder (the window was started without the launcher): nothing is written
    }
}
if (connection) {
    try {
        fs.writeFileSync(windowLogFile, '');
    } catch {
        // as above
    }
    logWindow('window program started');
}
// a fault in this program is written down; the window stays open, as it does after Electron's own message for one
process.on('uncaughtException', (error) => logWindow(`error in the window program: ${error?.stack ?? error}`));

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

/** Every request to the app's two addresses (pages, data and the game's WebSocket) carries the start's access key. */
function sendAccessKey() {
    if (!connection) {
        return;
    }
    const urls = [appPorts.interfacePort, appPorts.gameServerPort].flatMap((port) => [`http://localhost:${port}/*`, `ws://localhost:${port}/*`]);
    session.defaultSession.webRequest.onBeforeSendHeaders({ urls }, (details, callback) => {
        callback({ requestHeaders: { ...details.requestHeaders, 'X-SWU-Access': connection.accessKey } });
    });
}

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

/**
 * The right-click menu of a text field (a deck link box, a search box, the chat): Cut, Copy, Paste and Select all. A
 * browser brings this menu itself; this window has only what is made here. Anywhere else a right-click opens no menu,
 * as before, so the game table keeps its own right-click.
 */
function showTextFieldMenu(contents, params) {
    if (!params.isEditable) {
        return;
    }
    const can = params.editFlags;
    // the keys are shown beside each entry; they work in the field already, so the menu does not take them over
    const entry = (label, key, enabled, click) => ({ label, accelerator: `CmdOrCtrl+${key}`, registerAccelerator: false, enabled, click });
    Menu.buildFromTemplate([
        entry('Cut', 'X', can.canCut, () => contents.cut()),
        entry('Copy', 'C', can.canCopy, () => contents.copy()),
        entry('Paste', 'V', can.canPaste, () => contents.paste()),
        { type: 'separator' },
        entry('Select all', 'A', can.canSelectAll, () => contents.selectAll()),
    ]).popup({ window: BrowserWindow.fromWebContents(contents) ?? undefined });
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
    window.on('unresponsive', () => logWindow('the window stopped answering'));
    window.on('responsive', () => logWindow('the window answers again'));
    window.on('close', () => logWindow('the window was closed'));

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

    window.loadFile(loadingPage, {
        query: { interface: String(appPorts.interfacePort), gameServer: String(appPorts.gameServerPort), startStatus: connection?.startStatusPort ?? '' },
    });
    return window;
}

/**
 * What the app keeps in the window (saved decks, settings, the name you play under: the pages' localStorage) belongs
 * to the address the app is shown at. Releases before the app's own ports showed it at http://localhost:3000, so the
 * first start at the new address copies what was kept there, once: every entry the new address does not have yet. The
 * old address keeps its copy, so a copy that goes back to an older release still finds it. Both addresses are served
 * a blank page by this window for the copy, so it needs no server, and another program on port 3000 changes nothing.
 * It is done when .app-data\storage-moved.txt says so; if it fails, the next start tries again.
 */
let movingKeptData = false;

async function moveKeptDataToTheAppsAddress() {
    const done = path.join(app.getPath('userData'), 'storage-moved.txt');
    if (appPorts.oldInterfaceOrigin === appOrigin || fs.existsSync(done)) {
        return;
    }
    // its hidden window is the only one open, and closing the last window ends the app (see window-all-closed)
    movingKeptData = true;
    const page = '/swu-desktop-moving-kept-data';
    // never cached: a cached answer to an address this window serves itself fails to load
    protocol.handle('http', (request) => {
        const url = new URL(request.url);
        return url.pathname === page && [appPorts.oldInterfaceOrigin, appOrigin].includes(url.origin)
            ? new Response('<!DOCTYPE html><title>SWU Desktop</title>', { headers: { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' } })
            : new Response('', { status: 404, headers: { 'Cache-Control': 'no-store' } });
    });
    const helper = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
    try {
        await helper.loadURL(`${appPorts.oldInterfaceOrigin}${page}`);
        const entries = await helper.webContents.executeJavaScript('Object.entries(localStorage)');
        let copied = 0;
        if (entries.length > 0) {
            await helper.loadURL(`${appOrigin}${page}`);
            copied = await helper.webContents.executeJavaScript(`(${(kept) => {
                let count = 0;
                for (const [key, value] of kept) {
                    if (localStorage.getItem(key) === null) {
                        localStorage.setItem(key, value);
                        count++;
                    }
                }
                return count;
            }})(${JSON.stringify(entries)})`);
            await session.defaultSession.flushStorageData();
        }
        fs.writeFileSync(done, `${new Date().toISOString()}: ${copied} of ${entries.length} kept entries copied from ${appPorts.oldInterfaceOrigin} to ${appOrigin}\n`);
    } catch (error) {
        console.error(`kept data not moved to ${appOrigin} (the next start tries again): ${error.stack ?? error}`);
    } finally {
        protocol.unhandle('http');
        helper.destroy();
        movingKeptData = false;
    }
}

// one window: starting the app again brings the open one to the front. A window started by a new start of the launcher
// (it has servers of its own) replaces this one instead: this window's servers are gone, or the launcher would not
// have started new ones (tools\launcher.js, closeWindowOfEarlierStart)
if (!app.requestSingleInstanceLock({ replaces: connection !== null })) {
    app.quit();
} else {
    let mainWindow = null;
    app.on('second-instance', (event, argv, workingDirectory, additionalData) => {
        if (additionalData?.replaces === true) {
            // after this handler has answered the new window: one that gets no answer takes the window's place
            // itself, as if none were open
            logWindow('a new start of the app takes this window\'s place');
            setTimeout(() => app.exit(0), 250);
            return;
        }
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
    // every window the app opens, not only the first
    app.on('web-contents-created', (event, contents) => {
        contents.on('context-menu', (menuEvent, params) => showTextFieldMenu(contents, params));
    });
    // a page of the game, or one of the window's helper programs (graphics, network), stopping: the reason is Electron's
    // own word for it (crashed, oom for out of memory, killed, launch-failed, ...). One that ended as it should
    // (clean-exit, as when a page is closed) is not worth a line.
    app.on('render-process-gone', (event, contents, details) => {
        if (details.reason !== 'clean-exit') {
            logWindow(`a page of the app stopped: ${details.reason} (exit code ${details.exitCode})`);
        }
    });
    app.on('child-process-gone', (event, details) => {
        if (details.reason !== 'clean-exit') {
            logWindow(`the window's ${details.type} program stopped: ${details.reason} (exit code ${details.exitCode})`);
        }
    });
    app.on('quit', (event, exitCode) => logWindow(`window program ended (exit code ${exitCode})`));
    app.whenReady().then(async () => {
        limitPermissions();
        sendAccessKey();
        await moveKeptDataToTheAppsAddress();
        mainWindow = createWindow();
    });
    app.on('window-all-closed', () => {
        // not for the hidden window of moveKeptDataToTheAppsAddress, which may report after the app's window is open
        if (!movingKeptData && BrowserWindow.getAllWindows().length === 0) {
            app.quit();
        }
    });
}
