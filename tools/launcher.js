/* eslint-disable no-console */
// SWU Desktop launcher: starts the local game server (engine) and the client, opens the app in its own window (an
// Electron program, tools\app-window), and stops both again when that window is closed. Everything runs on this
// computer; nothing is published anywhere.
//
//     tools\node26\node.exe tools\launcher.js            (normal start; "SWU_Desktop.vbs" runs this without a console)
//     tools\node26\node.exe tools\launcher.js --no-window  (servers only: open http://localhost:38917 yourself)
//     tools\node26\node.exe tools\launcher.js --dev-client (the client's development server, even when its build is current)
//
// Logs go to logs\engine.log, logs\client.log and logs\launcher.log.

const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');

const root = path.resolve(__dirname, '..');
const engineDir = path.join(root, 'engine');
const clientDir = path.join(root, 'client');
const logsDir = path.join(root, 'logs');
// the app window: Electron (tools\app-window), whose data is kept in .app-data. Only when it is missing does the
// app open in Edge or Chrome as before, with their profile in .app-profile.
// An installed copy has the window as a program of its own (tools\app-window\runtime, made by tools\package); this
// folder runs it from Electron's development package instead.
// On a Mac the installed window is "SWU Desktop.app" there, made by tools/mac/starter.js (see tools/mac/window-app.js).
const isMac = process.platform === 'darwin';
const appWindowDir = path.join(root, 'tools', 'app-window');
const packagedWindowExe = isMac
    ? path.join(appWindowDir, 'runtime', 'SWU Desktop.app', 'Contents', 'MacOS', 'Electron')
    : path.join(appWindowDir, 'runtime', 'SWU Desktop Window.exe');
const isPackagedWindow = fs.existsSync(packagedWindowExe);
const electronExe = isPackagedWindow ? packagedWindowExe : path.join(appWindowDir, 'node_modules', 'electron', 'dist',
    ...(isMac ? ['Electron.app', 'Contents', 'MacOS', 'Electron'] : ['electron.exe']));
const usesElectron = fs.existsSync(electronExe);
const edgeProfileDir = path.join(root, '.app-profile');
const profileDir = usesElectron ? path.join(root, '.app-data') : edgeProfileDir;
const nodeExe = process.execPath;
// the app's own ports, unusual ones (tools\app-ports.js); the development servers keep 9500 and 3000
const appPorts = require('./app-ports');
const enginePort = appPorts.gameServerPort;
const clientPort = appPorts.interfacePort;
const appUrl = `${appPorts.interfaceOrigin}/`;
const noWindow = process.argv.includes('--no-window');
// an installed copy updates itself before it starts (tools\update\updater.js); "SWU Desktop.exe" swaps the parts in
const updater = require('./update/updater');
// the card data is never shipped: each copy downloads it from FFG (tools\card-data.js)
const cardData = require('./card-data');
// (on a Mac, tools/mac/starter.js does; an installed Mac copy is the one with version.json)
const starterExe = path.join(root, 'SWU Desktop.exe');
const macStarter = path.join(root, 'tools', 'mac', 'starter.js');
const isInstalledCopy = isMac ? fs.existsSync(path.join(root, 'version.json')) : fs.existsSync(starterExe);
const checksForUpdates = isInstalledCopy && !process.argv.includes('--no-update');

fs.mkdirSync(logsDir, { recursive: true });

/**
 * One start at a time. A second click while the first start is still under way (an update downloading before the
 * servers start, say) would empty the update's download folder under it and race it for the servers' ports, and both
 * would fail. So the start that holds logs\starting.lock goes on, and a later one only brings its window to the front
 * and ends. The lock is let go once the app is ready (or the start ends); a lock whose start is gone, or older than
 * any start takes, is taken over.
 */
const startLock = path.join(logsDir, 'starting.lock');
const startLockMaxAgeMs = 60 * 60 * 1000;

function isRunning(pid) {
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return error.code === 'EPERM';
    }
}

