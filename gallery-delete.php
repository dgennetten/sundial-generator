<?php
/**
 * POST { id } + Bearer token → { success, deleted }
 *
 * Deletes a photo and its file. Allowed when the caller owns the photo, or when
 * the caller is the moderator (GALLERY_MODERATOR_EMAIL) — who may delete any
 * photo in the gallery.
 */

require_once __DIR__ . '/gallery-config.php';
require_once __DIR__ . '/gallery-auth.php';

gallery_cors('POST, OPTIONS');

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    gallery_error('Method not allowed', 405);
}

$user = gallery_require_user();
$db   = gallery_db();

$body = json_decode(file_get_contents('php://input'), true) ?? [];
$id   = (int) ($body['id'] ?? 0);
if ($id < 1) {
    gallery_error('Missing id');
}

$stmt = $db->prepare('SELECT id, user_id, image_path FROM gallery_photos WHERE id = ? LIMIT 1');
$stmt->execute([$id]);
$photo = $stmt->fetch();

if (!$photo) {
    gallery_error('Not found', 404);
}

$isOwner     = (int) $photo['user_id'] === $user['id'];
$isModerator = strcasecmp($user['email'], GALLERY_MODERATOR_EMAIL) === 0;
if (!$isOwner && !$isModerator) {
    gallery_error('Forbidden', 403);
}

$db->prepare('DELETE FROM gallery_photos WHERE id = ?')->execute([$id]);

// Remove the file (and a video's poster frame) after the row is gone.
// gallery_delete_files() basename()s the stored name against stray separators.
gallery_delete_files($photo['image_path']);

gallery_json(['success' => true, 'deleted' => $id]);
