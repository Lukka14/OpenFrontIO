import { ClientEnv } from "./ClientEnv";

// The account/shop API origin (api.<audience>). Lives apart from Api.ts so
// modules that Api.ts itself depends on (ServerList) can reach it without an
// import cycle; Api.ts re-exports both for its existing importers.

export function getApiBase() {
  const domainname = getAudience();

  if (domainname === "localhost") {
    const apiDomain = process.env.API_DOMAIN;
    if (apiDomain) {
      return `https://${apiDomain}`;
    }
    // The local Discord login service (local-auth/server.ts), reached through
    // the dev server so it works from any address the game is opened at.
    const apiHost =
      typeof localStorage === "undefined"
        ? null
        : localStorage.getItem("apiHost");
    if (apiHost !== null) return apiHost;
    // Outside a browser (tests, tooling) there is no page origin to proxy
    // through, so talk to the service directly.
    return typeof window === "undefined"
      ? "http://localhost:8787"
      : `${window.location.origin}/local-api`;
  }

  return `https://api.${domainname}`;
}

export function getAudience() {
  // Sourced from BOOTSTRAP_CONFIG (server/desktop-injected) rather than
  // window.location, so the desktop app (app://openfront) targets real infra.
  return ClientEnv.jwtAudience();
}
