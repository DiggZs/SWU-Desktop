import { changedDecklistAsync, describeDeckCardsAsync, searchDeckCardsAsync } from '../../../../server/gamenode/sim/SimulationDeckEditor';
import { SimulationRequestError } from '../../../../server/gamenode/sim/SimulationManager';
import { UnitTestCardDataGetter } from '../../../../server/utils/cardData/UnitTestCardDataGetter';
import type { ISwuDbFormatDecklist } from '../../../../server/utils/deck/DeckInterfaces';
import { serverIntegration } from '../../../helpers/server/ServerIntegrationHelper';

// Trying a deck with some cards swapped: the deck of an earlier run is read card by card, cards are found by name,
// and a changed copy is made that says what was changed.
describe('Simulator deck changes', function() {
    const cardDataGetter = new UnitTestCardDataGetter('test/json');
    const codeOf = async (internalName: string) => {
        const card = await cardDataGetter.getCardByNameAsync(internalName);
        return `${card.setId.set}_${String(card.setId.number).padStart(3, '0')}`;
    };
    const deckOf = async (cards: Record<string, number>): Promise<ISwuDbFormatDecklist> => ({
        metadata: { name: 'Test deck', author: 'spec' },
        leader: { id: await codeOf('darth-vader#dark-lord-of-the-sith'), count: 1 },
        base: { id: await codeOf('echo-base'), count: 1 },
        deck: await Promise.all(Object.entries(cards).map(async ([name, count]) => ({ id: await codeOf(name), count }))),
        sideboard: [],
    });

    it('lists a deck card by card, cheapest first, by the names the report uses', async function() {
        const deck = await deckOf({ wampa: 3, 'battlefield-marine': 2, 'luke-skywalker#jedi-knight': 1 });

        const cards = await describeDeckCardsAsync(deck.deck, cardDataGetter);

        expect(cards.map((card) => [card.title, card.count, card.cost])).toEqual([
            ['Battlefield Marine', 2, 2],
            ['Wampa', 3, 4],
            ['Luke Skywalker, Jedi Knight', 1, 7],
        ]);
        expect(cards[0].type).toBe('unit');
    });

    it('finds cards a deck can hold by the words of their name, and no leaders, bases or tokens', async function() {
        const found = await searchDeckCardsAsync('battlefield mar', cardDataGetter);
        expect(found[0].title).toBe('Battlefield Marine');
        expect(found[0].id).toBe(await codeOf('battlefield-marine'));

        const vaders = await searchDeckCardsAsync('darth vader', cardDataGetter);
        expect(vaders.length).toBeGreaterThan(0);
        expect(vaders.map((card) => card.type)).not.toContain('leader');
        expect((await searchDeckCardsAsync('echo base', cardDataGetter)).map((card) => card.type)).not.toContain('base');
        expect(await searchDeckCardsAsync('x', cardDataGetter)).toEqual([]);
    });

    it('answers only the cards a format allows, when told which those are', async function() {
        const marine = await codeOf('battlefield-marine');
        const all = await searchDeckCardsAsync('marine', cardDataGetter);
        expect(all.length).toBeGreaterThan(1);

        const allowed = await searchDeckCardsAsync('marine', cardDataGetter, new Set([marine]));
        expect(allowed.map((card) => card.id)).toEqual([marine]);
        expect(await searchDeckCardsAsync('marine', cardDataGetter, new Set())).toEqual([]);
    });

    it('makes a changed copy of a deck and says which cards it has more or fewer of', async function() {
        const deck = await deckOf({ wampa: 3, 'battlefield-marine': 3 });

        const { decklist, changes } = await changedDecklistAsync(deck, [
            { id: await codeOf('wampa'), count: 1 },
            { id: await codeOf('battlefield-marine'), count: 3 },
            { id: await codeOf('atst'), count: 2 },
            { id: await codeOf('resupply'), count: 0 },
        ], cardDataGetter);

        expect(decklist.deck).toEqual([
            { id: await codeOf('wampa'), count: 1 },
            { id: await codeOf('battlefield-marine'), count: 3 },
            { id: await codeOf('atst'), count: 2 },
        ]);
        expect(decklist.leader).toEqual(deck.leader);
        expect(decklist.base).toEqual(deck.base);
        expect(changes).toEqual([
            { title: 'Wampa', before: 3, after: 1 },
            { title: 'AT-ST', before: 0, after: 2 },
        ]);
        // the deck it was made from is left as it was
        expect(deck.deck.length).toBe(2);
    });

    it('refuses a copy with nothing changed, an unknown card or a bad count', async function() {
        const deck = await deckOf({ wampa: 3 });
        const wampa = await codeOf('wampa');

        await expectAsync(changedDecklistAsync(deck, [{ id: wampa, count: 3 }], cardDataGetter)).toBeRejectedWithError(SimulationRequestError, /not been changed/);
        await expectAsync(changedDecklistAsync(deck, [{ id: 'XXX_999', count: 1 }], cardDataGetter)).toBeRejectedWithError(SimulationRequestError, /no card/);
        await expectAsync(changedDecklistAsync(deck, [{ id: wampa, count: -1 }], cardDataGetter)).toBeRejectedWithError(SimulationRequestError);
        await expectAsync(changedDecklistAsync(deck, [], cardDataGetter)).toBeRejectedWithError(SimulationRequestError);
        await expectAsync(changedDecklistAsync(deck, 'wampa', cardDataGetter)).toBeRejectedWithError(SimulationRequestError);
    });

    serverIntegration(function(contextRef) {
        it('answers a card search over the API, and knows nothing of a run that is not the caller\'s', async function() {
            const { harness } = contextRef;
            const client = harness.createClient();

            const search = await client.requestAsync('post', '/api/simulations/card-search', { query: 'wampa' });
            expect(search.status).toBe(200);
            expect(search.body.cards.map((card: { title: string }) => card.title)).toContain('Wampa');

            const deck = await client.requestAsync('post', '/api/simulations/deck', { runId: 'no-such-run' });
            expect(deck.status).toBe(404);
            const variant = await client.requestAsync('post', '/api/simulations/start-variant', { gauntletId: 'no-such-gauntlet', cards: [] });
            expect(variant.status).toBe(404);
        });
    });
});
