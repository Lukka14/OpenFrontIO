# Running your own OpenFront server

This folder runs the game in Docker on a Linux server, behind nginx, and
deploys every push to `main` automatically with Jenkins (`deploy/Jenkinsfile`).

## Layout on the server

```
~/openfront/
  app/              this repo (deploy.sh keeps it at origin/main)
  openfront.env     game settings + private keys (deploy.sh creates it)
  local-auth.env    Discord app ID/secret, see local-auth/README.md
  auth-data/        player accounts, sessions, token signing key
```

None of these except `app/` are in git, so a deploy never touches them.

## Deploying

- **Automatically:** push to `main`. Jenkins on the server notices within
  2 minutes and runs `deploy.sh`, which rebuilds and restarts the container
  (about 3–5 minutes more). Build history: Jenkins job `openfront-deploy`.
- **By hand:** `~/openfront/app/deploy/deploy.sh` on the server.
- **Logs:** `docker compose -f ~/openfront/app/deploy/docker-compose.yml logs -f`

## First-time setup on a new server

1. Install Docker and git, then
   `git clone https://github.com/Lukka14/OpenFrontIO.git ~/openfront/app`
2. Run `~/openfront/app/deploy/deploy.sh` once.
3. Point nginx at `http://127.0.0.1:9000` (with WebSocket upgrade headers) and
   put the public hostname in `VITE_ALLOWED_HOSTS` in `openfront.env`.
   Turn on compression in that server block (it cuts the download to about
   a third): `gzip on; gzip_vary on; gzip_proxied any; gzip_types text/css
   text/javascript application/javascript application/json image/svg+xml
   application/octet-stream;`
4. For automatic deploys: in Jenkins, create a Pipeline job using
   "Pipeline script from SCM" (this repo, branch `*/main`, script path
   `deploy/Jenkinsfile`), and let Jenkins run the script as the server user:
   `jenkins ALL=(<user>) NOPASSWD: /home/<user>/openfront/app/deploy/deploy.sh`
   in `/etc/sudoers.d/jenkins-openfront-deploy`.

## Running games on your PC instead

The website always stays on the VPS, but the multiplayer games can run on
your own PC (`src/server/GameHostSwitch.ts`):

1. On the PC, in this repo at the same commit as the website, double-click
   `start-pc-server.cmd` in the repo folder (or run `npm run pc-host`). It
   starts the game server and an SSH tunnel to the VPS (`ssh oracle`); leave
   the window open.
2. On the website, open **Account**: admins see a **Game server** card.
   Pick **My PC**. New games and lobbies move there within a few seconds;
   games already running finish where they are.
3. Ctrl+C in that window stops it. If the PC stops answering, the website
   sends players to the VPS by itself.

Admins are listed by Discord user ID in `ADMIN_DISCORD_IDS` (comma-separated)
in `~/openfront/openfront.env`; redeploy after changing it.

The container uses the host network so it can reach the tunnel on
`127.0.0.1:13000-13002`. Keep ports 3000-3002 and 8787 blocked from outside
in the VPS firewall: only nginx (port 9000 on 127.0.0.1) should face players.
