/* eslint-disable no-console */
// The Mac starter: what "SWU Desktop.exe" (tools/package/Launcher.cs) does on Windows, run on the Node the app carries.
//
// "SWU Desktop.app" (made by tools/package/build-mac-package.js) is only a starter: its start script runs this file
// from the copy of the app inside it (Contents/Resources/payload). The app itself lives in
// ~/Library/Application Support/SWU Desktop, where it can update itself; a signed or downloaded app bundle must not
// change. So this file runs in one of two places:
//
//   - inside the app bundle: it puts that copy of the app in Application Support the first time, and again whenever
//     the bundle holds a later release than the one there (a new download), keeping the person's data (decks,
//     settings, history); then it hands over to the copy there.
//   - in Application Support: it swaps in an update the launcher has unpacked ("--apply-update <launcher pid>"), or
//     puts the old parts back ("--rollback <launcher pid>", or a third start of a release that never came up), makes
//     the app window if it is missing or out of date (tools/mac/window-app.js), and starts tools/launcher.js.
//
// The update steps follow Launcher.cs line for line, with the same files in .update (see tools/update/updater.js).
// Everything is written to logs/starter.log.

const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const components = require('../update/components');
const windowApp = require('./window-app');

const ownRoot = path.resolve(__dirname, '..', '..');
const home = path.join(os.homedir(), 'Library', 'Application Support', components.appName);
const isInsideBundle = /\.app\/Contents\/Resources\/payload$/.test(ownRoot);
const root = isInsideBundle ? home : ownRoot;

/** What the person has made in the app: never replaced, never part of a release. */
const dataFolders = ['data', '.app-data', '.app-profile'];

function log(message) {
    try {
        fs.mkdirSync(path.join(root, 'logs'), { recursive: true });
        fs.appendFileSync(path.join(root, 'logs', 'starter.log'), `${new Date().toISOString()} ${message}\n`);
    } catch {
        // nowhere to write it
    }
}

function isRunning(pid) {
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return error.code === 'EPERM';
    }
}

function sleep(ms) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** The ids of the programs running from `folder` (its servers, window and launcher), this one left out. */
function runningProcesses(folder) {
    const listed = spawnSync('/bin/ps', ['-axww', '-o', 'pid=,command='], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    if (listed.status !== 0) {
        return [];
    }
    const prefix = `${folder}/`;
    return listed.stdout.split('\n')
        .map((line) => /^\s*(\d+)\s+(.*)$/.exec(line))
        .filter((match) => match && match[2].includes(prefix))
        .map((match) => Number(match[1]))
        .filter((pid) => pid !== process.pid);
}

function exists(target) {
    try {
        fs.lstatSync(target);
        return true;
    } catch {
        return false;
    }
}

function move(from, to) {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(from, to);
}

/** Takes quarantine off what the app put in place itself, so the Mac does not ask about each program in it again. */
function clearQuarantine(target) {
    spawnSync('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', target], { stdio: 'ignore' });
}

// ---------------------------------------------------------------------------- from the app bundle to Application Support

/** One setup at a time: a second click while the first copies the app waits for it rather than copying too. */
function takeSetupLock() {
    const lock = path.join(path.dirname(home), `.${components.appName}-setup.lock`);
    for (let waited = 0; waited < 300; waited++) {
        try {
            fs.mkdirSync(lock);
            fs.writeFileSync(path.join(lock, 'pid'), String(process.pid));
            return () => fs.rmSync(lock, { recursive: true, force: true });
        } catch (error) {
            if (error.code !== 'EEXIST') {
                return () => {};
            }
        }
        let holder = 0;
        try {
            holder = Number(fs.readFileSync(path.join(lock, 'pid'), 'utf8'));
        } catch {
            // being made or let go
        }
        if (holder > 0 && !isRunning(holder)) {
            fs.rmSync(lock, { recursive: true, force: true });
            continue;
        }
        sleep(1000);
    }
    return () => {};
}

