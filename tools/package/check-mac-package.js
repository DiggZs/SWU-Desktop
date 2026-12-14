/* eslint-disable no-console */
// Checks a Mac package on a Mac: on GitHub Actions' macOS runners (.github/workflows/mac-package.yml), or by hand with
// the Node inside the app:
//
//     "SWU Desktop.app/Contents/Resources/payload/tools/node26/node" tools/package/check-mac-package.js "SWU Desktop.app" [--screenshot <file.png>]
//
// It starts the app the way a person's first start does (the unzipped download's start script; the app sets itself up
// in ~/Library/Application Support/SWU Desktop, which must not hold a copy yet), and checks, in order: the app is set
// up there, the window is made and its signature is good, the game server and the interface start (the first start
// downloads the card data from FFG, a few minutes), and the window shows the game. Then it takes a screenshot, closes
// the window and checks that the servers stop with it. Muted, and with the window's pages readable on port 9222.

const { spawnSync } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const appPorts = require('../app-ports');

const appBundle = path.resolve(process.argv[2] ?? '');
const screenshotAt = process.argv.indexOf('--screenshot');
const screenshot = screenshotAt >= 0 ? path.resolve(process.argv[screenshotAt + 1]) : null;
const home = path.join(os.homedir(), 'Library', 'Application Support', 'SWU Desktop');
const debugPort = 9222;

function fail(message) {
    console.error(`\nFAILED: ${message}`);
    const logs = path.join(home, 'logs');
    if (fs.existsSync(logs)) {
        for (const name of fs.readdirSync(logs).filter((file) => file.endsWith('.log'))) {
            const lines = fs.readFileSync(path.join(logs, name), 'utf8').trimEnd().split('\n');
            console.error(`\n--- logs/${name} (last ${Math.min(40, lines.length)} lines)\n${lines.slice(-40).join('\n')}`);
        }
    }
    process.exit(1);
}

function step(message) {
    console.log(`${new Date().toISOString().slice(11, 19)} ${message}`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(what, test, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const result = await test();
        if (result) {
            return result;
        }
        await sleep(1000);
    }
    fail(`${what} (waited ${Math.round(timeoutMs / 1000)}s)`);
}

function isPortOpen(port) {
    return new Promise((resolve) => {
        const socket = net.connect({ port, host: '127.0.0.1' });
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

/** The ports this start's servers listen on, as the launcher logs them once it has picked them; null until then. */
function serverPorts() {
    try {
        const found = /ports: interface (\d+), game server (\d+)/.exec(fs.readFileSync(path.join(home, 'logs', 'launcher.log'), 'utf8'));
        return found ? { interface: Number(found[1]), gameServer: Number(found[2]) } : null;
    } catch {
        return null;
    }
}

async function json(url) {
    try {
        const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
        return response.ok ? await response.json() : null;
    } catch {
        return null;
    }
}

/** Sends one command over the window's debugging connection and returns its result. */
function devtools(socketUrl, method, params = {}) {
    return new Promise((resolve, reject) => {
        const socket = new WebSocket(socketUrl);
        socket.onopen = () => socket.send(JSON.stringify({ id: 1, method, params }));
        socket.onmessage = (event) => {
            const message = JSON.parse(event.data);
            if (message.id === 1) {
                socket.close();
                message.error ? reject(new Error(message.error.message)) : resolve(message.result);
            }
        };
        socket.onerror = () => reject(new Error(`${method}: no connection`));
    });
}

async function main() {
    const starter = path.join(appBundle, 'Contents', 'MacOS', 'SWU Desktop');
    if (!fs.existsSync(starter)) {
        fail(`${starter} is missing: give the unzipped "SWU Desktop.app"`);
    }
    if (fs.existsSync(path.join(home, 'version.json'))) {
        fail(`${home} already holds a copy of the app: this checks a first start`);
    }

    step('starting the app as a first start does');
    const started = spawnSync(starter, [], { env: { ...process.env, SWU_MUTE: 'true', SWU_DEBUG_PORT: String(debugPort) }, encoding: 'utf8' });
    if (started.status !== 0) {
        fail(`the start script ended with ${started.status}: ${started.stderr}`);
    }
    const version = await waitFor('the app was not set up in Application Support', () => {
        try {
            return JSON.parse(fs.readFileSync(path.join(home, 'version.json'), 'utf8'));
        } catch {
            return null;
        }
    }, 180000);
    step(`set up: release ${version.version} for ${version.platform}`);

    const windowApp = path.join(home, 'tools', 'app-window', 'runtime', 'SWU Desktop.app');
    await waitFor('the window was not made', () => fs.existsSync(path.join(home, 'tools', 'app-window', 'runtime', 'made-from.txt')), 300000);
    const verified = spawnSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', windowApp], { encoding: 'utf8' });
    if (verified.status !== 0) {
        fail(`the window's signature is not good: ${verified.stderr.trim()}`);
    }
    const architecture = spawnSync('/usr/bin/lipo', ['-archs', path.join(windowApp, 'Contents', 'MacOS', 'Electron')], { encoding: 'utf8' }).stdout.trim();
    step(`window made and signed (${architecture})`);

    const ports = await waitFor('the launcher picked no ports for the servers', serverPorts, 300000);
    await waitFor('the interface did not start', () => isPortOpen(ports.interface), 300000);
    step('interface up');
    await waitFor('the game server did not start (the first start downloads the card data first)', () => isPortOpen(ports.gameServer), 900000);
    step('game server up');

    const page = await waitFor('the window does not show the game', async () => {
        const pages = await json(`http://127.0.0.1:${debugPort}/json/list`);
        return pages?.find((candidate) => candidate.type === 'page' && candidate.url.startsWith(appPorts.interfaceOrigin)) ?? null;
    }, 300000);
    step(`window shows ${page.url}`);
    await sleep(5000);
    if (screenshot) {
        const shot = await devtools(page.webSocketDebuggerUrl, 'Page.captureScreenshot', { format: 'png' });
        fs.mkdirSync(path.dirname(screenshot), { recursive: true });
        fs.writeFileSync(screenshot, Buffer.from(shot.data, 'base64'));
        step(`screenshot: ${screenshot}`);
    }

    step('closing the window');
    const browser = await json(`http://127.0.0.1:${debugPort}/json/version`);
    await devtools(browser.webSocketDebuggerUrl, 'Browser.close').catch(() => undefined);
    await waitFor('the servers did not stop when the window closed', async () => !(await isPortOpen(ports.interface)) && !(await isPortOpen(ports.gameServer)), 60000);
    step('the app stopped with its window\n\nPASSED');
}

main().catch((error) => fail(error.stack ?? String(error)));
