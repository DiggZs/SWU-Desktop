// Signatures on a release: each release's manifest is signed twice, with Ed25519 and with ML-DSA-65 (the post-quantum
// signature standardised as FIPS 204), and an installed copy accepts it only if both signatures are good against the
// public keys it was installed with (tools\update\trusted-keys.json). Either one alone would have to be broken for a
// forged release to be taken.
//
// The private keys never leave the computer releases are made on: they are kept in the user's profile
// (%USERPROFILE%\.swu-desktop\release-keys), outside the project and every package.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const algorithms = { ed25519: 'ed25519', mldsa65: 'ml-dsa-65' };
const trustedKeysFile = path.join(__dirname, 'trusted-keys.json');
const privateKeysDir = path.join(os.homedir(), '.swu-desktop', 'release-keys');

/** The release keys of this computer, made the first time (and their public halves written to trusted-keys.json). */
function loadOrCreatePrivateKeys(log) {
    const keys = {};
    let created = false;
    fs.mkdirSync(privateKeysDir, { recursive: true });
    for (const [name, algorithm] of Object.entries(algorithms)) {
        const file = path.join(privateKeysDir, `${name}.pem`);
        if (!fs.existsSync(file)) {
            const { privateKey } = crypto.generateKeyPairSync(algorithm);
            fs.writeFileSync(file, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
            created = true;
        }
        keys[name] = crypto.createPrivateKey(fs.readFileSync(file));
    }
    const trusted = {};
    for (const [name, key] of Object.entries(keys)) {
        trusted[name] = crypto.createPublicKey(key).export({ type: 'spki', format: 'der' }).toString('base64');
    }
    const text = JSON.stringify(trusted, null, 2) + '\n';
    if (!fs.existsSync(trustedKeysFile) || fs.readFileSync(trustedKeysFile, 'utf8') !== text) {
        fs.writeFileSync(trustedKeysFile, text);
        log(created ? `made new release keys in ${privateKeysDir}` : 'wrote the release keys\' public halves to tools\\update\\trusted-keys.json');
    }
    return keys;
}

/** A signed release: the manifest's exact text and its two signatures. */
function sign(manifestText, keys) {
    const data = Buffer.from(manifestText, 'utf8');
    const signed = { manifest: manifestText };
    for (const name of Object.keys(algorithms)) {
        signed[name] = crypto.sign(null, data, keys[name]).toString('base64');
    }
    return signed;
}

/** The manifest of a signed release if both its signatures are good against the trusted keys, else an error. */
function verify(signed) {
    const trusted = JSON.parse(fs.readFileSync(trustedKeysFile, 'utf8'));
    if (typeof signed?.manifest !== 'string') {
        throw new Error('the release has no manifest');
    }
    const data = Buffer.from(signed.manifest, 'utf8');
    for (const name of Object.keys(algorithms)) {
        if (!trusted[name] || typeof signed[name] !== 'string') {
            throw new Error(`the release has no ${name} signature, or this copy has no ${name} key`);
        }
        const key = crypto.createPublicKey({ key: Buffer.from(trusted[name], 'base64'), format: 'der', type: 'spki' });
        if (!crypto.verify(null, data, key, Buffer.from(signed[name], 'base64'))) {
            throw new Error(`the release's ${name} signature is not good`);
        }
    }
    return JSON.parse(signed.manifest);
}

module.exports = { loadOrCreatePrivateKeys, sign, verify, privateKeysDir, trustedKeysFile };
