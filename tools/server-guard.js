// SWU Desktop's guard in front of its own servers, the game server and the interface. tools\launcher.js loads it into
// both (NODE_OPTIONS --require), so their own code, Karabast's, stays as it is.
//
// The servers listen on 127.0.0.1 only, on ports the launcher picks at each start, and from this computer they answer
// only the app's window:
//   - every request carries this start's access key (the X-SWU-Access header). The launcher makes a new one at each
//     start and gives it only to the servers and to the window (tools\app-window\main.js adds it to the window's
//     requests), so another program, or a web page in a browser, has nothing to send;
//   - its Host is one of the app's addresses (SWU_APP_HOSTS, or this server's own 127.0.0.1 address for the
//     launcher's own checks), so a web page whose name was pointed at 127.0.0.1 (DNS rebinding) is refused;
//   - an Origin, when one is sent, is the app's own (SWU_APP_ORIGINS), so a page elsewhere cannot use them.
// Everything else gets 403 and is not seen by the server.
//
// It also ends the server once the launcher that started it is gone (SWU_LAUNCHER_PID), so a launcher that crashed
// leaves nothing running. Without SWU_ACCESS_KEY (the development servers, npm run dev) it does nothing.

'use strict';

const accessKey = process.env.SWU_ACCESS_KEY;

if (accessKey) {
    const crypto = require('crypto');
    const http = require('http');

    const listed = (name) => new Set((process.env[name] ?? '').split(',').map((entry) => entry.trim()).filter(Boolean));
    const appHosts = listed('SWU_APP_HOSTS');
    const appOrigins = listed('SWU_APP_ORIGINS');
    const digest = (value) => crypto.createHash('sha256').update(value).digest();
    const keyDigest = digest(accessKey);
    const hasKey = (value) => typeof value === 'string' && crypto.timingSafeEqual(digest(value), keyDigest);

    /** Why `request` to `server` is refused, or null when it is the app's own. */
    function refusal(server, request) {
        const host = request.headers.host;
        if (!appHosts.has(host) && host !== `127.0.0.1:${server.address()?.port}`) {
            return `Host ${host}`;
        }
        const origin = request.headers.origin;
        if (origin !== undefined && !appOrigins.has(origin)) {
            return `Origin ${origin}`;
        }
        return hasKey(request.headers['x-swu-access']) ? null : 'no access key';
    }

    // the first refusals go to the server's log, then it stops counting them, so nothing can fill the log
    let refusalsLogged = 0;
    function logRefusal(request, reason) {
        if (refusalsLogged < 20) {
            refusalsLogged++;
            console.warn(`[server-guard] refused ${request.method} ${String(request.url).split('?')[0]}: ${reason}${refusalsLogged === 20 ? ' (no more refusals are logged)' : ''}`);
        }
    }

    // every request and WebSocket upgrade reaches a Node server as one of these two events, whatever framework serves it
    const emit = http.Server.prototype.emit;
    http.Server.prototype.emit = function guardedEmit(event, request, responseOrSocket, ...rest) {
        if (event === 'request' || event === 'upgrade') {
            const reason = refusal(this, request);
            if (reason) {
                logRefusal(request, reason);
                if (event === 'request') {
                    responseOrSocket.writeHead(403, { 'Content-Type': 'text/plain', Connection: 'close' });
                    responseOrSocket.end('Forbidden');
                } else {
                    responseOrSocket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
                }
                return true;
            }
            // the launcher asks this to know that the server on its port is this one
            if (event === 'request' && request.url === '/.swu-desktop/ready') {
                responseOrSocket.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
                responseOrSocket.end('ready');
                return true;
            }
        }
        return emit.call(this, event, request, responseOrSocket, ...rest);
    };

    const launcherPid = Number(process.env.SWU_LAUNCHER_PID);
    if (launcherPid > 0) {
        setInterval(() => {
            try {
                process.kill(launcherPid, 0);
            } catch (error) {
                if (error.code === 'ESRCH') {
                    console.warn('[server-guard] the launcher is gone: this server stops');
                    process.exit(0);
                }
            }
        }, 5000).unref();
    }
}
