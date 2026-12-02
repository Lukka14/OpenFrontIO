# Discord sign-in for your own server

Players who sign in with Discord get the blue verified mark next to their name,
using their Discord display name. Guests play as before, without the mark.

`npm run dev` starts this service together with the game. Without the
Discord settings below, everything else works and the sign-in button explains
what's missing.

## One-time setup

1. Go to <https://discord.com/developers/applications> and click
   **New Application**. Any name works (players see it on Discord's sign-in
   page).
2. Open **OAuth2** in the left menu:
   - Copy the **Client ID**.
   - Click **Reset Secret** and copy the **Client Secret**.
   - Under **Redirects**, add one line for each address players open the game
     at, followed by `/local-api/auth/callback/discord`:
     - `http://localhost:9000/local-api/auth/callback/discord`
     - later, for your tunnel, for example
       `https://game.example.com/local-api/auth/callback/discord`
   - Click **Save Changes**.
3. Open `local-auth/.env` (copy `example.env` if it's missing) and fill in:
   ```
   DISCORD_CLIENT_ID=<your client id>
   DISCORD_CLIENT_SECRET=<your client secret>
   PUBLIC_URLS=http://localhost:9000
   ```
   Add your tunnel address to `PUBLIC_URLS` too, comma-separated, e.g.
   `PUBLIC_URLS=http://localhost:9000,https://game.example.com`
4. Restart the game (`npm run dev`).

Keep the client secret private: don't share it or commit it. `.env` is already
ignored by git.

## Good to know

- A random `trycloudflare.com` address changes on every restart, so its
  redirect would have to be re-added in the Discord portal each time. A
  permanent tunnel address avoids that.
- Accounts and sessions are stored in `local-auth/data/` (ignored by git).
  Delete `store.json` to sign everyone out and forget all accounts.
- Discord names are trimmed to what the game allows (letters, digits, `_`,
  `-` and single spaces, 3–20 characters). If two players end up with the same
  name, the second gets a number added.
- The shop, stats, clans and ranked still need OpenFront's hosted services, so
  they stay unavailable locally.
