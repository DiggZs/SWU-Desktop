// SWU Desktop: how long the AI players may look ahead in a test.
//
// In a game their budget is a time (BotBrain.searchSettings), and a look that the clock cuts short finds something else
// on a slow or busy machine than on a fast one. A test of what the AI does would then pass on a desktop and fail now and
// then on GitHub's test machines, which are some four times slower and shared by four test workers. So under test the
// budget is a number of answers played in the AI's copy of the game (BOT_SEARCH_STEPS), which no machine changes: a
// slower one gets the same look, only later.
//
// This gives every spec about what Hard's four seconds come to on a desktop. A spec that needs a longer look sets its
// own in a beforeAll and puts this one back in an afterAll.
process.env.BOT_SEARCH_STEPS ??= '2000';

export {};
