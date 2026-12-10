/* eslint-disable no-console */
// Makes the small "SWU-Desktop-Setup.exe" of a release on GitHub: the setup program (tools\package\Setup.cs, compiled
// by build-package.js) with the list of the release's parts added to its end. It downloads those parts from GitHub and
// checks each against the size and SHA-256 in the list, so it installs exactly that release (see Setup.cs). Its window
// opens at once, where the full setup (the whole app inside) waited close to a minute for Windows to check it first.
//
// tools\update\release.js --publish makes one for each release. By hand, from a published release (for testing):
//     tools\node26\node.exe tools\update\web-setup.js --stub <setup program> --release <latest.json: file or address> --out <file>

const fs = require('fs');
const components = require('./components');
const signing = require('./signing');

const marker = 'SWUDWEB1';

/** The version.json of a copy installed from `manifest`: what the updater writes when it takes that release. */
function versionFileFor(manifest) {
    const content = { app: components.appName, format: 1, version: manifest.version, sequence: manifest.sequence, components: {} };
    for (const [name, part] of Object.entries(manifest.components)) {
        content.components[name] = { hash: part.hash, units: part.units };
    }
    return JSON.stringify(content, null, 2);
}

/** Writes the small setup for the release `manifest` (whose parts all have a GitHub address) to `output`. */
function makeWebSetup(stub, manifest, output) {
    const lines = [`version ${manifest.version}`];
    for (const [name, part] of Object.entries(manifest.components)) {
        if (!/^[A-Za-z0-9_-]+$/.test(name) || !/^https:\/\/\S+$/.test(part.url ?? '') || !/^[0-9a-f]{64}$/.test(part.sha256) || !(part.size > 0)) {
            throw new Error(`the release's ${name} part has no GitHub address, size or hash to download it by`);
        }
        lines.push(`part ${name} ${part.size} ${part.sha256} ${part.url}`);
    }
    lines.push('version.json', versionFileFor(manifest));
    const list = Buffer.from(lines.join('\n'), 'utf8');
    const tail = Buffer.alloc(16);
    tail.writeBigInt64LE(BigInt(list.length), 0);
    tail.write(marker, 8, 'ascii');
    fs.writeFileSync(output, Buffer.concat([fs.readFileSync(stub), list, tail]));
}

module.exports = { makeWebSetup, versionFileFor };

if (require.main === module) {
    const argumentAfter = (flag) => {
        const at = process.argv.indexOf(flag);
        return at >= 0 ? process.argv[at + 1] : undefined;
    };
    const [stub, release, output] = ['--stub', '--release', '--out'].map(argumentAfter);
    if (!stub || !release || !output) {
        console.error('usage: web-setup.js --stub <setup program> --release <latest.json: file or address> --out <file>');
        process.exit(1);
    }
    (async () => {
        const text = /^https:\/\//.test(release) ? await (await fetch(release)).text() : fs.readFileSync(release, 'utf8');
        const manifest = signing.verify(JSON.parse(text));
        makeWebSetup(stub, manifest, output);
        console.log(`${output}: installs ${manifest.version} (${fs.statSync(output).size} bytes)`);
    })().catch((error) => {
        console.error(error.message);
        process.exit(1);
    });
}
