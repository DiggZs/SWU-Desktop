// The parts of an installed copy of SWU Desktop that are updated separately ("components"), shared by the packager
// (tools\package\build-package.js), the release command (tools\update\release.js) and the updater that runs at each
// start (tools\update\updater.js).
//
// Each component owns a folder of the app ("root"); a file belongs to the component with the longest root that holds
// it, so client\public (the interface's own art; card images and the rules PDFs are never shipped, the window loads
// the images from Karabast's image store) is a component of its own inside client. A component is swapped as a list of
// "units": the files and folders directly under its root, except those that are, or hold, another component's root,
// which are entered instead. The person's data (decks, settings, history, the window's profile), the logs and the
// updater's own folder are never part of any component.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const appName = 'SWU Desktop';

/** Longest root first, so the first match is a file's component. */
const components = [
    { name: 'images', root: 'client/public' },
    { name: 'node', root: 'tools/node26' },
    { name: 'window', root: 'tools/app-window' },
    { name: 'client', root: 'client' },
    { name: 'engine', root: 'engine' },
    { name: 'app', root: '' },
];

/** What an installed copy keeps at its top that is no component's: the person's data, logs and the updater's state. */
const notComponents = new Set(['data', '.app-data', '.app-profile', 'logs', '.update', 'version.json']);

/** The file at the top of an installed copy that says which release it is and what each component holds. */
const versionFile = 'version.json';

function join(relative, name) {
    return relative ? `${relative}/${name}` : name;
}

function isRootOrHoldsRoot(relative, ownRoot) {
    return components.some(({ root }) => root !== ownRoot && root !== '' && (root === relative || root.startsWith(`${relative}/`)));
}

/** The units of `component` in the folder `dir` (paths with forward slashes, sorted). */
function unitsOf(dir, component) {
    const units = [];
    const visit = (relative) => {
        const full = path.join(dir, relative);
        if (!fs.existsSync(full) || !fs.statSync(full).isDirectory()) {
            return;
        }
        for (const name of fs.readdirSync(full)) {
            const entry = join(relative, name);
            if (relative === '' && notComponents.has(name)) {
                continue;
            }
            if (isRootOrHoldsRoot(entry, component.root)) {
                if (!components.some(({ root }) => root === entry)) {
                    visit(entry);
                }
                continue;
            }
            units.push(entry);
        }
    };
    visit(component.root);
    return units.sort();
}

/** Every file under `units` of the folder `dir`, as relative paths with forward slashes, sorted. */
function filesOf(dir, units) {
    const files = [];
    const visit = (relative) => {
        const full = path.join(dir, relative);
        const stat = fs.statSync(full);
        if (stat.isDirectory()) {
            for (const name of fs.readdirSync(full)) {
                visit(join(relative, name));
            }
        } else {
            files.push(relative);
        }
    };
    for (const unit of units) {
        if (fs.existsSync(path.join(dir, unit))) {
            visit(unit);
        }
    }
    return files.sort();
}

function hashFile(file) {
    const hash = crypto.createHash('sha256');
    const handle = fs.openSync(file, 'r');
    const buffer = Buffer.alloc(1024 * 1024);
    let read;
    try {
        while ((read = fs.readSync(handle, buffer, 0, buffer.length, null)) > 0) {
            hash.update(buffer.subarray(0, read));
        }
    } finally {
        fs.closeSync(handle);
    }
    return hash.digest('hex');
}

/** One hash for what `units` of `dir` hold: every file's path and content, so any change to either changes it. */
function hashUnits(dir, units) {
    const hash = crypto.createHash('sha256');
    for (const file of filesOf(dir, units)) {
        hash.update(`${file}\0${hashFile(path.join(dir, file))}\n`);
    }
    return hash.digest('hex');
}

/** What each component of the app in `dir` holds: { name: { hash, units } }. */
function describe(dir) {
    const described = {};
    for (const component of components) {
        const units = unitsOf(dir, component);
        described[component.name] = { hash: hashUnits(dir, units), units };
    }
    return described;
}

/** Writes version.json into the app folder `dir` (a staged package): its version, its order among releases, its parts. */
function writeVersionFile(dir, version, sequence) {
    const content = { app: appName, format: 1, version, sequence, components: describe(dir) };
    fs.writeFileSync(path.join(dir, versionFile), JSON.stringify(content, null, 2));
    return content;
}

function readVersionFile(dir) {
    try {
        const content = JSON.parse(fs.readFileSync(path.join(dir, versionFile), 'utf8'));
        return content.app === appName && content.format === 1 ? content : null;
    } catch {
        return null;
    }
}

module.exports = { appName, components, versionFile, unitsOf, filesOf, hashFile, hashUnits, describe, writeVersionFile, readVersionFile };
