// The card data: every card's text and stats, from FFG's own card database (back.starwarsunlimited.com). SWU Desktop
// never holds or ships it: each copy downloads it itself with Karabast's script (engine\scripts\cardData\fetchCards.ts,
// the one behind `npm run fetch-cards`, run the same way: from its TypeScript source with ts-node) into
// .app-data\card-data, which updates leave alone. The launcher gives the game server that folder (SWU_CARD_DATA_DIR).
//
// Karabast keeps FFG's records in its repository (engine\card-data\official) and generates the card data from them;
// SWU Desktop leaves that folder out (tools\check-karabast-branch.js). The script writes the records it downloads to
// `sources\official` in the download's folder instead, and generates the card data from them there. The rest of
// card-data\ that the records are read with (defineCard.ts, and the mocks of cards FFG has not published yet) is copied
// beside them first; the patches are read from the engine.
//
// The first start downloads it before the game server starts. After that the server starts at once on the copy it
// has. Once a day, while the app runs, it asks FFG whether any card changed (two small requests: the latest change and
// how many cards there are, kept with the copy in ffg-fingerprint.json); only if one did, or the copy is a week old,
// is it downloaded again, to be used from the next start. A new engine whose card script changed (its hash,
// card-data-hash.txt, no longer matches) downloads before it starts.

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const checkAfterMs = 24 * 60 * 60 * 1000;
// a change FFG makes elsewhere than in a card's printing (a trait's or set's own entry) does not show in the check: a
// copy is downloaded again after a week whatever the check says
const fullRefreshAfterMs = 7 * 24 * 60 * 60 * 1000;
const downloadTimeoutMs = 10 * 60 * 1000;
// a download the game server cannot start without is tried again before the start is given up: FFG's server is now and
// then not found or not answering for a moment (seen on GitHub's Macs, where the first start of a package is checked)
const retryDownloadAfterMs = [10 * 1000, 30 * 1000];
const checkTimeoutMs = 30 * 1000;
const hashFile = 'card-data-hash.txt';
const fingerprintFile = 'ffg-fingerprint.json';
// the two lists Karabast's script downloads (PrintingType in engine\scripts\cardData\officialApi.ts: a card's first
// printing, and its reprints), asked for one printing each, the most recently changed first
const printingTypes = ['6abba2785c798b153098e0d9', '6abba2795c798b153098e0db'];
const fingerprintUrl = (printingType) => `https://back.starwarsunlimited.com/api/card-database/cards?${new URLSearchParams({
    locale: 'en', limit: '1', page: '1', sort: '-updatedAt', 'filters[printingType]': printingType,
})}`;
// FFG answers each list in three parts
const listingGroups = ['leaders', 'bases', 'other'];

function folders(root) {
    const dir = path.join(root, '.app-data', 'card-data');
    return { dir, newDir: `${dir}-new`, oldDir: `${dir}-old`, logFile: path.join(root, 'logs', 'card-data.log') };
}

/**
 * The hash the game server accepts: the one its build recorded (build\server\card-data-hash.txt, the hash of the card
 * script, mocks and patches it was built with), so a copy made by another version of those is downloaded again.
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

/**
 * What FFG's card database is now: { latestChange (when its most recently changed printing of a card changed), cards
 * (how many printings it has) }. A printing added, changed or taken away changes one of them. Null if FFG could not
 * be asked.
 */
async function ffgFingerprint(log) {
    try {
        const lists = await Promise.all(printingTypes.map(async (printingType) => {
            const response = await fetch(fingerprintUrl(printingType), { signal: AbortSignal.timeout(checkTimeoutMs) });
            if (!response.ok) {
                throw new Error(`FFG answered ${response.status}`);
            }
            return response.json();
        }));
        let latestChange = '';
        let cards = 0;
        for (const list of lists) {
            for (const group of listingGroups) {
                const changed = list?.[group]?.docs?.[0]?.updatedAt;
                const count = list?.[group]?.totalDocs;
                if (typeof changed !== 'string' || !Number.isInteger(count)) {
                    throw new Error('FFG\'s answer has no latest change or card count');
                }
                // ISO dates: the later one sorts last
                latestChange = changed > latestChange ? changed : latestChange;
                cards += count;
            }
        }
        return { latestChange, cards };
    } catch (error) {
        log(`card data: could not ask FFG for changes (${error.message})`);
        return null;
    }
}

/** What FFG's card database was when the copy in `dir` was downloaded; null if that is not known. */
function fingerprintOf(dir) {
    try {
        const kept = JSON.parse(fs.readFileSync(path.join(dir, fingerprintFile), 'utf8'));
        return typeof kept.latestChange === 'string' && Number.isInteger(kept.cards) ? kept : null;
    } catch {
        return null;
    }
}

