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
4. For automatic deploys: in Jenkins, create a Pipeline job using
   "Pipeline script from SCM" (this repo, branch `*/main`, script path
   `deploy/Jenkinsfile`), and let Jenkins run the script as the server user:
   `jenkins ALL=(<user>) NOPASSWD: /home/<user>/openfront/app/deploy/deploy.sh`
   in `/etc/sudoers.d/jenkins-openfront-deploy`.
