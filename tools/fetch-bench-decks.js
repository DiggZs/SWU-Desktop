/* eslint-disable no-console */
// Downloads the competitive decklists the AI is benchmarked with, from swudb.com's public deck API, and sorts them
// by the formats the engine says they are legal in.
//
//     cd engine && ..\tools\node26\node.exe ..\tools\fetch-bench-decks.js
//
// The lists to fetch are in tools\bench-decks\sources.json ({ id, author, team, name }: `id` is the code at the end of
// a swudb.com/deck/<id> link). Each deck is written to tools\bench-decks\<format>\<id>.json for every format it is
// legal in (premier, eternal, twinSuns), main deck only: the AI does not sideboard. A deck that uses a card the engine has
// not implemented, or that is legal nowhere, is reported and left out. Needs the engine to be built (build\).

const fs = require('fs');
const path = require('path');

const benchDir = path.join(__dirname, 'bench-decks');
const engineDir = path.join(__dirname, '..', 'engine');
const formats = [['premier', 'current'], ['eternal', 'current'], ['twinSuns', 'unlimited']];

(async () => {
    process.chdir(engineDir);
    const { UnitTestCardDataGetter } = require(path.join(engineDir, 'build/server/utils/cardData/UnitTestCardDataGetter'));
    const { DeckValidator } = require(path.join(engineDir, 'build/server/utils/deck/DeckValidator'));
    const validator = await DeckValidator.createAsync(new UnitTestCardDataGetter('test/json'));

    const sources = JSON.parse(fs.readFileSync(path.join(benchDir, 'sources.json'), 'utf8'));
    for (const [format] of formats) {
        fs.rmSync(path.join(benchDir, format), { recursive: true, force: true });
        fs.mkdirSync(path.join(benchDir, format), { recursive: true });
    }

    const counts = Object.fromEntries(formats.map(([format]) => [format, 0]));
    for (const source of sources) {
        let deck;
        try {
            const response = await fetch(`https://swudb.com/api/getDeckJson/${source.id}`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
            deck = await response.json();
        } catch (error) {
            console.log(`skipped ${source.id} (${source.name}): could not be fetched (${error.message})`);
            continue;
        }
        if (!deck?.leader || !deck?.base || !Array.isArray(deck.deck)) {
            console.log(`skipped ${source.id} (${source.name}): not a decklist`);
            continue;
        }

        const decklist = {
            metadata: { name: deck.metadata?.name ?? source.name, author: source.author, team: source.team, source: `https://swudb.com/deck/${source.id}` },
            leader: deck.leader,
            ...(deck.secondleader ? { secondleader: deck.secondleader } : {}),
            base: deck.base,
            deck: deck.deck,
            sideboard: [],
        };

        const unimplemented = validator.getUnimplementedCardsInDeck(decklist);
        if (unimplemented.length > 0) {
            console.log(`skipped ${source.id} (${decklist.metadata.name}): not implemented: ${unimplemented.map((card) => card.name).join(', ')}`);
            continue;
        }

        const legalIn = formats.filter(([format, cardPool]) => Object.keys(validator.validateSwuDbDeck(decklist, { format, cardPool })).length === 0).map(([format]) => format);
        if (legalIn.length === 0) {
            console.log(`skipped ${source.id} (${decklist.metadata.name}): legal in no format`);
            continue;
        }
        for (const format of legalIn) {
            fs.writeFileSync(path.join(benchDir, format, `${source.id}.json`), JSON.stringify(decklist, null, 1) + '\n');
            counts[format]++;
        }
        console.log(`${legalIn.join('+').padEnd(15)} ${source.team.padEnd(11)} ${decklist.metadata.name}`);
        await new Promise((resolve) => setTimeout(resolve, 400));
    }
    console.log(`\n${Object.entries(counts).map(([format, count]) => `${count} ${format}`).join(', ')} decks in ${benchDir}`);
})();
