// The card data: every card's text and stats, from FFG's own card database (admin.starwarsunlimited.com). SWU Desktop
// never ships it: each copy downloads it itself with Karabast's script (engine\scripts\fetchdata.js, the one behind
// `npm run get-cards`) into .app-data\card-data, which updates leave alone. The launcher gives the game server that
// folder (SWU_CARD_DATA_DIR).
//
// The first start downloads it before the game server starts. After that the server starts at once on the copy it
// has, and a copy older than a day is downloaded again while the app runs, to be used from the next start. A new
// engine whose card script changed (its hash, card-data-hash.txt, no longer matches) downloads before it starts.

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const refreshAfterMs = 24 * 60 * 60 * 1000;
const downloadTimeoutMs = 5 * 60 * 1000;
const hashFile = 'card-data-hash.txt';

function folders(root) {
    const dir = path.join(root, '.app-data', 'card-data');
    return { dir, newDir: `${dir}-new`, oldDir: `${dir}-old`, logFile: path.join(root, 'logs', 'card-data.log') };
}

/**
 * The hash the game server accepts: the one its build recorded (build\server\card-data-hash.txt, the hash of the card
 * script it was built with), so a copy made by another version of the script is downloaded again.
 */
function expectedHash(engineDir) {
    try {
        return fs.readFileSync(path.join(engineDir, 'build', 'server', hashFile), 'utf8').trim();
    } catch {
        // not built yet (the launcher builds it first): the hash the build will record
        const modulePath = path.join(engineDir, 'scripts', 'cardDataHash.js');
        delete require.cache[require.resolve(modulePath)];
        return require(modulePath).computeCardDataHash();
    }
}

/** The hash a finished download wrote (it writes it last), or null if `dir` holds no finished download. */
function hashOf(dir) {
    try {
        if (!fs.existsSync(path.join(dir, '_cardMap.json'))) {
            return null;
        }
        return fs.readFileSync(path.join(dir, hashFile), 'utf8').trim() || null;
    } catch {
        return null;
    }
}

function downloadedAt(dir) {
    try {
        return fs.statSync(path.join(dir, hashFile)).mtimeMs;
    } catch {
        return 0;
    }
}

/** The download running now, if any: only one at a time, as they share the `-new` folder. */
let running = null;

/** Stops a download that is still running (the app is closing, or another download is to start). */
function stop() {
    if (running) {
        running.stopped = true;
        running.child.kill();
    }
    return running?.done ?? Promise.resolve();
}

/** Downloads the card data into the `-new` folder; true if a finished download is there, null if it was stopped. */
async function download(root, engineDir, log) {
    await stop();
    const { newDir, logFile } = folders(root);
    fs.rmSync(newDir, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    const out = fs.openSync(logFile, 'w');
    const entry = { child: null, done: null, stopped: false };
    entry.done = new Promise((resolve) => {
        const child = spawn(process.execPath, ['scripts/fetchdata.js'], {
            cwd: engineDir,
            env: { ...process.env, SWU_CARD_DATA_DIR: newDir },
            stdio: ['ignore', out, out],
            windowsHide: true,
        });
        const timer = setTimeout(() => {
            log('card data: the download took too long and was stopped');
            child.kill();
        }, downloadTimeoutMs);
        entry.child = child;
        let finished = false;
        const finish = (ok) => {
            if (finished) {
                return;
            }
            finished = true;
            clearTimeout(timer);
            fs.closeSync(out);
            running = null;
            resolve(entry.stopped ? null : ok && hashOf(newDir) !== null);
        };
        child.on('error', (error) => {
            log(`card data: could not run the download (${error.message})`);
            finish(false);
        });
        child.on('exit', (code) => finish(code === 0));
    });
    running = entry;
    return entry.done;
}

/** Puts a finished download from the `-new` folder in place; false if there is none, or it could not be moved. */
function swapInNew(root, log) {
    const { dir, newDir, oldDir } = folders(root);
    if (hashOf(newDir) === null) {
        fs.rmSync(newDir, { recursive: true, force: true });
        return false;
    }
    try {
        fs.rmSync(oldDir, { recursive: true, force: true });
        if (fs.existsSync(dir)) {
            fs.renameSync(dir, oldDir);
        }
        fs.renameSync(newDir, dir);
        fs.rmSync(oldDir, { recursive: true, force: true });
        return true;
    } catch (error) {
        log(`card data: could not put the new download in place (${error.message})`);
        if (!fs.existsSync(dir) && fs.existsSync(oldDir)) {
            fs.renameSync(oldDir, dir);
        }
        return false;
    }
}

/**
 * The card data folder for the game server to start with, downloading it first if this copy has none for its
 * engine; null if there is none and it could not be downloaded. `refresh()` downloads a newer copy for the next start
 * when the one in use is more than a day old; call it once the app is up.
 */
async function prepare(root, engineDir, log) {
    const { dir } = folders(root);
    const expected = expectedHash(engineDir);
    // a copy downloaded while the app last ran, made by this engine's script; anything else there is left over
    if (hashOf(folders(root).newDir) === expected && swapInNew(root, log)) {
        log('card data: using the copy downloaded last time');
    }
    fs.rmSync(folders(root).newDir, { recursive: true, force: true });
    const current = hashOf(dir);
    if (current === expected) {
        const stale = Date.now() - downloadedAt(dir) > refreshAfterMs;
        return {
            dir,
            refresh: stale ? () => refreshLater(root, engineDir, log) : () => {},
        };
    }

    log(current ? 'card data: this engine needs a new download from FFG' : 'card data: downloading from FFG (first start)');
    const startedAt = Date.now();
    if (await download(root, engineDir, log) && swapInNew(root, log)) {
        log(`card data: downloaded in ${Math.round((Date.now() - startedAt) / 1000)}s`);
        return { dir, refresh: () => {} };
    }
    if (current) {
        log(`card data: the download failed (see logs\\card-data.log); using the copy from ${new Date(downloadedAt(dir)).toISOString()}`);
        return { dir, refresh: () => {} };
    }
    log('card data: the download failed (see logs\\card-data.log) and there is no copy yet: check the internet connection');
    return null;
}

function refreshLater(root, engineDir, log) {
    log('card data: the copy is more than a day old; downloading a new one for the next start');
    download(root, engineDir, log).then((ok) => {
        // null: stopped, as the app closed
        if (ok !== null) {
            log(ok ? 'card data: a new copy is ready for the next start' : 'card data: the new download failed (see logs\\card-data.log)');
        }
    });
}

module.exports = { prepare, stop };