/** Keeps `fingerprint` with a finished download in `dir`; without one, the next check downloads again. */
function keepFingerprint(dir, fingerprint, log) {
    if (fingerprint && hashOf(dir) !== null) {
        try {
            fs.writeFileSync(path.join(dir, fingerprintFile), JSON.stringify(fingerprint, null, 2));
        } catch (error) {
            log(`card data: could not keep what FFG's cards were (${error.message}); the next check downloads again`);
        }
    }
}

/** When FFG was last asked about the copy in `dir`: the change check, or else its download. */
function checkedAt(dir) {
    try {
        return fs.statSync(path.join(dir, fingerprintFile)).mtimeMs;
    } catch {
        return downloadedAt(dir);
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

/** Puts what FFG's records are read with (see the top of this file) in a new download's `sources` folder. */
function prepareSources(engineDir, newDir) {
    const from = path.join(engineDir, 'card-data');
    const to = path.join(newDir, 'sources');
    fs.mkdirSync(to, { recursive: true });
    fs.copyFileSync(path.join(from, 'defineCard.ts'), path.join(to, 'defineCard.ts'));
    fs.cpSync(path.join(from, 'mocks'), path.join(to, 'mocks'), { recursive: true });
}

/** Downloads the card data into the `-new` folder; true if a finished download is there, null if it was stopped. */
async function download(root, engineDir, log) {
    await stop();
    const { newDir, logFile } = folders(root);
    fs.rmSync(newDir, { recursive: true, force: true });
    try {
        prepareSources(engineDir, newDir);
    } catch (error) {
        log(`card data: could not prepare the download (${error.message})`);
        return false;
    }
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    const out = fs.openSync(logFile, 'w');
    const entry = { child: null, done: null, stopped: false };
    entry.done = new Promise((resolve) => {
        // as `npm run fetch-cards` runs it (engine\package.json)
        const child = spawn(process.execPath, ['node_modules/ts-node/dist/bin.js', '--transpile-only', 'scripts/cardData/fetchCards.ts'], {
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
        const due = Date.now() - checkedAt(dir) > checkAfterMs;
        return {
            dir,
            refresh: due ? () => refreshLater(root, engineDir, log).catch((error) => log(`card data: the check for new cards failed (${error.message})`)) : () => {},
        };
    }

    log(current ? 'card data: this engine needs a new download from FFG' : 'card data: downloading from FFG (first start)');
    const startedAt = Date.now();
    // asked alongside the download, and before it ends: a card changed while it ran is downloaded at the next check
    const fingerprint = ffgFingerprint(log);
    const { newDir } = folders(root);
    let downloaded = await download(root, engineDir, log);
    // false: it failed (null: it was stopped, as the app closed)
    for (const waitMs of retryDownloadAfterMs) {
        if (downloaded !== false) {
            break;
        }
        log(`card data: the download failed (see logs\\card-data.log); trying again in ${waitMs / 1000}s`);
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        downloaded = await download(root, engineDir, log);
    }
    if (downloaded) {
        keepFingerprint(newDir, await fingerprint, log);
    }
    if (downloaded && swapInNew(root, log)) {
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

/** Asks FFG whether any card changed since the copy in use, and downloads a new copy for the next start if so. */
async function refreshLater(root, engineDir, log) {
    const { dir, newDir } = folders(root);
    const fingerprint = await ffgFingerprint(log);
    const kept = fingerprintOf(dir);
    const weekOld = Date.now() - downloadedAt(dir) > fullRefreshAfterMs;
    if (fingerprint && kept && !weekOld && fingerprint.latestChange === kept.latestChange && fingerprint.cards === kept.cards) {
        // checked: the next check is a day from now
        const now = new Date();
        fs.utimesSync(path.join(dir, fingerprintFile), now, now);
        log(`card data: no card changed at FFG since the copy in use (${kept.cards} cards, latest change ${kept.latestChange})`);
        return;
    }
    if (weekOld) {
        log('card data: the copy is a week old; downloading a new one for the next start');
    } else if (fingerprint && kept) {
        log(`card data: cards changed at FFG (${kept.cards} -> ${fingerprint.cards} cards, latest change ${kept.latestChange} -> ${fingerprint.latestChange}); downloading a new copy for the next start`);
    } else {
        log('card data: not known whether a card changed at FFG; downloading a new copy for the next start');
    }
    const ok = await download(root, engineDir, log);
    // null: stopped, as the app closed
    if (ok) {
        keepFingerprint(newDir, fingerprint, log);
    }
    if (ok !== null) {
        log(ok ? 'card data: a new copy is ready for the next start' : 'card data: the new download failed (see logs\\card-data.log)');
    }
}

module.exports = { prepare, stop };
