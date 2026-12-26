/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * The colour each seat of a multiplayer table is drawn in. The connected player is always blue.
 *
 * A seat colour also outlines the cards of that player's last action, so none of them may look like a highlight a card
 * can carry for another reason: the selection borders (--selection-*) and the red and blue of the effect highlight.
 * That is why no opponent is red: a red outline reads as "this enemy unit can be chosen".
 */
export const ownSeatColor = 'var(--initiative-blue)';
export const allySeatColor = '#3fc28a';
export const opponentSeatColors = ['#ff85c0', '#e0a030', '#b06fe0'];

export interface ITableSeats {

    /** The connected player's teammate in a Doubles (2 v 2) game, otherwise undefined. */
    teammate?: string;

    /** The players the connected player is up against, in seat order starting after them. */
    opponents: string[];

    /** Every other player's colour, by player id. */
    colors: Record<string, string>;

    /** The connected player's own colour. */
    selfColor: string;

    /**
     * Doubles, when the connected player plays both of their team's seats: the seat they joined as. The board keeps it
     * on the left and the second seat on the right, whichever of the two is being played at the moment.
     */
    firstSeat?: string;
}

/**
 * Sorts the other players of a multiplayer game into the connected player's teammate (Doubles only) and their
 * opponents. `others` is every other player in seat order starting after the connected player.
 */
export const getTableSeats = (gameState: any, connectedPlayer: string, others: string[]): ITableSeats => {
    const teammateId: string | undefined = gameState?.players?.[connectedPlayer]?.teammateId ?? undefined;
    const teammate = teammateId && others.includes(teammateId) ? teammateId : undefined;
    const opponents = others.filter((id) => id !== teammate);

    const colors: Record<string, string> = {};
    opponents.forEach((id, index) => {
        colors[id] = opponentSeatColors[index % opponentSeatColors.length];
    });
    if (teammate) {
        colors[teammate] = allySeatColor;
    }

    // playing both seats: each seat keeps its colour while the view moves between them
    const firstSeat: string | undefined = teammate && gameState?.ownPlayerId ? gameState.ownPlayerId : undefined;
    let selfColor = ownSeatColor;
    if (teammate && firstSeat === teammate) {
        colors[teammate] = ownSeatColor;
        selfColor = allySeatColor;
    }
    return { teammate, opponents, colors, selfColor, firstSeat };
};
