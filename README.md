<p align="center"><img src="client/public/swu-desktop-eye.svg" width="160" height="160" alt="SWU Desktop logo: a gold grille eye"></p>

# SWU Desktop

Star Wars: Unlimited on this computer, against local AI players. Formats: Premier, Eternal, Twin Suns
(3 or 4 players), 1v1 Twin Suns and the others the engine knows, plus the Doubles (2 v 2) game mode. Everything runs locally;
nothing is published anywhere.

It is built on the open-source Karabast simulator (engine `forceteki`, client `forceteki-client`, both MIT),
extended here with AI players, 3-4 player Twin Suns and 2 v 2 Doubles in the rules engine, a multiplayer table, a
deck simulator and game history. See *Licence* at the end.

## Download

**[Download SWU-Desktop-Setup.exe](https://github.com/DiggZs/SWU-Desktop/releases/latest/download/SWU-Desktop-Setup.exe)**
(Windows 10 or 11), the newest version, and run it to install. It is a small file that opens at once and downloads
the app (about 220 MB). It keeps itself up to date from then on. Earlier versions are on the
[releases page](https://github.com/DiggZs/SWU-Desktop/releases); the other files there are for the app's own updates.

**Mac** (macOS 13.5 or later): download
[SWU-Desktop-mac-arm64.zip](https://github.com/DiggZs/SWU-Desktop/releases/latest/download/SWU-Desktop-mac-arm64.zip)
for Apple silicon (M1 and later) or
[SWU-Desktop-mac-x64.zip](https://github.com/DiggZs/SWU-Desktop/releases/latest/download/SWU-Desktop-mac-x64.zip)
for an Intel Mac, unzip it and move **SWU Desktop** to Applications. It is not signed by Apple, so the first time
the Mac will not open it: open **System Settings > Privacy & Security** and click **Open Anyway** next to SWU
Desktop. The first start puts the app in `~/Library/Application Support/SWU Desktop` (decks, history and logs are
kept there too) and takes about half a minute; it keeps itself up to date from then on. To remove it, move SWU
Desktop to the Bin (Trash), and that folder too if you do not want your decks kept.

## What is in the app

| | |
| --- | --- |
| ![The New game screen: the format, the AI's difficulty and a map of the table](.github/screenshots/new-game.png) | ![The Deck selection screen: a seat for each player, each with its deck](.github/screenshots/deck-selection.png) |
| **New game** - pick the format (Premier, Eternal, 1v1 Twin Suns, Twin Suns for 3-4 players, Doubles 2 v 2) and how hard the AI plays. | **Deck selection** - a deck for every seat: one you kept, a deck link, or a sample deck; then one click on **Play**. |
| ![A game in progress against the Normal AI](.github/screenshots/table.png) | ![The Deck simulator: two decks, played by the AI against each other](.github/screenshots/simulator.png) |
| **The table** - a game against the AI, with the game log beside it. | **Deck simulator** - two decks played by the AI against each other, as many games as you like, with a report. |

The pictures leave the card art and table backgrounds out (plain tiles in their place); in the app they show as usual.
**My games** (every finished game, with win rates by deck, mode and AI level) is under *My games* below.

## Start and stop

- **Start:** double-click **SWU Desktop** on the Desktop (or `SWU Desktop.exe` in this folder).
  A window opens with a loading screen and then the app (about 10-20 seconds).
- **The window is a program of its own** (Electron, in `tools\app-window`, with its own copy of the Chromium
  engine): it does not use Edge or Chrome, their profiles or their settings. What it keeps (decks, settings, the name
  you play under) is in `.app-data`; the first start takes it over from the Edge window used before (`.app-profile`,
  left as it was). Links to other sites open in your normal browser. Keys: F11 full screen, F5 reload, Ctrl +/-/0
  zoom, F12 developer tools. The window is needed: without `tools\app-window\node_modules\electron` the app does not
  start (`logs\launcher.log` says how to install it).
- **Only the window can use the servers.** The game server and the interface listen on this computer only
  (127.0.0.1), on ports picked free at each start, so another program on a port never stops the app. Each start
  makes a new access key that only the servers and the window get, and the servers refuse any request without it, or
  from another site or address (`tools\server-guard.js`), so neither another program nor a web page in your browser
  can use them. The window keeps showing the app at `http://localhost:38917` (`tools\app-ports.js`) and leads that
  address to this start's servers, so what it keeps there stays.
- **Stop:** close that window. The two local servers stop with it.
- If something is left running: `tools\stop.cmd`.
- To see what the launcher is doing: `start-with-console.cmd`. Logs are in `logs\`.

## Processor load

- **The interface runs from a built copy** (`client\.next-prod`), which is much lighter than the development
  server it used before: nothing is compiled while you play, and the page runs without the development checks. The
  launcher uses the built copy whenever it is newer than the interface's source; after a change under
  `client\src` it falls back to the development server (and says so in `logs\launcher.log`) until
  `tools\build-client.cmd` has been run again (a few minutes). `--dev-client` on the launcher forces the
  development server.
- **Simulations** are the heavy part: each game at once keeps one processor core fully busy for as long as the run
  lasts. Two controls on the Simulator page set how hot that runs: **Games at once** (1 is half the load of 2), and
  **Processor load** (Full, Half or Quarter), which makes each game rest between moves so that it uses about that
  share of a core; a run at Half takes twice as long. `defaultProcessorShare` in
  `engine\simulator-settings.json` (1, 0.5, 0.25...) sets what the page starts on. The simulation processes also
  run below normal priority, so a game you are playing and everything else on the computer goes first.
- **A game against the AI** uses one core while an AI is thinking: up to 0.6 seconds an action on Normal and up to
  4 seconds on Hard (2 seconds on Normal at a table of 3 or 4). Nothing runs between actions. The AI starts thinking
  as soon as it is its turn to act; the short pause that lets you follow its moves (0.7 seconds) runs while it
  thinks, so a move it thinks longer about than that is not held back any further.
- The app no longer measures and logs every game state it receives to the browser console (set
  `NEXT_PUBLIC_DEBUG_GAME_STATE=true` in `client\.env.local` to get that back for debugging).

## Moving it to another computer

`tools\node26\node.exe tools\package\build-package.js` (run from this folder, after `tools\build-client.cmd`)
makes two things in `dist\`:

- **`SWU-Desktop-Setup.exe`**: the whole app in one file. Copy it to the other computer (a USB stick will do) and
  run it: it asks where to install (your own `AppData\Local\Programs\SWU Desktop` unless you choose otherwise, so
  no administrator rights are needed), unpacks the app, puts shortcuts on the Desktop and in the Start menu, lists
  it under Settings > Apps, and offers to start it. Nothing is downloaded.
- **`SWU Desktop\`**: the same app as a plain folder that runs from wherever it is put; **`SWU Desktop.exe`** in
  it starts the app.

The other computer needs Windows 10 or 11 and an internet connection the first time it starts: Node, the app window,
the game server and the interface are all inside. The card data and card images are not: the first start downloads
the card data from FFG's card database (into `.app-data\card-data`, again when it is a day old), and the window loads
the card images from Karabast's image store. Your decks, settings, game history and simulation reports travel
with it; add `--no-personal-data` for a clean copy to give to someone else, and `--folder-only` to skip the setup
file. Installing over an earlier copy updates it: the setup closes the app if it is running, replaces the app's files
(nothing of the old version is left among them) and keeps the decks, settings and history already there. Before it
changes anything, the setup checks its own contents against a checksum made when it was built, so a file damaged in
copying is refused rather than half-installed.

The package holds only what the app runs: the game server's built code and run-time packages (not its source, tests or
build tools), Node without npm, and the app window as a program of its own (`tools\app-window\runtime`), English only,
with Electron's switches for running it as a plain Node or attaching a debugger turned off. The game server and the
interface answer this computer only (127.0.0.1), and each copy of the app signs its session with a secret of its own,
made on its first start and kept in `.app-data`.

To remove an installed copy: Settings > Apps > SWU Desktop > Uninstall, or `Uninstall.exe` in its folder. It
closes the app if it is open, asks whether to keep your decks, settings, game history and simulation reports (kept,
they stay in that folder, and installing there again brings them back), and removes the rest, the shortcuts and the
Apps entry. `Uninstall.exe --quiet` does it without a window, keeping that data unless `--remove-data` is added. It
refuses to touch the development copy (this folder). The `.exe` files are built on this computer with the C# compiler that is part of
Windows and are not code-signed, so a computer that received the file over the internet (rather than from a USB
stick) may show Windows' "unknown publisher" warning first: *More info*, then *Run anyway*. Each `.exe` runs without
administrator rights and shows its name and version (the build date) in its Properties.

An installed copy has no development tools: it cannot rebuild the interface or the game server, and the
maintenance commands below are for this folder, not for an installed copy. To update an installed copy, build the
engine and the interface, then run `tools\release.cmd` here (`--restart` to restart the copy at once): the copy
takes the parts that changed the next time it starts, keeps its decks and history, and goes back to its previous
version if the new one does not start. Every release is signed (Ed25519 and ML-DSA-65); a copy takes only releases
signed with the keys it was installed with (`%USERPROFILE%\.swu-desktop\release-keys`, never in the repository).
`tools\release.cmd --publish` also publishes the release, with a setup file and the Mac builds, on GitHub, where
copies installed from a published setup look for updates (`--no-mac` publishes it without the Mac builds).

## Playing

The home screen sets up one game:

1. **Format** - Premier, Eternal, 1v1 Twin Suns (a Twin Suns deck against one opponent, with the Plan and Blast
   counters), Twin Suns or **Doubles** (2 v 2, with Premier or Eternal decks; see below). More formats are under
   *More formats*.
2. **Your deck** - pick one you kept earlier, or paste a deck link from **swudb.com** or **swustats.net**
   (tick *Keep in my decks* to have it listed next time).
3. **Opponents** - for Twin Suns choose a table of 3 or 4; in Doubles the first seat is your ally, played by an AI
   or by **You** (see below). Each AI has a difficulty (Normal / Hard) and an optional deck link; left
   empty, it plays a copy of your deck.

**Start game** goes straight to the table. **Quick play with a sample deck** needs no deck at all: the app builds
one for a random leader and base, from cards of their aspects, mostly units, with plays from the first round.
*Playing as* (top right) is the name you are shown under. *Rules* opens FFG's official rules pages in your browser.

Deck links need the internet (they are fetched from the deck site). Everything else works offline.

### Doubles (2 v 2)

FFG's *Game Mode Overview: Doubles* (under *Rules* in the app).
You and an AI ally play two AI opponents, each player with their own leader, base and deck of the chosen format.

- The teams alternate turns, and a team takes **one action** a turn, by either of its players. The action comes to
  you first; **Teammate Acts** leaves it to your ally (who hands it back if they have nothing worth doing).
- Your ally's leader, hand count and resources are at the **bottom right**, beside your own; the two opponents are
  along the top. Teammates see each other's hand: click your ally's *Hand* count.
- The table is laid out like the four-seat mat: every player's **ground arena is towards the middle** of the table
  and their **space arena at its outer end**, so the two seats on the right have their arenas the other way round
  from the two on the left.
- When the action is yours and your AI ally has something worth doing with it, it says so in a speech bubble above
  its tray ("I could play ...", or "Let me take this one: ..." for a big play). **Let ally act** in the bubble is
  the same as **Teammate Acts**. The ally keeps to what it said: left the action on that board, it does exactly
  that (the attack it named, at the defender it named) rather than think again and pick something else.
- **Playing both seats:** choose **You** for the ally on the home screen and only the two opponents are AIs. The
  table shows the seat that has to act, tagged *PLAYING*, with its hand; the seats and their colours stay where
  they are. **Switch Seat** (in place of *Teammate Acts*) moves you to your other seat.
- The initiative is shared. When either of you takes it, your team is done for the round.
- There is no passing while the initiative can still be taken. Once the other team has taken it, **Pass** ends
  your team's round (the rules sheet only says "players may not take the pass action"; a team with nothing left to
  do has to be able to stop, so this is how the app reads it).
- A base with no HP left stays in the game and can still be healed. A team loses when **both** its bases are down.
- Your ally's cards in play are *friendly* to you: your "friendly unit" effects and upgrades can pick them, their
  Sentinels protect your units and base, and yours protect theirs. Card text that counts or checks "friendly"
  cards ("for each friendly unit", "if a friendly unit was defeated") includes your ally's. Text that says "you
  control" means your own cards only, because the Doubles rules say you do not control your ally's cards. You
  still cannot attack with their units, pay with their resources or units, or play from their hand. "Choose a
  player" lets you pick your ally. Unique cards are counted for each player: you and your ally may
  each have a copy in play.

## My games

**My games** on the home screen lists every game you have finished, newest first: the result, your deck, the
leaders you faced and at which AI level, your ally in Doubles, the mode, rounds and time. Above the list are your
games won and lost, your win rate and current streak, and win rates **by deck** (a deck is known by its leader and
base, so renaming it keeps its games together) and **by mode and AI level**. The *Mode* and *Opponents* buttons
narrow all of it down, for example to Twin Suns against Hard. **Download CSV** saves the games shown as a
spreadsheet, **Delete** takes one game out, and **Clear history** empties the list (each asks once more first).

A game counts once it ends, including one you leave (leaving concedes). A game undone past its end leaves the list
and comes back when it ends again. The games are kept by the game server, one file per player, in `data\history\`
(the most recent 2,000). `GAME_HISTORY=false` on the engine turns the record off, and `GAME_HISTORY_DIR` moves it.

## Your triggered abilities

Every triggered ability of yours ("When Played", "On Attack", "When Defeated" and the like) waits for a click:
the card and what it does are shown, and it resolves when you choose it. That includes a trigger that is the only
one waiting and the last one left of several, which the online version resolves by itself, so no trigger goes
by unseen when you are practising a deck. Two exceptions: a trigger that would do nothing is skipped, and a set
of identical triggers still asks once whether to resolve them one at a time or all together. The AI players'
triggers resolve without stopping.

## The AI players

There are two levels, **Normal** and **Hard**. They play by the same rules of thumb and know the same things
about their own deck; what sets them apart is how far ahead they plan and what they make of the cards they
cannot see.

- **Planning.** The AI thinks before each action: on a private copy of the game it plays out
  whole lines with the real rules (its action, every target and choice in it, your best reply, its next action
  and so on), scores where each line ends (units, damage on bases, cards, resources, initiative, a win or a
  loss) and takes the best. **Normal** plans **2 actions ahead** (its action and your reply). **Hard** plans
  **up to 5 ahead** (its action, your reply, its next, your next, its third): it looks one action deeper at a
  time for up to 4 seconds and goes with the deepest look it finished, so on a crowded board it may stop at 3
  or 4.
- **How Hard judges a line.** A round that is half played is hard to judge: who still has attacks to make, what
  taking the initiative now gives away. So in two-player games and in Twin Suns Hard does not score a line where
  its look stops. It plays the rest of the round out from there, by rule of thumb for every player, and scores
  the position the round ends in. In Doubles it spends that time on looking deeper instead, which wins more
  games there. Normal scores a line where its two actions end.
- **How much stronger Hard is.** Against Normal with the same deck (real tournament lists, both seat orders):
  about 6 two-player games in 10 (39 of 64), about 3 Doubles games in 4 for a Hard team (16 of 21), and in
  four-player Twin Suns, where an equal player wins 1 game in 4, a lone Hard among three Normal players won
  14 of 32 and a lone Normal among three Hard players 2 of 24. Looking further ahead is worth less than it
  sounds in a two-player game, because the cards you have not shown cannot be planned against for certain.
- **What it knows about your cards.** Like a player who knows the decks of the format, the AI knows your deck
  list (which cards, how many copies), but neither level sees your hand, your deck order or your face-down
  resources, unless a card's ability shows them. In its private copy those places hold blank stand-in cards
  that you are never assumed to play. **Normal** therefore plans only against what is on the table: your
  units, upgrades, leader and base. **Hard** also remembers every card of yours it has seen (played,
  discarded, revealed, or shown to it by an effect). A card it watched go back to your hand it expects you to
  still hold, and it expects further copies of the cards you have already shown to be somewhere in your hand,
  deck or resources. It then checks its 3 best moves again (with a quarter of its thinking time) against the
  hand you likely hold: of the cards of your list it cannot see, a random handful left your deck, and of
  those you put down as resources, round by round, the ones you would miss least with the resources you had
  then (expensive cards and spare copies early); the rest is your hand, which so leans to the cards that fit
  your curve. In that check you play those cards as you see fit, and it takes the move that does best across
  both looks. It changed Hard's pick in about 1 decision in 7, and in Hard against Hard without it (copies of
  the same deck on the Premier bench lists, both seat orders) it won 43 of 80 games: too few to call it
  stronger, though it costs no extra time. `BOT_HAND_GUESSES=false` switches it off.
- **Its own deck.** Both levels know their own deck list and use it for odds: they mulligan a hand in the bottom
  third of the hands their deck deals, and when choosing a resource they weigh the chance of drawing a cheaper
  play against keeping the card. A hand is rated by what it can play in each of the first rounds, units first:
  an event or upgrade only counts once a unit is down to use it, so "attack with a unit" events do not make a
  hand with no early units look playable. Against the earlier rule that counted every card by cost alone, this won
  51.4% against 44.5% of the games in which the two rules chose differently (1,194 such games, Normal mirror
  matches on the 33 Premier bench lists).
- **What a unit does when it is played.** A unit pays for its text with its body: the smaller its power and HP
  are for its cost, the more of the card lies in what it does. The AI works that out from the numbers printed on
  the card (a unit with no text has about 2 × cost + 1.5 in power and HP together; no card is named anywhere).
  When its look-ahead shows that playing a unit now would leave its "When Played" ability unused (nothing to
  target, a condition not met, an offer turned down), it counts that part of the card as thrown away. So a small
  unit that is mostly ability (a 2/1 for 3 that gives a resource only if you control three units) stays in hand
  until the ability does something, and the AI attacks, plays something else or takes the initiative instead; a
  unit that is mostly body (a 5/4 for 4 with a similar ability) is still played for the body. Both levels do
  this, in two-player games. It covers units played from hand, not leaders, upgrades or events (an event or
  action that would do nothing was already never chosen), and it is something the AI sees in its look-ahead, so
  an AI with the planning switched off does not know it. In a small check it played no worse: Hard with it
  against Hard without it, copies of the same deck on the first 12 Premier bench lists, both seat orders, won 14
  of 24 games (too few games to call it stronger).
  `BOT_ENTRY_VALUE=false` switches it off (`BOT_AUTOPLAY_ENTRY_VALUE` sets it for the client's seat alone in
  self-play).
- **Attacking before an attack can be taken away.** An attack left until later is one the opponent can take away
  first, by defeating or bouncing the unit before it attacks. Each move the AI considers is charged for the base
  damage its still-ready units put at risk until their attacks, by the chance each is taken off first: from the
  board at both levels (an enemy ready unit in the same arena that would defeat it in an attack; a Shield or a
  friendly Sentinel in the way keeps it safe), and at Hard also from your deck list (the chance your hand holds
  removal that would take it off and that your ready resources pay for, read from each event's own words: defeat,
  return to hand, or deal enough damage). Once every opponent has ended their round (taking the initiative ends it,
  a plain pass does not), nothing is at risk and the order is free. By rule of thumb, which Normal falls back on
  and which plays out the rest of the round in Hard's look-ahead, a unit that changes nothing as it arrives (no
  When Played ability, Sentinel, Ambush or other text but When Defeated) waits for an attack worth making;
  Sentinels, Ambush units, upgrades and events may still go first. Hard with it against Hard without it, copies of
  the same deck on the Premier bench lists, both seat orders, won 43 of 80 games (no worse; too few games to call
  it stronger).
- **A unit about to be defeated in a fight attacks first.** A unit that one of your ready units would defeat in an
  attack is taken to be the one you attack when it is the most valuable unit within your reach (a higher risk than
  before), and it attacks before the AI plays a new unit, since that unit can as well come after it. A friendly
  Sentinel no longer counts as protecting a unit that is a Sentinel itself: your attacker may pick either. Hard
  with it against Hard without it, copies of the same deck on the Premier bench lists, both seat orders, won 46 of
  80 games. `BOT_THREATENED_FIRST=false` switches it off.
- **The race.** In a two-player game the AI works out, before each decision, how many rounds each side needs to
  defeat the other base with all its units attacking every round. Behind in that race, it counts the HP left on
  its own base and your attacks still to come for up to 30% more, so it prefers stopping damage to dealing it;
  ahead, it counts your base and its own attacks for more. The stance holds for the whole decision. Hard with it
  against Hard without it (same test) won 46 of 80 games. `BOT_RACE_CLOCK=false` switches it off.
- **Lasting effects.** A unit whose constant ability changes the stats of every unit on a side (each enemy unit
  gets -2/-2, each friendly unit gets +1/+1) is also counted for the units that side is likely to play while it
  stays: up to one and a half more, fewer when that player holds few cards (half that for an effect on only some
  units). Hard with it against Hard without it (same test) won 43 of 80 games; few decks have such cards.
  `BOT_LASTING_EFFECTS=false` switches it off.
- **Resources for the leader.** The AI goes on putting a card down as a resource each round until its leader can
  deploy, where it used to stop once its hand could be paid for (it left a 6-cost leader on 5 resources). Hard
  with it against Hard without it, copies of the same deck on the Premier bench lists, both seat orders, won 41 of
  80 games: no stronger on those lists, but the leader comes out.
- **Units that stay exhausted.** A unit whose own rule keeps it from readying (Rampart, Enjoy the Exit, below 4
  power) is counted as one that attacks no more, and an Experience token goes to it first, since that is what
  lets it ready. Hard with it against Hard without it, 80 games of the one bench list that plays Rampart, both
  seat orders, won 52. Rules that only apply at one regroup phase (Dryden Vos, Hijacked AT-ST, Carbonite Chamber)
  are not seen during the action phase and are not counted.
- **A lost game at a Twin Suns table.** When the AI finds that the other players beat it whatever it does, every
  move it looked into scores as the same loss, and its pick among them used to say nothing (with 2 HP left and a
  unit that could defeat any other base, it played a unit from its hand). It now takes the move that leaves it
  best off if the others then leave its base alone: a win first (defeating a base heals 5 and ends the game with
  the phase, and its remaining attacks and the Blast counter may still put it ahead), then a shared win, then the
  higher place when the game ends with the phase, then staying in a game that goes on. Not benchmarked against the
  AI without it: it only acts in games the AI already counts as lost.
- **"May" abilities.** An optional ability is used only when the card it would go on is one it is meant for: the
  AI passes rather than give a Weakness token or a stat penalty ("give a unit -4/-0") to its own unit, or a Shield
  or a heal to yours.
- **Twin Suns (3 or 4 players).** The same planning, with every seat in the line playing for itself: each
  player is assumed to pick the action that is best for *them*, not the one that is worst for the AI. A position
  is scored by how the AI's base stands against the healthiest other base and against the table as a whole, and
  the fewer HP the weakest base has left, the more that counts (the game ends at the end of the phase in which a
  base falls, and the most remaining HP wins). So the AI does not finish off a player when that hands the game
  to somebody else, it goes after the leader instead, and it takes a kill or the Blast counter when that ends
  the game in its favour. Taking the initiative, Blast or Plan are moves it weighs like any other. Hard knows
  the decks are singleton, so it does not expect a second copy of a card you have shown. At a table of 3 or 4
  Normal may think for up to 2 seconds (0.6 in two-player games), because every line costs more to play out.
- **Doubles.** The AI plans for its team: the action after its own is the other team's best reply, and both
  bases of a team are counted together, as are the Sentinels that protect them. Teammates see each other's hand
  (that is a Doubles rule), so an AI plans with its ally's real hand and resources and still knows nothing of
  the other team's. With an AI ally it also works out lines that start with **Teammate Acts**, and when one of
  those is best it hands the action over and the ally plays the line found. With you as its ally it never ends
  your team's round by itself, and it leaves the action to you when it has nothing worth doing. Two AIs on a
  team treat each other the same way: the one given the action hands it back rather than end the round, and
  neither takes the initiative or passes while the other still has something useful to do.

Switches (environment variables for the engine; none is needed for normal play): `BOT_SEARCH=false` turns the
planning off, `BOT_SEARCH_MS` and `BOT_SEARCH_DEPTH` change how long and how far it thinks (`BOT_SEARCH_STEPS`
gives it an amount of work instead of a time, which the tests use: the same on every machine), `BOT_TRACE=true`
logs every AI decision (with the depth each search reached and the action each look settled on),
`BOT_SEARCH_DEBUG=true` prints the lines it compared, and `BOT_PLAYOUT=true` or `false` makes Hard play its
lines out to the end of the round in every mode or in none.

**Looking back on how the AI played.** Every game with an AI player is written to `data\ai-review\` in the app
folder (the newest 30 games are kept): the game log, and between its lines every answer each AI player gave. For
each action it took the file also shows what it could see as it chose (its hand, its resources, the damage on each
base) and the best first actions its look-ahead weighed, with their scores and the one it picked. It holds nothing
of your hand. `AI_REVIEW=false` turns it off; in tests and AI self-play it is off unless `AI_REVIEW=true`.

## Deck simulator

**Simulator** on the home screen plays two decks against each other, both run by the AI, as many times as you ask
(Premier, Eternal, 1v1 Twin Suns or Open; two players only). Each deck can be played by Normal or Hard (Hard takes about a minute a
game against Normal's 7 seconds, so the page warns before a long Hard run and gives an estimate). Each AI knows
both decks' lists but not the other's hand, as in the rest of the app, and the first player alternates game by game. The
games run on the game server in processes of their own, one processor core per game at once (2 at once unless
you choose otherwise), so a run does not slow down a game you are playing.

A forecast run time is always on the page, worked out again every minute (and at once when a run starts, finishes
or joins the queue): before a run, the estimate and the clock time it would finish, after any run already going;
for a run or gauntlet in progress, the time left and the finish time, in its history row and above its report,
from the usual game length until the first games finish and then from the run's own pace; for a run waiting in
line, when it should start and finish; and for a stopped one, how long it took.

The report fills in as games finish and is kept in the page's history (files in `data\simulations\`):

- win rates overall, going first and going second, and how long games ran (rounds, time, actions);
- **consistency**, round by round and for each deck: how often it had *nothing to play* (no card in hand it had
  the resources for at its first action of the round, with aspect penalties and discounts counted: drawing dead),
  how often it played no card at all, how often it left resources unspent and how many (playing under curve), and
  the win rate of the games where a round was dead. Above the table are the same figures for rounds 1 to 4 and
  for all rounds, and the number of games with a dead round in rounds 1 to 4. A round counts when its action
  phase was played to the end, so the round a game ended in is left out. Runs made before 7 December 2026 did not
  record this and say so;
- each deck's turn 1 plays, the cards it resourced at setup, and the opening sequences (cards played in rounds
  1 and 2) with the strongest and weakest win rates;
- card impact: how often each card was drawn, played and resourced, when it was first played, and the win rate
  when played against when drawn and left in hand;
- the strongest and weakest single plays (the actions that moved the AI's own reading of the game most);
- the full game log of each deck's biggest win and worst loss.

With one finished run open, **Compare** on another run in the history shows the two side by side, older first: each deck's win
rates (overall, going first, going second) with the change and its ± margin (a change in bold is bigger than chance
alone would give at those game counts), average game length, the cards only one run saw, and the cards whose win
rate when played moved most. Use it for a deck before and after an edit, against the same opponent. When both
runs recorded their rounds, it also sets the consistency figures side by side (dead rounds and games with one in
rounds 1 to 4, rounds with no card played, resources spent), green when the change is for the better.

**Try card changes** (on a finished run's report, and on a gauntlet's page) is where a deck is edited for a
re-run: the deck is listed card by card with − and + for the copies of each, cards are added by name (only cards
legal in the run's format are offered; hover a name to see the card), and the panel lists what was changed and
the deck's size. **Play the changed deck** plays the changed copy against the same opposing deck, or the same
gauntlet opponents, at the same AI levels; the game server refuses a deck that is not legal and says why. The
new run opens with the comparison against the original already showing, headed by the card changes; a changed
gauntlet shows each matchup's win rate before the changes and the move. Changed copies are marked *Card changes*
in the history. Your saved decks are not touched: the change exists only in that run. Either deck of a run can be
the one changed; the leader and base stay as they are.

**Gauntlet** (the switch above Deck B) plays Deck A against a whole field instead of one deck: tick any of the real
tournament lists kept with the app (`tools\bench-decks\`, by team, for the chosen format; a list that is not legal
in that format is greyed out) and any of your own decks, and choose the AI level the opponents play at. Each
opponent is a run of its own, played one after another, with the games you ask for against each. The gauntlet is
one row in the history; its page shows the games won in all, the average matchup, how many matchups Deck A is
favoured or unfavoured in (by more than the ± margin), and every matchup, hardest first or in the order played,
with its win rate and margin. **Report** opens a matchup's full report.

**Download CSV** (on a report, or a gauntlet's page) saves it as a spreadsheet: the run, the win rates, game
length, and each deck's consistency, card impact, setup resources and turn 1 plays, each table under its own heading.
**Print / PDF** prints the report on white paper without the page's buttons (choose *Save as PDF* in the print
window for a file).

Limits for hosting (`engine\simulator-settings.json`, read again on every request): `maxGamesPerRun` (1000),
`dailyGameQuotaPerUser` (0 = no limit; games a run has yet to play count against it until it is stopped), `maxSimultaneousRuns` (1; others wait in a queue), `maxParallelGames` (4),
`defaultParallelGames` (2), `defaultProcessorShare` (1; see *Processor load*) and `maxGameMinutes` (30, after which a game is abandoned and listed as unfinished; longer by as much for a run at less than full processor load).
`maxGamesPerRun` also caps a gauntlet's games in all, and a gauntlet has at most 64 opponents.
`SIM_DATA_DIR` and `SIM_SETTINGS_FILE` move the history and the settings file.

## What is where

| Folder | What |
| --- | --- |
| `engine\` | Rules engine and game server (a port picked at each start in the app, 9500 with npm run dev). AI lives in `server\gamenode\ai\`. |
| `client\` | The app's interface (a port picked at each start in the app, shown at `localhost:38917`; 3000 with npm run dev; see `tools\app-ports.js`). Card images are not part of the app: the window loads them from Karabast's public image store (`karabast-data.s3.amazonaws.com`), as Karabast does, and keeps each one in its cache (`.app-data`), so cards seen once show offline too. |
| `rules\` | The official rules documents (Fantasy Flight Games' PDFs), for reference while developing. Kept locally: not in the repository or in any package. |
| `tools\` | Launcher, bundled Node (`node26\`, not in the repository), image downloader, stop script, the list of AI benchmark decklists (`bench-decks\sources.json`; `fetch-bench-decks.js` downloads the lists), the interface build command, the packaging script (`package\`) and the updater and release command (`update\`). |
| `dist\` | What the packaging script and the release command make: the setup file, the app as a folder, and releases (`updates\`). |

## Maintenance

- **New card set:** the app downloads the new cards from FFG by itself, within a day (`tools\card-data.js`). For
  the tests, run `npm run fetch-cards` in `engine\`. The images come from Karabast's image store as soon as Karabast
  has them. (`tools\download-assets.js` still makes a local mirror in `client\public\swu-assets` for
  working offline in development: set `NEXT_PUBLIC_LOCAL_ASSETS_PATH=/swu-assets` in `client\.env.local` to use it.
  The package never includes it.)
- **Tests** (from `engine\`, with `tools\node26` on the PATH): `npm run test-parallel`.
- **Mac builds:** `tools\node26\node.exe tools\package\build-mac-package.js` makes `dist\SWU-Desktop-mac-arm64.zip`
  (Apple silicon) and `dist\SWU-Desktop-mac-x64.zip` (Intel) on this computer, from the same build as the Windows
  package plus the Mac's own Node and Electron (`--arch x64` for one, `--no-personal-data` for a clean copy). The
  Mac makes the window app from Electron and signs it for itself at the first start (`tools\mac\`).
  `tools\release.cmd --publish` adds both to each release it publishes on GitHub, with Mac updates signed by the
  same release keys, so the latest release always has them. For a release published with `--no-mac`,
  `tools\release-mac.cmd` (`--tag <tag>` for one that is not the latest) adds them afterwards, from a copy at that
  release's commit. The GitHub workflow *Mac packages* (`.github\workflows\mac-package.yml`, run by
  hand or for each release tag) builds both on Windows and checks each on a real Mac of its kind: first start, the
  game on screen, everything stopping with the window.
- **AI-vs-AI soak test:** start the engine with `BOT_AUTOPLAY_HUMANS=true BOT_ACTION_DELAY_MS=0`, then
  `node scripts/bot-selfplay.js --games 20 --format premier` (or `eternal`; `--format twinSuns --players 4` and
  `--doubles` exist for tables of more players, but the AI is tested on 1 v 1 games). That mode makes the AI play **your** seat too, so run it on a second engine
  (`GAME_NODE_SOCKET_IO_PORT=9511`, `--url http://localhost:9511`), never on the one the app is using.
- **Comparing two AIs:** on that second engine, `BOT_AUTOPLAY_DIFFICULTY` and `BOT_AUTOPLAY_SEARCH=false` choose
  how the client's seat plays (with `BOT_AUTOPLAY_ALLY=true` its Doubles ally plays the same way, and with
  `BOT_AUTOPLAY_AS_BOT=true` the game treats the client's seat as an AI's, not a person's, so a whole team
  is set against the other), and `--difficulty hard --mirror` (or `normal`) makes the AI seat play a copy of the same deck;
  the script's summary counts the wins of each side. Run it both ways round (`BOT_SEARCH=false` with
  `BOT_AUTOPLAY_SEARCH=true` swaps which seat looks ahead), since going first matters. In this mode the client's
  seat is not asked to click its triggers, so that the AI playing it is on equal terms with the AI seats.
- **Benchmark decks:** AI strength is measured with real competitive decklists from swudb.com, kept in
  `tools\bench-decks\` (`premier\`, `eternal\` and `twinSuns\`, by the formats each list is legal in): lists
  published by the Gonk Gang team (SWUDB users Grong and PineappleSWU) and by VeiledShot (a SWU YouTuber: his
  current lists are the swudb.com links in his video descriptions, his SWUDB profile only has older ones). Neither
  has published Twin Suns lists, so the 18 in `twinSuns\` are by the SWUDB user KimpsleyBrown. Add `--decks ..\tools\bench-decks` to the
  self-play command to play them in turn (`--team VeiledShot` or `--team "Gonk Gang"` for one source). To add or
  refresh lists, edit `tools\bench-decks\sources.json` (the id is the end of a `swudb.com/deck/<id>` link) and,
  from `engine\`, run `..\tools\node26\node.exe ..\tools\fetch-bench-decks.js` (needs the internet).

## Known gaps

- The AI's planning stops at the end of the round, so it does not plan several rounds ahead (looking two actions
  into the next round was tried, and won 23 of 48 games against Hard without it, so it was taken out). Hard reaches its
  full 5 actions only when the board is small enough to finish in its 4 seconds; at a four-player table it
  usually gets 3 or 4 deep. Choices with many parts (splitting damage, picking from revealed cards) are made by
  rule of thumb inside a line.
- At a table of 3 or 4 the AI's private copy of the game keeps only the top cards of each deck, to stay fast. That is
  not knowledge of any deck: its own deck is shuffled (it knows what is left in it, not the order), and every
  opponent's deck, hand and resources are blank stand-ins it never expects to be played. Captured units are copied
  in every mode, each with its real owner. In every mode a Clone is copied as the unit it is a copy of (so
  it counts as unique there), and effects that last "for this phase" are not carried over: a unit that only such
  an effect is keeping alive is given 1 HP. How often an ability with a limit has been used (a leader's deploy,
  a base's epic action, "once per round") is carried over. If a copy cannot be built at all, the AI plays that
  action by rule of thumb.
- A menu with many buttons is tried with its first few only, and the AI gives every possible action one look before
  it looks at a second way of paying for or aiming any of them.
- Credit tokens: the AI pays with ready resources first and uses only the Credit tokens a cost cannot be paid
  without. It spends Credit tokens first when an opponent has a card in play that can defeat or take them again
  (Lieutenant Gorn, Arvel Skeen), and keeps one back when its own leader or cards spend Credit tokens (Lando
  Calrissian, Cad Bane). Whether to play a card it can only afford with Credit tokens is weighed by its look-ahead,
  which values a Credit token above a ready resource because it carries over to the next round.
- Bolster X (new in the next set, *SKY*): "When a friendly unit enters play, you may defeat a friendly unit with
  Bolster X to give X Experience tokens to the unit that just entered." The upstream engine had not built it yet
  (its SKY preview data only lists the keyword), so it is the app's own. It is offered for a unit played or put
  into play, a token unit created and a leader deployed as a unit, not for a leader deployed as a Pilot or for the
  Bolster unit entering itself. Every friendly unit with Bolster is offered, each as its own optional trigger
  asked of the player who controls it, so several can be defeated for the same unit and their Experience adds up.
  In Doubles that includes your ally's: when you play a unit your ally may defeat their Bolster unit for it, and
  when your ally plays one you are offered yours. Bolster on one unit from more than one source adds up, like Raid. A Bolster unit defeated to bring the new unit in (an Exploit cost)
  is already gone and gives nothing. The Experience is a trigger of the defeat, so when the defeat also sets off
  "when defeated" abilities you choose which resolves first. Several units entering at once (Droid Deployment)
  each offer it, so one Bolster unit can be used for one of them. Only Luke Skywalker (See You Around, Kid) has
  it so far; FFG has not published SKY, so its text comes from the upstream preview data.
- No rules gaps are known at a table of 3 or 4 (Twin Suns, Doubles). The last ones were fixed: the player whose
  effect it is chooses the order in which opponents act, mulligans and resource choices go clockwise from the
  active player, a Bounty's controller chooses who collects it when no opponent defeated the unit, Scanning
  Officer and Elia Kane can split between opponents, revealed cards are shown to every opponent, and the Doubles
  readings of Asajj Ventress (Death From Above), Vuutun Palaa, Bothan-5 and several "friendly" leaders are
  fixed. A Doubles team win is recorded as a win.
- Doubles rulings: "friendly" includes your ally's cards everywhere, costs included (Exploit may defeat your ally's
  units), but you attack only with units you control. An ally who defeats or captures your Bounty unit collects the
  Bounty, and both teams' last bases falling at once is a draw. In Twin Suns, players tied for the most base HP at
  the end share the victory.
- Card images: none that the app shows is missing. The image host has no in-play (cropped) picture for bases,
  leader fronts, upgrades and most tokens, but the app only uses that picture for units in an arena, and
  `tools/download-assets.js` no longer reports them as missing. The Force token is drawn from the client's own art.
- The engine and client folders are Karabast's projects with SWU Desktop's changes, kept in this repository (its
  first commit is Karabast's original code). `tools\karabast-update.cmd` takes Karabast's latest: it adds their files
  unchanged to the branch `karabast` and merges them into the branch `karabast-update`, in a folder of its own
  (`%USERPROFILE%\.swu-desktop\karabast-merge`). Push `karabast` and `karabast-update` and GitHub runs the checks
  (`.github\workflows\checks.yml`): that the `karabast` branch is still exactly Karabast's commits
  (`tools\check-karabast-branch.js`), the engine's lint, validation and tests, with and without undo, and the
  client's type check, build and tests. `tools\karabast-update.cmd --finish` then merges `karabast-update` into main,
  and only when those checks passed on that very commit. Each report also says how many of Karabast's files SWU
  Desktop changes (593 at the 2026-12-08 update, 426 of them card files) and which files an update touches on both
  sides: each is a place where an update can clash, so changes general enough for Karabast are best offered to them.

## Licence

SWU Desktop is licensed under the MIT License: see [LICENSE](LICENSE). It is built on Karabast's engine and client,
also MIT licensed, whose licences stay in [engine/LICENSE](engine/LICENSE) and [client/LICENSE](client/LICENSE) and
ship with every copy. [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) lists everything the app is built on and
ships with. Star Wars: Unlimited and its cards belong to Lucasfilm Ltd. and Fantasy Flight Games; this is an
unofficial fan project.
