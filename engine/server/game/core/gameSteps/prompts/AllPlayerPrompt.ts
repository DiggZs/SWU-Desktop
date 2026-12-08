import type { Player } from '../../Player';
import { UiPrompt } from './UiPrompt';

export abstract class AllPlayerPrompt extends UiPrompt {
    public abstract completionCondition(player: Player): boolean;

    public override activeCondition(player: Player) {
        return !player.eliminated && !this.completionCondition(player);
    }

    public override isAllPlayerPrompt(): this is AllPlayerPrompt {
        return true;
    }

    public override isComplete() {
        // a player who has been eliminated has nothing left to answer
        return this.game.getPlayers().every((player) => player.eliminated || this.completionCondition(player));
    }
}