/** The pid of another start that is still under way, or null once this start holds the lock. */
function takeStartLock() {
    for (let attempt = 0; attempt < 3; attempt++) {
        try {
            fs.writeFileSync(startLock, String(process.pid), { flag: 'wx' });
            return null;
        } catch (error) {
            if (error.code !== 'EEXIST') {
                return null; // the lock cannot be kept here: start as before
            }
        }
        let holder = 0;
        let age = Infinity;
        try {
            holder = Number(fs.readFileSync(startLock, 'utf8').trim());
            age = Date.now() - fs.statSync(startLock).mtimeMs;
        } catch {
            // let go while it was read: try again
        }
        if (holder > 0 && holder !== process.pid && age < startLockMaxAgeMs && isRunning(holder)) {
            return holder;
        }
        fs.rmSync(startLock, { force: true });
    }
    return null;
}

function releaseStartLock() {
    try {
        if (fs.readFileSync(startLock, 'utf8').trim() === String(process.pid)) {
            fs.rmSync(startLock, { force: true });
        }
    } catch {
        // not held
    }
}

const otherStart = takeStartLock();
if (otherStart !== null) {
    // the first start's log is left whole: this one only adds a line to it
    fs.appendFileSync(path.join(logsDir, 'launcher.log'), `${new Date().toISOString()} another start is under way (pid ${otherStart}): this one ends\n`);
    bringWindowToFront();
    process.exit(0);
}
process.on('exit', releaseStartLock);

const launcherLog = fs.createWriteStream(path.join(logsDir, 'launcher.log'), { flags: 'w' });
function log(message) {
    const line = `${new Date().toISOString()} ${message}`;
    console.log(line);
    launcherLog.write(line + '\n');
}

/**
 * The secret the interface and the game server sign the player's session with: made for this copy of the app the
 * first time it starts and kept in .app-data, so no two copies share one (the one in the .env files is only a
 * default for development). Both servers must use the same one, so it is given only when this launcher starts both.
 */
function sessionSecret() {
    const file = path.join(root, '.app-data', 'session-secret');
    try {
        const kept = fs.readFileSync(file, 'utf8').trim();
        if (kept.length >= 32) {
            return kept;
        }
    } catch {
        // not made yet
    }
    const secret = require('crypto').randomBytes(32).toString('base64');
    try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, secret);
    } catch (error) {
        log(`could not keep the session secret (${error.message}); players sign in again next start`);
    }
    return secret;
}

const childEnv = {
    ...process.env,
    NODE_ENV: 'development',
    // lets the player choose the name they are shown under (there are no accounts in a local install)
    LOCAL_PLAYER_NAMES: 'true',
    // the game server answers this computer only: nothing on the network can reach it, and Windows' firewall has no
    // reason to ask about it
    GAME_NODE_LISTEN_ADDRESS: '127.0.0.1',
    // the client's and engine's own scripts expect `node` on the PATH
    PATH: `${path.dirname(nodeExe)}${path.delimiter}${process.env.PATH ?? ''}`,
    // the app's ports (tools\app-ports.js), over the development ones in the .env files: the game server listens on its
    // own and takes the interface's address as its own (invites, which pages may use it); the interface is told the
    // game server's (its build has it built in, see tools\build-client.cmd)
    GAME_NODE_SOCKET_IO_PORT: String(enginePort),
    ADDITIONAL_CORS_ORIGINS: appPorts.interfaceOrigin,
    CLIENT_BASE_URL: appPorts.interfaceOrigin,
    NEXT_PUBLIC_ROOT_URL: appPorts.gameServerUrl,
    NEXTAUTH_URL: appPorts.interfaceOrigin,
};

/**
 * What the loading page (tools\loading.html) shows while the app starts: a card data download the start waits for
 * ({ step, value, total }, see tools\card-data.js), an update downloading ({ value, total } in bytes) or being
 * installed ({ installing: true }), and an error that stops the start. It reads it from
 * http://127.0.0.1:38919/start-status (tools\app-ports.js), which answers this computer only and closes once the app is
 * ready.
 */
const startStatusPort = appPorts.startStatusPort;
const startStatus = { cardData: null, update: null, error: null };
let startStatusServer = null;

function serveStartStatus() {
    if (startStatusServer) {
        return;
    }
    startStatusServer = http.createServer((request, response) => {
        if (request.method !== 'GET' || request.url !== '/start-status') {
            response.writeHead(404).end();
            return;
        }
        // the loading page is a file: its requests come from no site, so any is let read this
        response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
        response.end(JSON.stringify(startStatus));
    });
    // a second start while the app is open: the first one's page is already served
    startStatusServer.on('error', (error) => log(`start status: not served (${error.message})`));
    startStatusServer.listen(startStatusPort, '127.0.0.1');
}

