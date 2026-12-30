# Deploying from GitHub Actions

`.github/workflows/deploy.yml` builds, tests and deploys PrecisionSundial.com to DreamHost.
It runs **only when someone starts it**, from the Actions tab or the GitHub API, and never on
push. The DreamHost login lives in this repo's GitHub secrets, so no laptop is needed.

The laptop deploy (`npm run build-and-deploy`) still works as before.

## One-time setup

### 1. Make a deploy key (on the laptop, about 3 minutes)

A key just for GitHub is safer than the DreamHost password: it can be removed on its own,
and the password never leaves the laptop. In Git Bash, with `USER` and `HOST` being the
`SFTP_USERNAME` and `SFTP_HOST` from `.env.local`:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/sundial_deploy -N "" -C "github-actions sundial deploy"
cat ~/.ssh/sundial_deploy.pub | ssh USER@HOST 'mkdir -p ~/.ssh && chmod 700 ~/.ssh && cat >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys'
ssh -i ~/.ssh/sundial_deploy USER@HOST 'echo key works'
ssh-keyscan HOST 2>/dev/null | ssh-keygen -lf - | awk '{print $2}'
```

The second line asks for the DreamHost password once, in the terminal. The last line prints
the server's host-key fingerprints (lines starting `SHA256:`) for step 2. The DreamHost user
must be a Shell user, not SFTP-only, because the deploy runs checks over SSH.

To copy the private key for step 2: `clip < ~/.ssh/sundial_deploy`

### 2. Add the secrets (works from a phone)

GitHub → **dgennetten/sundial-generator** → **Settings** → **Secrets and variables** →
**Actions** → **New repository secret**, once for each:

| Secret | Value |
|---|---|
| `SUNDIAL_SSH_HOST` | same as `SFTP_HOST` in `.env.local` |
| `SUNDIAL_SSH_USER` | same as `SFTP_USERNAME` |
| `SUNDIAL_SSH_KEY` | the whole private key from step 1, including the `BEGIN` and `END` lines |
| `SUNDIAL_SSH_HOST_FINGERPRINT` | the `SHA256:` lines from step 1 (all of them is fine) |
| `VITE_GOOGLE_MAPS_API_KEY` | same as in `.env.local`, so the build matches a laptop build |

Optional: `SUNDIAL_SSH_PORT` if not 22. Instead of a key, `SUNDIAL_SSH_PASSWORD` (same as
`SFTP_PASSWORD`) also works, but a key is recommended.

Delete `~/.ssh/sundial_deploy` from the laptop afterwards if you like; GitHub keeps its copy.
To revoke it, delete its line from `~/.ssh/authorized_keys` on DreamHost and the secret here.

### 3. First deploy

Actions → **Deploy to PrecisionSundial.com** → **Run workflow** on `main`:

1. Tick **First run** and **Dry run**. This checks everything and changes nothing.
2. If that passes, run again with only **First run** ticked.

After that, plain runs need no boxes ticked.

## What a deploy does

1. `npm ci`, the full test suite, `npm run build`, and `php -l` on every PHP file.
2. Checks the built `index.html` still has the visitor-notifier snippet.
3. Over SSH, compares the SHA-256 of every live file it manages with the manifest saved by the
   last GitHub deploy, and **stops if production changed** (for example a laptop deploy or an edit
   on the server). On the first run there is no manifest, so it instead checks that live PHP and
   other source files match some version in git, keeping the line endings already on the server.
4. Backs up every file it manages to `~/sundial-deploy-ci/backups/<timestamp>/`, outside the web
   root (private, last 10 kept), and verifies the copy by checksum.
5. Stages the changed files outside the web root, checks them by checksum, and runs `php -l` on
   the staged PHP with each PHP version the server has.
6. Re-checks production, then moves files into place: build assets, then PHP, then `index.html`
   last. Existing permissions are kept. Old build files from the previous deploy are removed.
7. Verifies the server's checksums, every static file over HTTPS, the gallery API, and a
   headless-Chrome load of the home page compared with one taken just before the deploy.
8. If anything in 6–7 fails, it **rolls back automatically** from the backup and verifies that.

It never writes, deletes or backs up `.htaccess`, `email-config.php`, `db-config.php`,
`config.php`, `notify.php`, `client-snippet-php.js`, `visitor-data.json` (the live copy is
newer than git's), `gallery-uploads/` or `logs/`. The lists are in `deploy-files.js`.

## Other runs

- **Rollback:** choose `rollback` to undo the most recent GitHub deploy from its backup.
- **Force:** goes ahead even though live files changed since the last deploy. Use it after a laptop
  deploy, once you know why the files changed. A backup is still taken first.
- **Dry run:** any branch; shows the plan without changing the server. Real deploys run from `main`.

Each run's summary and `deploy-report` artifact list what changed. This repo is public, so
logs and artifacts are public; the script prints no host name, login or server-only files.
