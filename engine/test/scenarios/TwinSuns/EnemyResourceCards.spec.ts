// "3 enemy resources" at a table of three: the resources can come from any opponent (CR 11.4.2), the controller
// chooses how many from each, and "its controller" is whoever controlled each resource.
describe('Cards that take 3 enemy resources, with three players', function () {
    integration(function (contextRef) {
        const setup = (overrides: Record<string, any> = {}) => contextRef.setupTestAsync({
            phase: 'action',
            format: 'twinSuns',
            player1: { leader: 'luke-skywalker#faithful-friend', base: 'kestro-city', hasInitiative: true, ...overrides.player1 },
            player2: { leader: 'darth-vader#dark-lord-of-the-sith', base: 'administrators-tower', ...overrides.player2 },
            player3: { leader: 'sabine-wren#galvanized-revolutionary', base: 'echo-base', ...overrides.player3 },
        });

        it('Scanning Officer reveals resources of both opponents and each replaces their own Smuggle resources', async function () {
            await setup({
                player1: { hand: ['scanning-officer'] },
                player2: { resources: ['pyke-sentinel', 'atst'], deck: ['wampa'] },
                player3: { resources: ['reckless-gunslinger', 'collections-starhopper'], deck: ['battlefield-marine', 'yoda#old-master'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.scanningOfficer);
            expect(context.player1).toHaveExactPromptButtons(['player2: 2, player3: 1', 'player2: 1, player3: 2']);
            context.player1.clickPrompt('player2: 1, player3: 2');
            context.player1.clickDone();

            expect(context.recklessGunslinger).toBeInZone('discard', context.player3);
            expect(context.collectionsStarhopper).toBeInZone('discard', context.player3);
            expect(context.battlefieldMarine).toBeInZone('resource', context.player3);
            expect(context.yoda).toBeInZone('resource', context.player3);
            expect(context.player2.resources.length).toBe(2);
            expect(context.wampa).toBeInZone('deck', context.player2);
        });

        it('Elia Kane looks at resources of both opponents, and the defeated one\'s controller replaces it', async function () {
            await setup({
                player1: { hand: ['elia-kane#false-convert'] },
                player2: { resources: ['pyke-sentinel'], deck: ['wampa'] },
                player3: { resources: ['atst', 'restock'], deck: ['battlefield-marine'] },
            });
            const { context } = contextRef;

            context.player1.clickCard(context.eliaKane);

            context.player1.clickCardInDisplayCardPrompt(context.restock);

            expect(context.restock).toBeInZone('discard', context.player3);
            expect(context.battlefieldMarine).toBeInZone('resource', context.player3);
            expect(context.battlefieldMarine.exhausted).toBeFalse();
            expect(context.pykeSentinel).toBeInZone('resource', context.player2);
            expect(context.wampa).toBeInZone('deck', context.player2);
        });
    });
});