function stopServingStartStatus() {
    startStatusServer?.close();
    startStatusServer = null;
}

/** Servers this launcher started (and so stops again); one that was already running is left alone. */
const owned = [];

function isPortOpen(port, host = '127.0.0.1') {
    return new Promise((resolve) => {
        const socket = net.connect({ port, host });
        socket.setTimeout(1000);
        socket.once('connect', () => {
            socket.destroy();
            resolve(true);
        });
        const closed = () => {
            socket.destroy();
            resolve(false);
        };
        socket.once('error', closed);
        socket.once('timeout', closed);
    });
}

async function waitForPort(port, name, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (await isPortOpen(port)) {
            return true;
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
    }
    log(`${name} did not start listening on port ${port} within ${Math.round(timeoutMs / 1000)}s`);
    return false;
}

/**
 * Another program on the ports this app needs. The window asks for localhost, which may reach either address below,
 * so a development server of something else (on ::1, say) would be opened as if it were this app, and a server that
 * answers there is taken as this app's own only once it says so: the interface by its page title, the game server by
 * its health check. One that is slow to answer (the development server compiling its first page) counts as its own.
 */
const localAddresses = ['127.0.0.1', '::1'];

async function answersAsOwn(url, isOwn) {
    try {
        const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
        return isOwn(await response.text());
    } catch (error) {
        return error.name === 'TimeoutError';
    }
}

const isOwnClient = (base) => answersAsOwn(`${base}/`, (page) => page.includes('<title>SWU Desktop</title>'));
const isOwnEngine = (base) => answersAsOwn(`${base}/api/health`, (body) => {
    try {
        return JSON.parse(body).success === true;
    } catch {
        return false;
    }
});

/** The program listening on `port` at `host`, as a person would know it ("node: next dev", pid), or null. */
function programListeningOn(port, host) {
    const atHost = (address) => [`${host.includes(':') ? `[${host}]` : host}:${port}`, `*:${port}`, `0.0.0.0:${port}`, `[::]:${port}`].includes(address);
    try {
        let pid = null;
        let name = null;
        if (isMac) {
            // lsof -F: a p (process) and c (command) line, then an n line for each address it listens on
            let current = {};
            const output = execFileSync('/usr/sbin/lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fpcn'], { encoding: 'utf8', timeout: 10000 });
            for (const line of output.split('\n')) {
                if (line.startsWith('p')) {
                    current = { pid: Number(line.slice(1)) };
                } else if (line.startsWith('c')) {
                    current.name = line.slice(1);
                } else if (line.startsWith('n') && pid == null && atHost(line.slice(1))) {
                    ({ pid, name } = current);
                }
            }
            if (pid != null) {
                const command = execFileSync('/bin/ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', timeout: 10000 }).trim();
                name = command ? command.slice(0, 160) : name;
            }
        } else {
            const output = execFileSync('netstat', ['-ano'], { encoding: 'utf8', timeout: 10000, windowsHide: true });
            for (const line of output.split('\n')) {
                const [protocol, local, , state, id] = line.trim().split(/\s+/);
                if (protocol === 'TCP' && state === 'LISTENING' && atHost(local)) {
                    pid = Number(id);
                    break;
                }
            }
            if (pid != null) {
                const row = execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8', timeout: 10000, windowsHide: true });
                name = /^"([^"]+)"/.exec(row.trim())?.[1] ?? null;
            }
        }
        return pid == null ? null : `${name ?? 'a program'} (process ${pid})`;
    } catch {
        return null;
    }
}

/** Another program that answers on `port` where the window would look for this app's `what`; null if there is none. */
async function otherProgramOn(port, what, isOwn) {
    for (const host of localAddresses) {
        if (await isPortOpen(port, host) && !(await isOwn(`http://${host.includes(':') ? `[${host}]` : host}:${port}`))) {
            return { port, what, host, program: programListeningOn(port, host) };
        }
    }
    return null;
}

/**
 * Stops a program and the programs it started (the game server runs its simulations as programs of their own). On a
 * Mac each server runs in a process group of its own (see startServer), which is stopped whole.
 */
