// SWU-Desktop: used only by the local app's production build (SWU_LOCAL_BUILD=true, see next.config.mjs).
//
// The local app relies on what this client does "in development": deck links fetched through /api/deck-proxy, cookies
// that work on http://localhost, no announcements or stats sites, no account needed. A production build would switch
// all of that to the hosted site's behaviour, so this loader keeps the app's own code (src/) reading NODE_ENV as
// 'development', while React, MUI and Next themselves are built for production, which is what makes the app lighter
// on the processor than the dev server.
module.exports = function localAppModeLoader(source) {
    return source.includes('process.env.NODE_ENV') ? source.replace(/process\.env\.NODE_ENV/g, '"development"') : source;
};
