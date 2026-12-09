// Loaded into Karabast's card download (engine\scripts\fetchdata.js) by tools\card-data.js, with `node --require`, to
// tell the launcher how far the download is. The script shows its progress with cli-progress bars, which neither
// draw nor count when the output is not a console; this counts their start(total) and increment() calls itself and
// passes the count on to the launcher (over the IPC channel the launcher opens). The script is left as Karabast wrote
// it: a change to it would change the card data's hash and download every copy's cards again.
//
// The script's first bar counts the pages of cards it downloads from FFG, the second the card files it writes.

if (typeof process.send === 'function') {
    try {
        const cliProgress = require(require.resolve('cli-progress', { paths: [process.cwd()] }));
        const bar = cliProgress.SingleBar.prototype;
        const { start, increment, update } = bar;
        let barsStarted = 0;
        const report = (count) => {
            try {
                process.send({ cardDataProgress: { step: count.step, value: count.value, total: count.total } });
            } catch {
                // the launcher is gone; the download goes on
            }
        };
        bar.start = function (total, startValue, ...rest) {
            this.swuCount = { step: barsStarted++ === 0 ? 'download' : 'write', value: Number(startValue) || 0, total: Number(total) || 0 };
            report(this.swuCount);
            return start.call(this, total, startValue, ...rest);
        };
        // increment([step = 1], [payload]); it calls update() with the bar's own value, which is not counted twice
        bar.increment = function (...args) {
            if (this.swuCount) {
                this.swuCount.value += typeof args[0] === 'number' ? args[0] : 1;
                report(this.swuCount);
            }
            this.swuInIncrement = true;
            try {
                return increment.apply(this, args);
            } finally {
                this.swuInIncrement = false;
            }
        };
        // update(value, [payload]) or update(payload)
        bar.update = function (...args) {
            if (this.swuCount && !this.swuInIncrement && typeof args[0] === 'number') {
                this.swuCount.value = args[0];
                report(this.swuCount);
            }
            return update.apply(this, args);
        };
    } catch {
        // no cli-progress here: the download runs without progress
    }
}