/** Puts the bundle's copy of the app in Application Support, over an older one, keeping the person's data. */
function installFromBundle(bundled) {
    log(`setup: putting release ${bundled.version} (${bundled.platform}) in ${home}`);
    fs.mkdirSync(home, { recursive: true });
    for (const name of fs.readdirSync(home)) {
        if (!dataFolders.includes(name) && name !== 'logs') {
            fs.rmSync(path.join(home, name), { recursive: true, force: true });
        }
    }
    for (const name of fs.readdirSync(ownRoot)) {
        const target = path.join(home, name);
        // a package made with the person's data brings it only to a Mac that has none yet
        if (dataFolders.includes(name) && exists(target)) {
            continue;
        }
        fs.cpSync(path.join(ownRoot, name), target, { recursive: true });
    }
    clearQuarantine(home);
    log(`setup: release ${bundled.version} is in place`);
}

function startFromBundle() {
    const bundled = components.readVersionFile(ownRoot);
    const release = takeSetupLock();
    try {
        const installed = components.readVersionFile(home);
        const isNewer = !installed || installed.platform !== bundled?.platform || bundled.sequence > installed.sequence;
        if (bundled && isNewer) {
            if (installed && runningProcesses(home).length > 0) {
                log(`setup: release ${bundled.version} waits: the app is open (it is put in place at the next start)`);
            } else {
                installFromBundle(bundled);
            }
        }
    } catch (error) {
        log(`setup: ${error.stack ?? error}`);
    } finally {
        release();
    }
    const node = path.join(home, 'tools', 'node26', 'node');
    if (!fs.existsSync(node)) {
        console.error(`SWU Desktop could not be set up in ${home} (see logs/starter.log there).`);
        process.exit(1);
    }
    spawn(node, [path.join(home, 'tools', 'mac', 'starter.js'), ...process.argv.slice(2)], { cwd: home, detached: true, stdio: 'ignore' }).unref();
}

// ---------------------------------------------------------------------------- updates (as Launcher.cs)

const updateDir = path.join(root, '.update');

/** The lines of one of the updater's files, as [key, value] pairs: "unit engine" is ["unit", "engine"]. */
function readLines(file) {
    return fs.readFileSync(file, 'utf8').split(/\r?\n/)
        .map((line) => {
            const space = line.indexOf(' ');
            return space > 0 ? [line.slice(0, space), line.slice(space + 1).trim()] : null;
        })
        .filter(Boolean);
}

function value(lines, key) {
    return lines.find(([name]) => name === key)?.[1] ?? '';
}

/** The units a release swaps, checked to be paths inside the app that are not the person's data. */
function units(lines) {
    const found = [];
    for (const [key, unit] of lines) {
        if (key !== 'unit') {
            continue;
        }
        const top = unit.split('/')[0];
        if (unit.length === 0 || path.isAbsolute(unit) || unit.split('/').includes('..') || top === '.update' || top === 'logs'
            || dataFolders.includes(top) || unit === components.versionFile) {
            throw new Error(`unexpected unit ${unit}`);
        }
        found.push(unit);
    }
    found.push(components.versionFile);
    return found;
}

function waitForExit(pid) {
    for (let waited = 0; pid > 0 && isRunning(pid) && waited < 60; waited++) {
        sleep(500);
    }
}

/** Moves `unit` out of the way into `holder` (a folder in .update), keeping its path under it. */
function moveAside(unit, holder) {
    const target = path.join(root, unit);
    if (exists(target)) {
        let aside = path.join(holder, unit);
        if (exists(aside)) {
            aside = path.join(`${holder}-${Date.now()}`, unit);
        }
        move(target, aside);
    }
}

function removeFolder(folder) {
    try {
        fs.rmSync(folder, { recursive: true, force: true });
    } catch (error) {
        log(`update: could not remove ${folder} (${error.message})`);
    }
}

function addRefused(sequence) {
    if (sequence) {
        fs.appendFileSync(path.join(updateDir, 'refused.txt'), `${sequence}\n`);
    }
}

/** Moves the release's parts out and the old ones back, for `swapped` (in reverse order). */
function putBack(swapped, oldDir) {
    const discarded = path.join(updateDir, `discarded-${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}`);
    for (const unit of [...swapped].reverse()) {
        try {
            moveAside(unit, discarded);
            const kept = path.join(oldDir, unit);
            if (exists(kept)) {
                move(kept, path.join(root, unit));
            }
        } catch (error) {
            log(`update: could not put back ${unit} (${error.message})`);
        }
    }
    removeFolder(discarded);
}