function stopProcessTree(pid) {
    if (!isMac) {
        execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
        return;
    }
    try {
        process.kill(-pid, 'SIGKILL');
    } catch {
        process.kill(pid, 'SIGKILL');
    }
}

function startServer(name, args, cwd, logFile, extraEnv = {}) {
    const out = fs.openSync(path.join(logsDir, logFile), 'w');
    const child = spawn(nodeExe, args, { cwd, env: { ...childEnv, ...extraEnv }, stdio: ['ignore', out, out], windowsHide: true, detached: isMac });
    child.on('exit', (code) => log(`${name} exited (code ${code})`));
    owned.push({ name, child });
    log(`${name} starting (pid ${child.pid})`);
}

/** Starts the engine (after the card data is ready); false if it cannot start. */
async function ensureEngine() {
    if (await isPortOpen(enginePort)) {
        log(`engine already running on port ${enginePort}`);
        return true;
    }
    if (!fs.existsSync(path.join(engineDir, 'build', 'server', 'gamenode'))) {
        log('building the engine (first start only)');
        execFileSync(nodeExe, ['scripts/build-server.js'], { cwd: engineDir, env: childEnv, stdio: 'ignore' });
    }
    const cards = await cardData.prepare(root, engineDir, log, (progress) => {
        startStatus.cardData = progress;
    });
    startStatus.cardData = null;
    if (!cards) {
        startStatus.error = 'The card data could not be downloaded from FFG. Check the internet connection, then close this window and start SWU Desktop again. (Details: logs\\card-data.log next to the app.)';
        return false;
    }
    startServer('engine', ['./build/server/gamenode'], engineDir, 'engine.log', { SWU_CARD_DATA_DIR: cards.dir });
    refreshCardData = cards.refresh;
    return true;
}

/** Downloads newer card data for the next start, if the copy in use is old; set once the engine has started. */
let refreshCardData = () => {};

/** Where tools\build-client.cmd puts the client's production build, apart from the development server's .next. */
const clientBuildDir = '.next-prod';

/** When anything at `target` (a file, or a folder and all inside it) was last changed; 0 if it is not there. */
function lastChanged(target) {
    let stat;
    try {
        stat = fs.statSync(target);
    } catch {
        return 0;
    }
    if (!stat.isDirectory()) {
        return stat.mtimeMs;
    }
    let newest = 0;
    for (const entry of fs.readdirSync(target)) {
        newest = Math.max(newest, lastChanged(path.join(target, entry)));
    }
    return newest;
}

/**
 * Whether the client's production build is there and no older than the client's source. The build is far lighter on
 * the processor than the development server (nothing is compiled while you play, and React runs without its
 * development checks), so it is used whenever it is current; after a change to the source the development server
 * serves the app until tools\build-client.cmd has been run again.
 */
function clientBuildIsCurrent() {
    const built = lastChanged(path.join(clientDir, clientBuildDir, 'BUILD_ID'));
    if (built === 0) {
        log('client: no production build (tools\\build-client.cmd makes one): using the development server');
        return false;
    }
    const sources = ['src', path.join('scripts', 'localAppModeLoader.js'), 'next.config.mjs', 'package.json', '.env.local', '.env.production'];
    const changed = Math.max(...sources.map((source) => lastChanged(path.join(clientDir, source))));
    if (changed > built) {
        log('client: the source is newer than the production build (run tools\\build-client.cmd): using the development server');
        return false;
    }
    return true;
}

/** Whether the client was started from its production build, whose pages need no warming up. */
let clientIsBuilt = false;

async function ensureClient() {
    if (await isPortOpen(clientPort)) {
        log(`client already running on port ${clientPort}`);
        return;
    }
    // an installed copy of the app (see tools\package) has only the client's built server, not its source
    if (fs.existsSync(path.join(clientDir, 'server.js'))) {
        clientIsBuilt = true;
        log('client: starting the built server');
        startServer('client', ['server.js'], clientDir, 'client.log', {
            NODE_ENV: 'production', NEXT_DIST_DIR: clientBuildDir, PORT: String(clientPort), HOSTNAME: '127.0.0.1',
        });
        return;
    }
    const next = path.join('node_modules', 'next', 'dist', 'bin', 'next');
    clientIsBuilt = !process.argv.includes('--dev-client') && clientBuildIsCurrent();
    if (clientIsBuilt) {
        log('client: starting the production build');
        startServer('client', [next, 'start', '-p', String(clientPort), '-H', '127.0.0.1'], clientDir, 'client.log', { NODE_ENV: 'production', NEXT_DIST_DIR: clientBuildDir });
    } else {
        startServer('client', [next, 'dev', '-p', String(clientPort), '-H', '127.0.0.1'], clientDir, 'client.log');
    }
}

