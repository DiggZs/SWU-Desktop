import { serverIntegration } from '../../../helpers/server/ServerIntegrationHelper';

// The simulator report names cards by title; the page asks for each one's picture to show it when the name is hovered.
describe('Simulator card pictures', function() {
    serverIntegration(function(contextRef) {
        it('gives the set and number of each card named in a report, and leaves out names it does not know', async function() {
            const { harness } = contextRef;
            const client = harness.createClient();

            const response = await client.requestAsync('post', '/api/simulations/card-images', {
                titles: ['Wampa', 'Darth Vader, Dark Lord of the Sith', 'No Such Card', 42],
            });

            expect(response.status).toBe(200);
            const cards = response.body.cards;
            expect(Object.keys(cards).sort()).toEqual(['Darth Vader, Dark Lord of the Sith', 'Wampa']);
            expect(cards['Wampa'].types).toEqual(['unit']);
            expect(typeof cards['Wampa'].setId.set).toBe('string');
            expect(cards['Wampa'].setId.number).toBeGreaterThan(0);
            expect(cards['Darth Vader, Dark Lord of the Sith'].types).toContain('leader');
        });
    });
});
