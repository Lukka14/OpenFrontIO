// OpenPlus: remembers which game this browser created, so the in-game bounty
// panel can offer the host's free bounties while the host spectates. The
// match itself doesn't say who the host is; the creator token the lobby was
// made with does (Main.ts). sessionStorage, so a reload of the tab keeps it.
//
// Only a convenience for the UI: the server decides who may send a
// host_bounty (IntentAuthorization), so a wrong value here can't grant it.

const KEY = "openplus_hosted_game";

export function rememberHostedGame(gameID: string): void {
  try {
    sessionStorage.setItem(KEY, gameID);
  } catch {
    // Storage unavailable (private mode): the host just won't see the panel.
  }
}

export function isHostedGame(gameID: string): boolean {
  try {
    return sessionStorage.getItem(KEY) === gameID;
  } catch {
    return false;
  }
}
