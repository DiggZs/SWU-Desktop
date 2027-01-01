/* eslint-disable no-console */
// Mirrors the card images and UI art the client shows into client/public/swu-assets, so the app runs from local files.
//
//     tools\node26\node tools\download-assets.js            (skips files that are already there)
//     tools\node26\node tools\download-assets.js --force    (downloads everything again)
//
// The list of cards comes from the engine's card data (engine/test/json/Card), so run it again after `npm run fetch-cards`
// brings in a new set. Paths mirror the image store: cards/{SET}/en/{standard|truncated}/large/{NNN}.webp,
// cards/_tokens/en/{standard|truncated}/{id}.webp, game/*.webp and ui/*.webp.

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const cardDir = path.join(root, 'engine', 'test', 'json', 'Card');
const outDir = path.join(root, 'client', 'public', 'swu-assets');
const source = 'https://karabast-data.s3.amazonaws.com/';
const force = process.argv.includes('--force');
const concurrency = 24;
const formats = ['standard', 'truncated'];
const locale = 'en';

const staticFiles = [
    'game/swu-cardback.webp',
    'game/resource-icon.webp',
    'game/sentinel-icon.webp',
    'game/power-badge.webp',
    'game/hp-badge.webp',
    'game/epic-action-token.webp',
    'ui/board-background-1.webp',
    'ui/hw-tarkin-banner.webp',
    'ui/hw-jarjar-banner.webp',
    'ui/hw-hemlock-banner.webp',
    'ui/hw-chewie-banner.webp',
];

// Tokens the client draws from its own pictures rather than a card image (client/public/ForceToken*.png).
const tokensWithoutImages = new Set(['the-force']);

function buildFileList() {
    // optional: files that only exist for some cards (the second side of a leader), so a 404 is not a problem.
    // The client asks for a 'truncated' (in play) picture only for a unit in an arena (CardStyle.InPlay), so only cards
    // that can be a unit need one: the image store has none for bases, leader fronts, upgrades and most tokens, which
    // are always drawn from the 'standard' picture.
    const required = new Set(staticFiles);
    const optional = new Set();

    for (const file of fs.readdirSync(cardDir)) {
        if (!file.endsWith('.json')) {
            continue;
        }
        const card = JSON.parse(fs.readFileSync(path.join(cardDir, file), 'utf8'));
        const types = card.types ?? [];

        if (types.some((type) => type.includes('token'))) {
            if (tokensWithoutImages.has(card.internalName)) {
                continue;
            }
            for (const format of formats) {
                (format === 'truncated' && !types.includes('unit') ? optional : required).add(`cards/_tokens/${locale}/${format}/${card.id}.webp`);
            }
            continue;
        }

        const isLeader = types.includes('leader');
        const canBeUnit = types.includes('unit') || isLeader;
        for (const code of card.setCodes ?? [card.setId]) {
            if (code?.set == null || code?.number == null) {
                continue;
            }
            const number = String(code.number).padStart(3, '0');
            for (const format of formats) {
                const prefix = `cards/${code.set}/${locale}/${format}/large/${number}`;
                const landscape = format === 'truncated' ? optional : required;
                (canBeUnit ? required : landscape).add(`${prefix}.webp`);
                if (isLeader) {
                    landscape.add(`${prefix}-base.webp`);
                    optional.add(`${prefix}2.webp`);
                    optional.add(`${prefix}-base2.webp`);
                }
            }
        }
    }

    return { required: [...required], optional: [...optional].filter((file) => !required.has(file)) };
}

async function downloadAsync(file) {
    const target = path.join(outDir, file);
    if (!force && fs.existsSync(target) && fs.statSync(target).size > 0) {
        return 'present';
    }

    for (let attempt = 1; attempt <= 3; attempt++) {
        try {
            const response = await fetch(source + file);
            if (response.status === 404 || response.status === 403) {
                return 'missing';
            }
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`);
            }
            const data = Buffer.from(await response.arrayBuffer());
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target + '.part', data);
            fs.renameSync(target + '.part', target);
            return 'downloaded';
        } catch (error) {
            if (attempt === 3) {
                return `failed: ${error.message}`;
            }
            await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
        }
    }
    return 'failed';
}

(async () => {
    const { required, optional } = buildFileList();
    const queue = [...required.map((file) => ({ file, optional: false })), ...optional.map((file) => ({ file, optional: true }))];
    console.log(`${required.length} images to mirror (+${optional.length} optional leader sides) into ${outDir}`);

    const tally = { present: 0, downloaded: 0, missing: 0, failed: 0 };
    const problems = [];
    let done = 0;

    const worker = async () => {
        while (queue.length > 0) {
            const item = queue.shift();
            const result = await downloadAsync(item.file);
            done++;
            if (result === 'present' || result === 'downloaded') {
                tally[result]++;
            } else if (result === 'missing') {
                if (!item.optional) {
                    tally.missing++;
                    problems.push(`missing ${item.file}`);
                }
            } else {
                tally.failed++;
                problems.push(`${result} ${item.file}`);
            }
            if (done % 500 === 0) {
                console.log(`  ${done}/${required.length + optional.length} checked, ${tally.downloaded} downloaded`);
            }
        }
    };
    await Promise.all(Array.from({ length: concurrency }, worker));

    fs.writeFileSync(path.join(root, 'tools', 'asset-problems.txt'), problems.join('\n') + (problems.length ? '\n' : ''));
    console.log(`done: ${JSON.stringify(tally)}${problems.length ? ' - see tools/asset-problems.txt' : ''}`);
})();
