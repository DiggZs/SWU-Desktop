/* eslint-disable no-console */
// SWU Desktop launcher: starts the local game server (engine) and the client, opens the app in its own window (an
// Electron program, tools\app-window), and stops both again when that window is closed. Everything runs on this
// computer; nothing is published anywhere.
//
//     tools\node26\node.exe tools\launcher.js            (normal start; "SWU_Desktop.vbs" runs this without a console)
//     tools\node26\node.exe tools\launcher.js --dev-client (the client's development server, even when its build is current)
//
// The servers listen on 127.0.0.1 at ports picked free at each start, and answer only the app's window: each start makes
// a new access key that only the servers and the window get (tools\server-guard.js, tools\app-ports.js).
//
// Logs go to logs\engine.log, logs\client.log, logs\launcher.log and logs\window.log (the window's own). Each start
// begins them anew and keeps the ones of the start before it as <name>.previous.log, so what the app wrote before it
// stopped can still be read after it has been opened again.

const { spawn, execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');

const root = path.resolve(__dirname, '..');
const engineDir = path.join(root, 'engine');
const clientDir = path.join(root, 'client');
const logsDir = path.join(root, 'logs');
// the app window: Electron (tools\app-window), whose data is kept in .app-data.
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
// where the Edge window of early releases kept its profile: the Electron window takes its decks over once
const edgeProfileDir = path.join(root, '.app-profile');
const profileDir = path.join(root, '.app-data');
const nodeExe = process.execPath;
// the addresses the window shows the app at (tools\app-ports.js); the servers' own ports are picked at each start
const appPorts = require('./app-ports');
const appUrl = `${appPorts.interfaceOrigin}/`;
// loaded into both servers: it lets only the app's window in (see there)
const serverGuard = path.join(root, 'tools', 'server-guard.js');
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
 * One launcher at a time for this copy of the app, for as long as it runs: it holds a named pipe (a socket file on a
 * Mac), which the system lets go when the launcher ends, however it ends. A second start while one runs (a second
 * click, the app already open) only brings the open window to the front and ends. Without this it would start a
 * second pair of servers, and race the first start for its update download folder.
 */
function launcherLockAddress() {
    const id = crypto.createHash('sha256').update(root.toLowerCase()).digest('hex').slice(0, 16);
    return isMac ? path.join(os.tmpdir(), `swu-desktop-${id}.sock`) : `\\\\.\\pipe\\swu-desktop-${id}`;
}

let launcherLock = null;

/** Whether this launcher now holds the lock. */
function takeLauncherLock() {
    const address = launcherLockAddress();
    const listen = () => new Promise((resolve) => {
        const server = net.createServer((connection) => connection.destroy());
        server.once('error', (error) => resolve(error.code === 'EADDRINUSE' ? null : 'unavailable'));
        server.listen(address, () => resolve(server));
    });
    // a Mac's socket file stays when its launcher crashed: one nobody answers on is taken over
    const isAnswered = () => new Promise((resolve) => {
        const socket = net.connect(address);
        socket.once('connect', () => {
            socket.destroy();
            resolve(true);
        });
        socket.once('error', () => resolve(false));
    });
    return (async () => {
        let server = await listen();
        if (server === null && isMac && !(await isAnswered())) {
            fs.rmSync(address, { force: true });
            server = await listen();
        }
        if (server === null) {
            return false;
        }
        if (server !== 'unavailable') {
            server.unref();
            launcherLock = server;
        }
        // (a lock that cannot be made here: start as before)
        return true;
    })();
}

// opened at once, not in the background as a stream opens a file by itself: on a first start the log is emptied below
// (truncateSync), which failed when it came before the file was made, and the app did not start
const launcherLogFile = path.join(logsDir, 'launcher.log');
const launcherLog = fs.createWriteStream(launcherLogFile, { fd: fs.openSync(launcherLogFile, 'a') });
function log(message) {
    const line = `${new Date().toISOString()} ${message}`;
    console.log(line);
    launcherLog.write(line + '\n');
}

/** The logs of one start: this launcher's, the two servers' and the window's (tools\app-window\main.js writes that one). */
const startLogs = ['launcher.log', 'engine.log', 'client.log', 'window.log'];

/**
 * Keeps the logs of the start before this one as <name>.previous.log, before this start empties them, and returns
 * whether that start closed down as it should. It did not if it was ended from outside (its programs stopped by
 * something else, the computer switched off) or crashed: then its launcher never wrote that it was shutting down.
 */
function keepPreviousLogs() {
    let endedNormally = true;
    for (const name of startLogs) {
        const file = path.join(logsDir, name);
        try {
            if (name === 'launcher.log') {
                const previous = fs.readFileSync(file, 'utf8');
                // a start that got as far as its servers says so; one that only brought the open window forward does not
                endedNormally = !previous.includes(' starting (pid ') || /shutting down \(|update: handing over to /.test(previous);
            }
            fs.copyFileSync(file, path.join(logsDir, name.replace(/\.log$/, '.previous.log')));
        } catch {
            // no such log yet (a first start), or it cannot be read: nothing to keep
        }
    }
    return endedNormally;
}

/** How a program this launcher started ended, for the log: its exit code, and the signal that ended it if one did. */
function describeExit(code, signal) {
    return signal ? `signal ${signal}` : `code ${code}`;
}

/**
 * The secret the interface and the game server sign the player's session with: made for this copy of the app the
 * first time it starts and kept in .app-data, so no two copies share one (the one in the .env files is only a
 * default for development).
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
    const secret = crypto.randomBytes(32).toString('base64');
    try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, secret);
    } catch (error) {
        log(`could not keep the session secret (${error.message}); players sign in again next start`);
    }
    return secret;
}

/**
 * A port nothing on this computer listens on now, for one of the servers. It is picked below 49152, where Windows and
 * macOS take the ports they hand programs for a moment (each outgoing connection takes one), so none of those can
 * land on it between now and when the server starts; a port that cannot be opened (another program's, or one Windows
 * keeps for Hyper-V) is passed over.
 */
async function freePort(taken) {
    const canListen = (port) => new Promise((resolve) => {
        const probe = net.createServer();
        probe.once('error', () => resolve(false));
        probe.listen({ port, host: '127.0.0.1', exclusive: true }, () => probe.close(() => resolve(true)));
    });
    for (let attempt = 0; attempt < 100; attempt++) {
        const port = crypto.randomInt(20000, 49000);
        if (!taken.includes(port) && await canListen(port)) {
            return port;
        }
    }
    throw new Error('no free port found for the servers');
}

/** What this start's servers and window share: their ports and the access key that only they have. */
const connection = { interfacePort: 0, gameServerPort: 0, startStatusPort: 0, accessKey: crypto.randomBytes(32).toString('base64url') };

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
    // the app's addresses (tools\app-ports.js), over the development ones in the .env files: the game server takes the
    // interface's address as its own (invites, which pages may use it); the interface is told the game server's (its
    // build has it built in, see tools\build-client.cmd)
    ADDITIONAL_CORS_ORIGINS: appPorts.interfaceOrigin,
    CLIENT_BASE_URL: appPorts.interfaceOrigin,
    NEXT_PUBLIC_ROOT_URL: appPorts.gameServerUrl,
    NEXTAUTH_URL: appPorts.interfaceOrigin,
};

/** What the guard in each server (tools\server-guard.js) is told: the access key, and the server's own address. */
function guardEnv(appHost) {
    // NODE_OPTIONS reaches the programs a server starts of its own too (the development server's worker); a path in
    // it is quoted, and with forward slashes, which Node reads on Windows as well
    const nodeOptions = `--require "${serverGuard.replace(/\\/g, '/')}"`;
    return {
        NODE_OPTIONS: process.env.NODE_OPTIONS ? `${process.env.NODE_OPTIONS} ${nodeOptions}` : nodeOptions,
        SWU_ACCESS_KEY: connection.accessKey,
        SWU_APP_HOSTS: appHost,
        SWU_APP_ORIGINS: appPorts.interfaceOrigin,
        SWU_LAUNCHER_PID: String(process.pid),
    };
}

/**
 * What the loading page (tools\loading.html) shows while the app starts: an update downloading ({ value, total } in
 * bytes) or being installed ({ installing: true }), and an error that stops the start. It reads it from
 * http://127.0.0.1:<port>/start-status (the window gives the page the port), which answers this computer only and
 * closes once the app is ready.
 */
const startStatus = { update: null, error: null };
let startStatusServer = null;

function serveStartStatus() {
    return new Promise((resolve) => {
        startStatusServer = http.createServer((request, response) => {
            // the loading page is a file: its requests come from no site (Origin null), and are let read this; a page
            // anywhere else is not, nor one whose name was pointed at this computer
            const origin = request.headers.origin;
            if (request.method !== 'GET' || request.url !== '/start-status' || request.headers.host !== `127.0.0.1:${connection.startStatusPort}`
                || (origin !== undefined && origin !== 'null')) {
                response.writeHead(404).end();
                return;
            }
            response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': 'null' });
            response.end(JSON.stringify(startStatus));
        });
        startStatusServer.on('error', (error) => {
            log(`start status: not served (${error.message})`);
            resolve();
        });
        startStatusServer.listen(0, '127.0.0.1', () => {
            connection.startStatusPort = startStatusServer.address().port;
            resolve();
        });
    });
}

function stopServingStartStatus() {
    startStatusServer?.close();
    startStatusServer = null;
}

/** Servers this launcher started (and so stops again). */
const owned = [];

/** Whether the server on `port` is this start's own: its guard answers only to this start's access key. */
function answersAsOwn(port) {
    return new Promise((resolve) => {
        const request = http.get({ host: '127.0.0.1', port, path: '/.swu-desktop/ready', headers: { 'X-SWU-Access': connection.accessKey } }, (response) => {
            let body = '';
            response.on('data', (chunk) => {
                body += chunk;
            });
            response.on('end', () => resolve(response.statusCode === 200 && body === 'ready'));
        });
        request.on('error', () => resolve(false));
        request.setTimeout(5000, () => {
            request.destroy();
            resolve(false);
        });
    });
}

async function waitForServer(port, name, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (await answersAsOwn(port)) {
            return true;
        }
        const server = owned.find((entry) => entry.name === name);
        if (server && server.child.exitCode != null) {
            break;
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
    }
    log(`${name} did not start on port ${port}`);
    return false;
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
    // a server that ends while the app is open was not stopped by this launcher: the log says so, since the window
    // then has nothing to talk to
    child.on('exit', (code, signal) => log(`${name} exited (${describeExit(code, signal)})${shuttingDown ? '' : ' while the app was open: this launcher did not stop it'}`));
    owned.push({ name, child });
    log(`${name} starting (pid ${child.pid})`);
}

/** Starts the engine (after the card data is ready); false if it cannot start. */
async function startEngine() {
    if (!fs.existsSync(path.join(engineDir, 'build', 'server', 'gamenode'))) {
        log('building the engine (first start only)');
        execFileSync(nodeExe, ['scripts/build-server.js'], { cwd: engineDir, env: childEnv, stdio: 'ignore' });
    }
    const cards = await cardData.prepare(root, engineDir, log);
    if (!cards) {
        startStatus.error = 'The card data could not be downloaded from FFG. Check the internet connection, then close this window and start SWU Desktop again. (Details: logs\\card-data.log next to the app.)';
        return false;
    }
    startServer('engine', ['./build/server/gamenode'], engineDir, 'engine.log', {
        ...guardEnv(`localhost:${appPorts.gameServerPort}`),
        SWU_CARD_DATA_DIR: cards.dir,
        GAME_NODE_SOCKET_IO_PORT: String(connection.gameServerPort),
    });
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

function startClient() {
    const port = String(connection.interfacePort);
    const env = guardEnv(`localhost:${appPorts.interfacePort}`);
    // an installed copy of the app (see tools\package) has only the client's built server, not its source
    if (fs.existsSync(path.join(clientDir, 'server.js'))) {
        clientIsBuilt = true;
        log('client: starting the built server');
        startServer('client', ['server.js'], clientDir, 'client.log', { ...env, NODE_ENV: 'production', NEXT_DIST_DIR: clientBuildDir, PORT: port, HOSTNAME: '127.0.0.1' });
        return;
    }
    const next = path.join('node_modules', 'next', 'dist', 'bin', 'next');
    clientIsBuilt = !process.argv.includes('--dev-client') && clientBuildIsCurrent();
    if (clientIsBuilt) {
        log('client: starting the production build');
        startServer('client', [next, 'start', '-p', port, '-H', '127.0.0.1'], clientDir, 'client.log', { ...env, NODE_ENV: 'production', NEXT_DIST_DIR: clientBuildDir });
    } else {
        startServer('client', [next, 'dev', '-p', port, '-H', '127.0.0.1'], clientDir, 'client.log', env);
    }
}

/** The client compiles each page the first time it is asked for; ask for the main ones now so the app opens quickly. */
function warmUp(pagePath) {
    return new Promise((resolve) => {
        const request = http.get({
            host: '127.0.0.1', port: connection.interfacePort, path: pagePath,
            headers: { Host: `localhost:${appPorts.interfacePort}`, 'X-SWU-Access': connection.accessKey },
        }, (response) => {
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

/**
 * The first time the Electron window starts, it takes over the decks, settings and player name that the Edge window
 * of early releases kept (its profile's local storage, which Electron stores the same way). The Edge profile is left
 * as it was.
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

/**
 * Starts the window program. With `withConnection` it is this start's app window: it is told the servers' ports and the
 * access key (tools\app-window\main.js), and a window from an earlier start that is still open closes for it. Without,
 * it only brings the open window to the front.
 */
function spawnWindow(withConnection) {
    const env = { ...process.env, SWU_ROOT: root };
    delete env.ELECTRON_RUN_AS_NODE;
    if (withConnection) {
        Object.assign(env, {
            SWU_ACCESS_KEY: connection.accessKey,
            SWU_INTERFACE_AT: `127.0.0.1:${connection.interfacePort}`,
            SWU_GAME_SERVER_AT: `127.0.0.1:${connection.gameServerPort}`,
            SWU_START_STATUS_PORT: String(connection.startStatusPort),
        });
    }
    return spawn(electronExe, isPackagedWindow ? [] : [appWindowDir], { stdio: 'ignore', env, cwd: root, detached: !withConnection });
}

/**
 * Whether an app window is open: it holds this file in its profile open, and Windows removes it when it exits. On a
 * Mac the window marks its profile with a link to "<computer>-<its process id>" instead, which stays after a crash, so
 * that process must still be running.
 */
function appWindowIsRunning() {
    if (!isMac) {
        return fs.existsSync(path.join(profileDir, 'lockfile'));
    }
    try {
        const pid = Number(fs.readlinkSync(path.join(profileDir, 'SingletonLock')).split('-').pop());
        if (!(pid > 0)) {
            return false;
        }
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return error.code === 'EPERM';
    }
}

/**
 * A window still open from an earlier start whose servers are gone (they were stopped, or the launcher crashed): it
 * cannot reach this start's servers, which are on other ports with another access key, so it closes. The window
 * program started for this start tells it to (tools\app-window\main.js, 'second-instance').
 */
async function closeWindowOfEarlierStart() {
    if (!appWindowIsRunning()) {
        return;
    }
    log('an app window from an earlier start is open: it closes, and this start opens a new one');
    spawnWindow(true);
    const deadline = Date.now() + 15000;
    while (appWindowIsRunning() && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 250));
    }
    if (appWindowIsRunning()) {
        log('the app window of the earlier start did not close');
    }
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
    launcherLock?.close();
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
// Windows: the console this launcher runs in was closed, or the user is signing out
process.on('SIGHUP', () => shutdown('its console was closed'));
process.on('SIGBREAK', () => shutdown('interrupted (break)'));
// a fault in the launcher itself is written down before it closes the app, instead of ending it without a word
process.on('uncaughtException', (error) => {
    log(`launcher error: ${error?.stack ?? error}`);
    shutdown('error');
});
process.on('unhandledRejection', (reason) => {
    log(`launcher error (unhandled rejection): ${reason?.stack ?? reason}`);
    shutdown('error');
});

(async () => {
    if (!(await takeLauncherLock())) {
        // the app is open, or starting: its window comes to the front, if it has one yet
        log('SWU Desktop is already running: its window comes to the front');
        if (appWindowIsRunning()) {
            spawnWindow(false).unref();
        }
        launcherLog.end(() => process.exit(0));
        return;
    }
    // a new log for each start, once this start is the one that runs; the logs of the start before are kept first
    const previousStartEndedNormally = keepPreviousLogs();
    fs.truncateSync(launcherLogFile);
    log(`SWU Desktop starting from ${root}`);
    if (!previousStartEndedNormally) {
        log('the start before this one did not close down itself: it was ended from outside or crashed (its logs are kept as logs\\*.previous.log)');
    }
    if (!fs.existsSync(electronExe)) {
        log(`the app window is missing (${electronExe}): in tools\\app-window run npm install, then node node_modules\\electron\\install.js`);
        shutdown('no app window');
        return;
    }

    await serveStartStatus();
    connection.interfacePort = await freePort([]);
    connection.gameServerPort = await freePort([connection.interfacePort]);
    log(`ports: interface ${connection.interfacePort}, game server ${connection.gameServerPort}, start status ${connection.startStatusPort}`);
    await closeWindowOfEarlierStart();

    let appWindow = null;
    function showAppWindow() {
        if (appWindow) {
            return;
        }
        carryOverEdgeData();
        log('opening the app window');
        appWindow = spawnWindow(true);
        // closed by the player it ends with code 0; anything else is the window program failing or being ended
        appWindow.on('exit', (code, signal) => shutdown(code === 0 ? 'the app window was closed' : `the app window ended by itself, ${describeExit(code, signal)}: see logs\\window.log`));
    }

    if (checksForUpdates) {
        // an update downloads before anything starts: the window opens at once and shows how far it is, rather than
        // nothing showing for a minute or more
        const ready = await updater.prepareUpdate(root, log, (progress) => {
            startStatus.update = progress;
            showAppWindow();
        });
        startStatus.update = null;
        if (shuttingDown) {
            // the window was closed while the update downloaded: the app is not wanted now, and a release that is
            // ready is swapped in at the next start
            return;
        }
        if (ready) {
            if (appWindow) {
                // the window's own files are swapped too: it closes, and the starter opens the app again after
                startStatus.update = { installing: true };
                await new Promise((resolve) => setTimeout(resolve, 1500));
                appWindow.removeAllListeners('exit');
                closeAppWindow(appWindow);
            }
            stopServingStartStatus();
            handOverToStarter('--apply-update');
            launcherLock?.close();
            launcherLog.end(() => process.exit(0));
            return;
        }
    }
    childEnv.NEXTAUTH_SECRET = sessionSecret();
    // the window opens while the engine starts: the first start downloads the card data before it can
    const engineStarting = startEngine().catch((error) => {
        log(`engine could not start: ${error.stack}`);
        return false;
    });
    startClient();
    showAppWindow();

    const engineUp = await engineStarting && await waitForServer(connection.gameServerPort, 'engine', 120000);
    const clientUp = await waitForServer(connection.interfacePort, 'client', 120000);
    if (shuttingDown) {
        return;
    }
    if (!engineUp || !clientUp) {
        log('could not start - see logs\\engine.log and logs\\client.log');
        startStatus.error ??= 'SWU Desktop could not start. The files in the logs folder next to the app say why (engine.log, client.log).';
        if (checksForUpdates && updater.isUnconfirmed(root)) {
            // the release just swapped in does not start: the copy goes back to the one it had
            appWindow.removeAllListeners('exit');
            closeAppWindow(appWindow);
            handOverToStarter('--rollback');
            shutdown('the new release did not start');
        }
        // the window shows the error until it is closed
        return;
    }

    // the development server compiles a page when it is first asked for; the production build has them ready
    for (const pagePath of clientIsBuilt ? [] : ['/', '/lobby', '/GameBoard']) {
        await warmUp(pagePath);
    }
    log(`ready: ${appUrl}`);
    stopServingStartStatus();
    refreshCardData();
    if (checksForUpdates) {
        updater.confirm(root, log);
    }
})().catch((error) => {
    log(`launcher error: ${error.stack}`);
    shutdown('error');
});