/** The client compiles each page the first time it is asked for; ask for the main ones now so the app opens quickly. */
function warmUp(pagePath) {
    return new Promise((resolve) => {
        const request = http.get(`http://127.0.0.1:${clientPort}${pagePath}`, (response) => {
            response.resume();
            response.on('end', resolve);
        });
        request.on('error', resolve);
        request.setTimeout(180000, () => {
            request.destroy();
            resolve();
        });
    });
}

function findBrowser() {
    const candidates = [
        path.join(process.env['ProgramFiles(x86)'] ?? '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(process.env.ProgramFiles ?? '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(process.env.ProgramFiles ?? '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(process.env['ProgramFiles(x86)'] ?? '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(process.env.LOCALAPPDATA ?? '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    ];
    return candidates.find((candidate) => candidate && fs.existsSync(candidate)) ?? null;
}

/**
 * Where the app window opens: the full height of the main screen's work area (the screen less the taskbar), as wide
 * as a 16:9 table needs and no wider than the screen, centred. The browser would otherwise reuse whatever size it was
 * given on the command line last time, so this is worked out on every start.
 */
function appWindowBounds() {
    const fallback = { x: 40, y: 20, width: 1600, height: 960 };
    try {
        const script = 'Add-Type -AssemblyName System.Windows.Forms; $a = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea; "$($a.X),$($a.Y),$($a.Width),$($a.Height)"';
        const output = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', timeout: 10000, windowsHide: true });
        const [x, y, width, height] = output.trim().split(',').map(Number);
        if (![x, y, width, height].every(Number.isFinite) || width < 800 || height < 500) {
            return fallback;
        }
        const windowWidth = Math.min(width, Math.round(height * 16 / 9));
        return { x: x + Math.round((width - windowWidth) / 2), y, width: windowWidth, height };
    } catch (error) {
        log(`could not read the screen size (${error.message}): using ${fallback.width}x${fallback.height}`);
        return fallback;
    }
}

/**
 * The first time the Electron window starts, it takes over the decks, settings and player name that the Edge window
 * kept (its profile's local storage, which Electron stores the same way). The Edge profile is left as it was.
 */
function carryOverEdgeData() {
    const target = path.join(profileDir, 'Local Storage');
    if (fs.existsSync(target)) {
        return;
    }
    const source = ['Profile 1', 'Default'].map((name) => path.join(edgeProfileDir, name, 'Local Storage')).find((candidate) => fs.existsSync(candidate));
    if (!source) {
        return;
    }
    if (fs.existsSync(path.join(edgeProfileDir, 'lockfile'))) {
        log('an Edge app window is still open: decks and settings are carried over the next time the app starts');
        return;
    }
    try {
        fs.mkdirSync(profileDir, { recursive: true });
        fs.cpSync(source, target, { recursive: true, filter: (file) => path.basename(file) !== 'LOCK' });
        log(`carried decks and settings over from ${path.relative(root, source)}`);
    } catch (error) {
        fs.rmSync(target, { recursive: true, force: true });
        log(`could not carry decks and settings over from the Edge window: ${error.message}`);
    }
}

function openAppWindow() {
    if (usesElectron) {
        carryOverEdgeData();
        log('opening the app window');
        const env = { ...process.env, SWU_ROOT: root };
        delete env.ELECTRON_RUN_AS_NODE;
        return spawn(electronExe, isPackagedWindow ? [] : [appWindowDir], { stdio: 'ignore', env, cwd: root });
    }

    const browser = isMac ? null : findBrowser();
    const loadingPage = require('url').pathToFileURL(path.join(root, 'tools', 'loading.html')).href;
    if (!browser) {
        log('no app window, Edge or Chrome found: opening the default browser instead (close this launcher with tools\\stop.cmd)');
        if (isMac) {
            spawn('/usr/bin/open', [loadingPage], { detached: true, stdio: 'ignore' }).unref();
        } else {
            spawn('cmd', ['/c', 'start', '', loadingPage], { detached: true, stdio: 'ignore' });
        }
        return null;
    }

    const bounds = appWindowBounds();
    log(`opening the app window with ${path.basename(browser)} at ${bounds.width}x${bounds.height}`);
    return spawn(browser, [
        `--app=${loadingPage}`,
        `--user-data-dir=${profileDir}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-background-mode',
        `--window-size=${bounds.width},${bounds.height}`,
        `--window-position=${bounds.x},${bounds.y}`,
    ], { stdio: 'ignore' });
}

/**
 * Whether an app window is open: it holds this file in its profile open, and Windows removes it when it exits. On a
 * Mac the window marks its profile with a link to "<computer>-<its process id>" instead, which stays after a crash, so
 * that process must still be running.
 */
function appBrowserIsRunning() {
    if (!isMac) {
        return fs.existsSync(path.join(profileDir, 'lockfile'));
    }
    try {
        const pid = Number(fs.readlinkSync(path.join(profileDir, 'SingletonLock')).split('-').pop());
        return pid > 0 && isRunning(pid);
    } catch {
        return false;
    }
}

/**
 * Brings the open app window to the front, if there is one: the window program started again hands over to the open
 * one (tools\app-window\main.js, 'second-instance') and ends at once. Only the Electron window can be reached so.
 */
function bringWindowToFront() {
    if (!usesElectron || !appBrowserIsRunning()) {
        return;
    }
    const env = { ...process.env, SWU_ROOT: root };
    delete env.ELECTRON_RUN_AS_NODE;
    spawn(electronExe, isPackagedWindow ? [] : [appWindowDir], { stdio: 'ignore', env, cwd: root, detached: true }).unref();
}

let shuttingDown = false;
function shutdown(reason) {
    if (shuttingDown) {
        return;
    }
    shuttingDown = true;
    log(`shutting down (${reason})`);
    // a card data download for the next start is left unfinished: the next start tries again
    cardData.stop();
    for (const { name, child } of owned) {
        if (child.exitCode == null) {
            try {
                stopProcessTree(child.pid);
                log(`stopped ${name}`);
            } catch {
                // already gone
            }
        }
    }
    launcherLog.end(() => process.exit(0));
}

/**
 * Hands over to "SWU Desktop.exe" with `mode` (--apply-update or --rollback): it waits for this launcher to end,
 * swaps the app's parts, and starts the launcher again.
 */
function handOverToStarter(mode) {
    const [program, args] = isMac ? [nodeExe, [macStarter]] : [starterExe, []];
    log(`update: handing over to ${path.basename(args[0] ?? program)} ${mode}`);
    spawn(program, [...args, mode, String(process.pid)], { cwd: root, detached: true, stdio: 'ignore' }).unref();
}

/** Closes the app window (its files are about to be swapped, or the release it runs is put back). */
function closeAppWindow(appWindow) {
    if (appWindow && appWindow.exitCode == null && appWindow.pid) {
        try {
            stopProcessTree(appWindow.pid);
        } catch {
            // already gone
        }
    }
}

process.on('SIGINT', () => shutdown('interrupted'));
process.on('SIGTERM', () => shutdown('terminated'));

(async () => {
    log(`SWU Desktop starting from ${root}`);
    let appWindow = null;
    let windowOpenedAt = 0;
    function showAppWindow() {
        if (!appWindow && !noWindow) {
            windowOpenedAt = Date.now();
            appWindow = openAppWindow();
        }
    }

    // another program on this app's ports would be opened as the app: the window says which, and nothing starts
    const otherPrograms = await Promise.all([otherProgramOn(clientPort, 'interface', isOwnClient), otherProgramOn(enginePort, 'game server', isOwnEngine)]);
    const other = otherPrograms.find(Boolean);
    if (other) {
        log(`port ${other.port} (${other.host}) is used by another program: ${other.program ?? 'not found'}`);
        startStatus.error = `Another program on this computer is using port ${other.port}, which SWU Desktop needs for its ${other.what}`
            + `${other.program ? `: ${other.program}` : ''}. Close that program (or stop its server), then start SWU Desktop again.`;
        serveStartStatus();
        showAppWindow();
        if (appWindow) {
            appWindow.on('exit', () => shutdown('the app window was closed'));
        } else {
            shutdown(`port ${other.port} is in use`);
        }
        return;
    }

    // a server that is already running was started with the .env files' secret: the other one must use it too
    const [engineRunning, clientRunning] = await Promise.all([isPortOpen(enginePort), isPortOpen(clientPort)]);
    if (checksForUpdates) {
        const appIsOpen = engineRunning || clientRunning || appBrowserIsRunning();
        // an update downloads before anything starts: the window opens at once and shows how far it is, rather than
        // nothing showing for a minute or more
        const ready = await updater.prepareUpdate(root, log, (progress) => {
            startStatus.update = progress;
            if (!appIsOpen) {
                serveStartStatus();
                showAppWindow();
            }
        });
        startStatus.update = null;
        if (appWindow && appWindow.exitCode != null) {
            // the window was closed while the update downloaded: the app is not wanted now, and a release that is
            // ready is swapped in at the next start
            shutdown('the app window was closed');
            return;
        }
        if (ready) {
            if (appIsOpen) {
                log('update: the app is already open, so the release is swapped in at its next start');
            } else {
                if (appWindow) {
                    // the window's own files are swapped too: it closes, and the starter opens the app again after
                    startStatus.update = { installing: true };
                    await new Promise((resolve) => setTimeout(resolve, 1500));
                    closeAppWindow(appWindow);
                }
                stopServingStartStatus();
                handOverToStarter('--apply-update');
                launcherLog.end(() => process.exit(0));
                return;
            }
        }
    }
    if (!engineRunning && !clientRunning) {
        childEnv.NEXTAUTH_SECRET = sessionSecret();
    } else {
        log('a server was already running: the session secret of the .env files is used');
    }
    // the window opens while the engine starts: the first start downloads the card data before it can
    serveStartStatus();
    const engineStarting = ensureEngine().catch((error) => {
        log(`engine could not start: ${error.stack}`);
        return false;
    });
    await ensureClient();

    // the window may be open already, from an update download that did not complete
    showAppWindow();
    if (appWindow) {
        appWindow.on('exit', () => {
            // a start while an app window is already open hands the new window over to that browser and returns at once
            const handedOver = Date.now() - windowOpenedAt < 5000 && appBrowserIsRunning();
            if (!handedOver) {
                shutdown('the app window was closed');
            } else if (owned.length === 0) {
                shutdown('the app is already open');
            } else {
                // a window had outlived its servers (they were stopped, or the computer woke without them): the servers
                // started here now serve it, until the last app window is closed
                log('an app window was already open: serving it until it is closed');
                const watch = setInterval(() => {
                    if (!appBrowserIsRunning()) {
                        clearInterval(watch);
                        shutdown('the app window was closed');
                    }
                }, 2000);
            }
        });
    }

    const engineUp = await engineStarting && await waitForPort(enginePort, 'engine', 120000);
    const clientUp = await waitForPort(clientPort, 'client', 120000);
    if (!engineUp || !clientUp) {
        log('could not start - see logs\\engine.log and logs\\client.log');
        startStatus.error ??= 'SWU Desktop could not start. The files in the logs folder next to the app say why (engine.log, client.log).';
        if (checksForUpdates && updater.isUnconfirmed(root)) {
            // the release just swapped in does not start: the copy goes back to the one it had
            closeAppWindow(appWindow);
            handOverToStarter('--rollback');
            shutdown('the new release did not start');
            return;
        }
        if (!appWindow) {
            shutdown('start failed');
        }
        return;
    }

    // the development server compiles a page when it is first asked for; the production build has them ready
    for (const pagePath of clientIsBuilt ? [] : ['/', '/lobby', '/GameBoard']) {
        await warmUp(pagePath);
    }
    log(`ready: ${appUrl}`);
    releaseStartLock();
    stopServingStartStatus();
    refreshCardData();
    if (checksForUpdates) {
        updater.confirm(root, log);
    }

    if (!appWindow && owned.length === 0) {
        shutdown('nothing to keep running');
    }
})().catch((error) => {
    log(`launcher error: ${error.stack}`);
    shutdown('error');
});
