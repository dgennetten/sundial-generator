/**
 * Which files a deploy sends to the server, and which server files it must leave alone.
 * Shared by deploy-sftp.js (laptop deploy) and scripts/ci-deploy.mjs (GitHub Actions deploy),
 * so the two never drift apart.
 */

// PHP and config files that deploy alongside the built app (from the repo root).
export const PHP_FILES = [
  'export-logger.php', 'feedback.php', 'feedback-config.php', 'feedback-optin.php',
  'feedback-followup-cron.php', 'feedback-followup.php',
  '.htaccess', 'email-config.php', 'sundial-prints-api.php',
  'sundial-settings-api.php',
  // Photo gallery API
  'gallery-config.php', 'gallery-auth.php', 'gallery-request-otp.php', 'gallery-verify-otp.php',
  'gallery-session.php', 'gallery-photos.php', 'gallery-upload.php', 'gallery-moderate.php',
  'gallery-delete.php',
];

// Top-level server entries the laptop deploy never deletes.
// gallery-uploads holds user-submitted photos — deleting it would destroy them.
export const PRESERVE_ON_SERVER = new Set([
  '.', '..', 'docs', 'config.php', 'notify.php', 'client-snippet-php.js', 'email-config.php',
  'db-config.php', 'gallery-uploads', '.htaccess', 'logs',
]);

// Server files and folders the GitHub Actions deploy never writes, deletes or backs up:
// secrets and server-only config, user uploads, logs, another app's files, and visitor-data.json
// (regenerated from the server logs on the laptop, so the copy in git is usually older than the live one).
export const CI_NEVER_TOUCH = new Set([
  '.htaccess', '.htpasswd', 'email-config.php', 'db-config.php', 'config.php', 'notify.php',
  'client-snippet-php.js', 'visitor-data.json',
]);
export const CI_NEVER_TOUCH_DIRS = ['gallery-uploads', 'logs'];