function applyUpdate() {
    const ready = path.join(updateDir, 'ready.txt');
    const newDir = path.join(updateDir, 'new');
    const oldDir = path.join(updateDir, 'old');
    if (!fs.existsSync(ready) || !fs.existsSync(newDir)) {
        return;
    }
    const lines = readLines(ready);
    const version = value(lines, 'version');
    const swapping = units(lines);

    // nothing of the app may run while its files are moved: a window or server left open keeps the release waiting
    for (let tries = 0; runningProcesses(root).length > 0; tries++) {
        if (tries === 20) {
            log(`update: release ${version} waits: the app is still running`);
            return;
        }
        sleep(500);
    }

    // what an earlier release replaced and was never removed goes now
    removeFolder(oldDir);
    log(`update: swapping in release ${version} (${swapping.length} parts)`);
    const done = [];
    try {
        for (const unit of swapping) {
            moveAside(unit, oldDir);
            done.push(unit);
            const incoming = path.join(newDir, unit);
            if (exists(incoming)) {
                move(incoming, path.join(root, unit));
            }
        }
    } catch (error) {
        log(`update: could not swap in release ${version} (${error.message}): putting the old parts back`);
        putBack(done, oldDir);
        fs.rmSync(ready, { force: true });
        removeFolder(newDir);
        addRefused(value(lines, 'sequence'));
        return;
    }
    const applied = [`version ${version}`, `sequence ${value(lines, 'sequence')}`, 'attempts 0',
        ...swapping.filter((unit) => unit !== components.versionFile).map((unit) => `unit ${unit}`)];
    fs.writeFileSync(path.join(updateDir, 'applied.txt'), applied.join('\n') + '\n');
    fs.rmSync(ready, { force: true });
    removeFolder(newDir);
    clearQuarantine(root);
    log(`update: release ${version} swapped in`);
}

function rollBack(reason) {
    const appliedFile = path.join(updateDir, 'applied.txt');
    if (!fs.existsSync(appliedFile)) {
        return;
    }
    for (let tries = 0; runningProcesses(root).length > 0 && tries < 20; tries++) {
        sleep(500);
    }
    const lines = readLines(appliedFile);
    log(`update: release ${value(lines, 'version')} is put back: ${reason}`);
    putBack(units(lines), path.join(updateDir, 'old'));
    addRefused(value(lines, 'sequence'));
    fs.rmSync(appliedFile, { force: true });
    removeFolder(path.join(updateDir, 'old'));
}

/** A normal start: a release swapped in that has twice started without the app coming up is put back. */
function checkUnconfirmedUpdate() {
    const appliedFile = path.join(updateDir, 'applied.txt');
    if (!fs.existsSync(appliedFile)) {
        return;
    }
    const lines = readLines(appliedFile);
    const attempts = (Number(value(lines, 'attempts')) || 0) + 1;
    if (attempts > 2) {
        rollBack(`it started ${attempts - 1} times without the app coming up`);
        return;
    }
    fs.writeFileSync(appliedFile, lines.map(([key, text]) => `${key} ${key === 'attempts' ? attempts : text}`).join('\n') + '\n');
}

function startInstalled() {
    const [mode, pid] = process.argv.slice(2);
    try {
        if (mode === '--apply-update' || mode === '--rollback') {
            waitForExit(Number(pid));
            if (mode === '--apply-update') {
                applyUpdate();
            } else {
                rollBack('its servers did not start');
            }
        } else {
            checkUnconfirmedUpdate();
        }
    } catch (error) {
        log(`update: ${error.stack ?? error}`);
    }

    // for testing the updater on a copy of the app without starting it (its servers would take the app's ports)
    if (process.env.SWU_UPDATE_ONLY === 'true') {
        return;
    }

    try {
        windowApp.prepare(root, log);
    } catch (error) {
        // the launcher then says in its log that the window is missing
        log(`window: could not be made (${error.message})`);
    }
    spawn(process.execPath, [path.join(root, 'tools', 'launcher.js')], { cwd: root, detached: true, stdio: 'ignore' }).unref();
}

if (isInsideBundle) {
    startFromBundle();
} else {
    startInstalled();
}
