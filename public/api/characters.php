<?php
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

const H3_CHAR_MAX_IMAGE_BYTES = 26214400; // 25 MB
const H3_CHAR_MAX_AUDIO_BYTES = 36700160; // 35 MB
const H3_CHAR_MAX_IMAGES = 9;
const H3_CHAR_MAX_DESC_CHARS = 10000;

function jsonResponse(int $status, array $payload): void {
    http_response_code($status);
    echo json_encode($payload, JSON_UNESCAPED_SLASHES);
    exit;
}

function getBaseWebPath(): string {
    $scriptName = $_SERVER['SCRIPT_NAME'] ?? '/api/characters.php';
    $apiDir = str_replace('\\', '/', dirname($scriptName));
    $appRoot = str_replace('\\', '/', dirname($apiDir));
    if ($appRoot === '/' || $appRoot === '\\' || $appRoot === '.') {
        return '';
    }
    return rtrim($appRoot, '/');
}

function ensureCharacterDirs(string $baseDir, string $assetsDir, string $metaDir): void {
    foreach ([$baseDir, $assetsDir, $metaDir] as $dir) {
        if (!is_dir($dir)) {
            if (!@mkdir($dir, 0755, true) && !is_dir($dir)) {
                jsonResponse(500, ['error' => 'Unable to create server characters directory.']);
            }
        }
    }

    $rootHtaccess = $baseDir . '/.htaccess';
    if (!is_file($rootHtaccess)) {
        @file_put_contents($rootHtaccess, "Options -Indexes\n");
    }

    $assetsHtaccess = $assetsDir . '/.htaccess';
    if (!is_file($assetsHtaccess)) {
        @file_put_contents(
            $assetsHtaccess,
            "Options -Indexes\n<FilesMatch \"\\.(php|phtml|phar|cgi|pl|py|sh)$\">\n  Require all denied\n</FilesMatch>\n"
        );
    }

    $metaHtaccess = $metaDir . '/.htaccess';
    if (!is_file($metaHtaccess)) {
        @file_put_contents($metaHtaccess, "Options -Indexes\nRequire all denied\n");
    }
}

function isValidCharacterId(string $id): bool {
    return (bool)preg_match('/^[a-zA-Z0-9][a-zA-Z0-9_-]{2,79}$/', $id);
}

function sanitizeOriginalFilename(string $raw, string $fallback): string {
    $base = basename(str_replace('\\', '/', $raw));
    $cleaned = preg_replace('/[^a-zA-Z0-9._-]/', '_', $base) ?? '';
    $cleaned = ltrim($cleaned, '.');
    $cleaned = substr($cleaned, 0, 80);
    return ($cleaned !== '' && $cleaned !== '.' && $cleaned !== '..') ? $cleaned : $fallback;
}

function unlinkConfinedAsset(string $assetsDir, ?string $assetFilename): void {
    if (!is_string($assetFilename) || $assetFilename === '') {
        return;
    }
    if (!preg_match('/^[a-zA-Z0-9][a-zA-Z0-9._-]{2,110}$/', $assetFilename)) {
        return;
    }
    $realBase = realpath($assetsDir);
    $target = realpath($assetsDir . '/' . $assetFilename);
    if ($realBase === false || $target === false) {
        return;
    }
    if (str_starts_with($target, $realBase . DIRECTORY_SEPARATOR) && is_file($target)) {
        @unlink($target);
    }
}

function decodeImageDataUrl(array $media): array {
    $dataUrl = trim((string)($media['dataUrl'] ?? ''));
    if (!preg_match('/^data:image\/(png|jpeg|jpg|webp|gif|bmp|avif);base64,([A-Za-z0-9+\/=\s]+)$/i', $dataUrl, $m)) {
        throw new RuntimeException('Unsupported image format in character upload.');
    }

    $sub = strtolower($m[1]);
    $ext = $sub === 'jpeg' ? 'jpg' : $sub;
    $mime = 'image/' . ($sub === 'jpg' ? 'jpeg' : $sub);

    $raw = base64_decode(preg_replace('/\s+/', '', $m[2]) ?? '', true);
    if ($raw === false || strlen($raw) === 0) {
        throw new RuntimeException('Empty or corrupt image payload.');
    }
    if (strlen($raw) > H3_CHAR_MAX_IMAGE_BYTES) {
        throw new RuntimeException('Character image exceeds the 25 MB limit.');
    }

    $validMagic = match ($ext) {
        'png' => str_starts_with($raw, "\x89PNG\r\n\x1a\n"),
        'jpg' => str_starts_with($raw, "\xff\xd8\xff"),
        'gif' => str_starts_with($raw, 'GIF87a') || str_starts_with($raw, 'GIF89a'),
        'bmp' => str_starts_with($raw, 'BM'),
        'webp' => strlen($raw) >= 12 && substr($raw, 0, 4) === 'RIFF' && substr($raw, 8, 4) === 'WEBP',
        'avif' => strlen($raw) >= 12 && substr($raw, 4, 4) === 'ftyp' && in_array(substr($raw, 8, 4), ['avif', 'avis', 'mif1'], true),
        default => false,
    };

    if (!$validMagic) {
        throw new RuntimeException('Image content does not match its declared format.');
    }

    if (in_array($ext, ['png', 'jpg', 'gif', 'bmp'], true) && @getimagesizefromstring($raw) === false) {
        throw new RuntimeException('Uploaded image could not be verified as a valid picture.');
    }

    $origName = sanitizeOriginalFilename((string)($media['name'] ?? ''), "character.{$ext}");
    return [
        'bytes' => $raw,
        'ext' => $ext,
        'mime' => $mime,
        'name' => $origName,
        'size' => strlen($raw),
    ];
}

function decodeAudioDataUrl(array $media): array {
    $dataUrl = trim((string)($media['dataUrl'] ?? ''));
    if (!preg_match('/^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+\/=\s]+)$/i', $dataUrl, $m)) {
        throw new RuntimeException('Unsupported audio encoding in character upload.');
    }

    $mime = strtolower($m[1]);
    $mimeToExt = [
        'audio/wav' => 'wav',
        'audio/x-wav' => 'wav',
        'audio/wave' => 'wav',
        'audio/vnd.wave' => 'wav',
        'audio/mpeg' => 'mp3',
        'audio/mp3' => 'mp3',
        'audio/mp4' => 'm4a',
        'audio/x-m4a' => 'm4a',
        'video/mp4' => 'm4a',
        'audio/aac' => 'aac',
        'audio/ogg' => 'ogg',
        'audio/opus' => 'ogg',
        'audio/flac' => 'flac',
        'audio/x-flac' => 'flac',
        'audio/webm' => 'webm',
        'video/webm' => 'webm',
    ];

    if (!isset($mimeToExt[$mime])) {
        throw new RuntimeException("Unsupported audio MIME type \"{$mime}\".");
    }
    $ext = $mimeToExt[$mime];

    $raw = base64_decode(preg_replace('/\s+/', '', $m[2]) ?? '', true);
    if ($raw === false || strlen($raw) < 12) {
        throw new RuntimeException('Empty or corrupt audio payload.');
    }
    if (strlen($raw) > H3_CHAR_MAX_AUDIO_BYTES) {
        throw new RuntimeException('Character audio exceeds the 35 MB limit.');
    }

    $b0 = ord($raw[0]);
    $b1 = ord($raw[1]);
    $validMagic = match ($ext) {
        'wav' => substr($raw, 0, 4) === 'RIFF' && substr($raw, 8, 4) === 'WAVE',
        'flac' => str_starts_with($raw, 'fLaC'),
        'ogg' => str_starts_with($raw, 'OggS'),
        'webm' => str_starts_with($raw, "\x1a\x45\xdf\xa3"),
        'm4a' => substr($raw, 4, 4) === 'ftyp',
        'mp3' => str_starts_with($raw, 'ID3') || ($b0 === 0xFF && ($b1 & 0xE0) === 0xE0),
        'aac' => str_starts_with($raw, 'ADIF') || ($b0 === 0xFF && ($b1 & 0xF0) === 0xF0),
        default => false,
    };

    if (!$validMagic) {
        throw new RuntimeException('Audio content does not match a valid audio stream header.');
    }

    $origName = sanitizeOriginalFilename((string)($media['name'] ?? ''), "voice.{$ext}");
    return [
        'bytes' => $raw,
        'ext' => $ext,
        'mime' => $mime === 'video/mp4' ? 'audio/mp4' : $mime,
        'name' => $origName,
        'size' => strlen($raw),
    ];
}

function writeAssetFile(string $assetsDir, string $id, string $slot, array $decoded): string {
    $rand = substr(bin2hex(random_bytes(4)), 0, 8);
    $filename = "{$id}-{$slot}-{$rand}.{$decoded['ext']}";
    $destPath = $assetsDir . '/' . $filename;
    $tmpPath = $assetsDir . '/.tmp-' . bin2hex(random_bytes(6));

    if (@file_put_contents($tmpPath, $decoded['bytes']) === false) {
        throw new RuntimeException("Failed to write {$slot} file to server.");
    }
    if (!@rename($tmpPath, $destPath)) {
        @unlink($tmpPath);
        throw new RuntimeException("Failed to finalize {$slot} file on server.");
    }

    return $filename;
}

function readCharacterMeta(string $metaPath): ?array {
    if (!is_file($metaPath)) {
        return null;
    }
    $raw = @file_get_contents($metaPath);
    if (!is_string($raw) || $raw === '') {
        return null;
    }
    $decoded = json_decode($raw, true);
    return is_array($decoded) ? $decoded : null;
}

function isAllowedAssetFilename(string $name): bool {
    return (bool)preg_match('/^[a-zA-Z0-9][a-zA-Z0-9._-]{2,110}$/', $name);
}

function getStoredCharacterImages(?array $meta): array {
    if (!is_array($meta)) {
        return [];
    }
    if (array_key_exists('images', $meta) && is_array($meta['images'])) {
        $out = [];
        foreach ($meta['images'] as $item) {
            if (is_array($item) && !empty($item['file']) && isAllowedAssetFilename((string)$item['file'])) {
                $out[] = $item;
            }
        }
        return $out;
    }
    if (is_array($meta['image'] ?? null) && !empty($meta['image']['file']) && isAllowedAssetFilename((string)$meta['image']['file'])) {
        return [$meta['image']];
    }
    return [];
}

function collectStoredCharacterImageFiles(?array $meta): array {
    if (!is_array($meta)) {
        return [];
    }
    $files = [];
    if (is_array($meta['image'] ?? null) && !empty($meta['image']['file'])) {
        $f = (string)$meta['image']['file'];
        if (isAllowedAssetFilename($f)) {
            $files[$f] = true;
        }
    }
    if (array_key_exists('images', $meta) && is_array($meta['images'])) {
        foreach ($meta['images'] as $item) {
            if (is_array($item) && !empty($item['file'])) {
                $f = (string)$item['file'];
                if (isAllowedAssetFilename($f)) {
                    $files[$f] = true;
                }
            }
        }
    }
    return array_keys($files);
}

function extractCharacterAssetFilenameFromUrl(string $rawUrl): ?string {
    $trimmed = trim($rawUrl);
    if ($trimmed === '') {
        return null;
    }
    $pathname = parse_url($trimmed, PHP_URL_PATH);
    if (!is_string($pathname) || $pathname === '') {
        return null;
    }
    $marker = '/characters/assets/';
    $pos = strpos($pathname, $marker);
    if ($pos === false) {
        return null;
    }
    $tail = substr($pathname, $pos + strlen($marker));
    if ($tail === '' || str_contains($tail, '/') || str_contains($tail, '\\')) {
        return null;
    }
    $decoded = rawurldecode($tail);
    return isAllowedAssetFilename($decoded) ? $decoded : null;
}

function formatCharacterResponse(array $meta, string $assetsDir, string $basePath): array {
    $imagesOut = [];
    foreach (getStoredCharacterImages($meta) as $imgMeta) {
        $assetFile = (string)$imgMeta['file'];
        if (is_file($assetsDir . '/' . $assetFile)) {
            $imagesOut[] = [
                'url' => $basePath . '/characters/assets/' . rawurlencode($assetFile),
                'name' => (string)($imgMeta['name'] ?? $assetFile),
                'type' => (string)($imgMeta['type'] ?? 'image/png'),
                'size' => (int)($imgMeta['size'] ?? @filesize($assetsDir . '/' . $assetFile) ?: 0),
            ];
        }
    }

    $audioOut = null;
    if (is_array($meta['audio'] ?? null) && !empty($meta['audio']['file'])) {
        $assetFile = (string)$meta['audio']['file'];
        if (isAllowedAssetFilename($assetFile) && is_file($assetsDir . '/' . $assetFile)) {
            $audioOut = [
                'url' => $basePath . '/characters/assets/' . rawurlencode($assetFile),
                'name' => (string)($meta['audio']['name'] ?? $assetFile),
                'type' => (string)($meta['audio']['type'] ?? 'audio/wav'),
                'size' => (int)($meta['audio']['size'] ?? @filesize($assetsDir . '/' . $assetFile) ?: 0),
            ];
        }
    }

    return [
        'id' => (string)$meta['id'],
        'name' => (string)$meta['name'],
        'description' => (string)($meta['description'] ?? ''),
        'createdAt' => (string)($meta['createdAt'] ?? gmdate('c')),
        'updatedAt' => (string)($meta['updatedAt'] ?? gmdate('c')),
        'image' => $imagesOut[0] ?? null,
        'images' => $imagesOut,
        'audio' => $audioOut,
    ];
}

function deleteCharacterRecord(string $metaDir, string $assetsDir, string $id): void {
    if (!isValidCharacterId($id)) {
        jsonResponse(400, ['error' => 'Invalid character ID.']);
    }
    $metaPath = $metaDir . '/' . $id . '.json';
    $existing = readCharacterMeta($metaPath);
    if ($existing === null) {
        jsonResponse(404, ['error' => 'Character not found.']);
    }

    foreach (collectStoredCharacterImageFiles($existing) as $imgFile) {
        unlinkConfinedAsset($assetsDir, $imgFile);
    }
    unlinkConfinedAsset($assetsDir, $existing['audio']['file'] ?? null);
    @unlink($metaPath);
    jsonResponse(200, ['deleted' => $id]);
}

$baseDir = dirname(__DIR__) . '/characters';
$assetsDir = $baseDir . '/assets';
$metaDir = $baseDir . '/meta';
ensureCharacterDirs($baseDir, $assetsDir, $metaDir);
$basePath = getBaseWebPath();

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

if ($method === 'GET') {
    $records = [];
    $entries = @scandir($metaDir);
    if (is_array($entries)) {
        foreach ($entries as $entry) {
            if ($entry === '.' || $entry === '..' || !str_ends_with($entry, '.json')) {
                continue;
            }
            $meta = readCharacterMeta($metaDir . '/' . $entry);
            if ($meta === null || empty($meta['id']) || !isValidCharacterId((string)$meta['id'])) {
                continue;
            }
            $records[] = formatCharacterResponse($meta, $assetsDir, $basePath);
        }
    }
    usort($records, static fn(array $a, array $b): int => strcmp($b['updatedAt'], $a['updatedAt']));
    jsonResponse(200, ['characters' => $records]);
}

if ($method === 'DELETE') {
    $id = trim((string)($_GET['id'] ?? ''));
    deleteCharacterRecord($metaDir, $assetsDir, $id);
}

if ($method === 'POST') {
    $rawBody = file_get_contents('php://input');
    $contentLength = (int)($_SERVER['CONTENT_LENGTH'] ?? 0);
    if (($rawBody === false || $rawBody === '') && $contentLength > 0) {
        jsonResponse(413, ['error' => 'Upload payload exceeded PHP server post_max_size limit.']);
    }

    $body = is_string($rawBody) && $rawBody !== '' ? json_decode($rawBody, true) : null;
    if (!is_array($body)) {
        jsonResponse(400, ['error' => 'Invalid JSON request body.']);
    }

    $action = (string)($body['action'] ?? 'save');

    if ($action === 'delete') {
        $id = trim((string)($body['id'] ?? ''));
        deleteCharacterRecord($metaDir, $assetsDir, $id);
    }

    $id = trim((string)($body['id'] ?? ''));
    if (!isValidCharacterId($id)) {
        jsonResponse(400, ['error' => 'Invalid character ID.']);
    }

    $name = trim((string)($body['name'] ?? ''));
    if ($name === '') {
        jsonResponse(400, ['error' => 'Character name is required.']);
    }
    $name = function_exists('mb_substr') ? mb_substr($name, 0, 120) : substr($name, 0, 120);

    $description = trim((string)($body['description'] ?? ''));
    $description = function_exists('mb_substr')
        ? mb_substr($description, 0, H3_CHAR_MAX_DESC_CHARS)
        : substr($description, 0, H3_CHAR_MAX_DESC_CHARS);

    $metaPath = $metaDir . '/' . $id . '.json';
    $existing = readCharacterMeta($metaPath);

    $now = gmdate('c');
    $createdAtRaw = is_string($body['createdAt'] ?? null) ? $body['createdAt'] : '';
    $createdAt = ($existing['createdAt'] ?? null)
        ?: (($createdAtRaw !== '' && strtotime($createdAtRaw) !== false) ? $createdAtRaw : $now);

    $existingImgByFile = [];
    foreach (getStoredCharacterImages($existing) as $imgMeta) {
        $existingImgByFile[(string)$imgMeta['file']] = $imgMeta;
    }
    if (is_array($existing['image'] ?? null) && !empty($existing['image']['file'])) {
        $legacyFile = (string)$existing['image']['file'];
        if (isAllowedAssetFilename($legacyFile)) {
            $existingImgByFile[$legacyFile] = $existing['image'];
        }
    }

    $keepImage = !empty($body['keepImage']);
    $keepAudio = !empty($body['keepAudio']);
    $newImagesMeta = [];
    $keptImageFiles = [];
    $newAudioMeta = null;
    $createdFiles = [];
    $filesToDeleteAfter = [];

    try {
        // Resolve image slots (multi-image preferred, legacy single-image fallback)
        if (array_key_exists('images', $body) && is_array($body['images'])) {
            if (count($body['images']) > H3_CHAR_MAX_IMAGES) {
                throw new RuntimeException('Characters can have at most ' . H3_CHAR_MAX_IMAGES . ' reference images.');
            }
            foreach ($body['images'] as $entry) {
                if (!is_array($entry)) {
                    throw new RuntimeException('Invalid character image entry.');
                }
                if (is_string($entry['keepServerUrl'] ?? null) && trim($entry['keepServerUrl']) !== '') {
                    $keptFile = extractCharacterAssetFilenameFromUrl($entry['keepServerUrl']);
                    if ($keptFile === null || !isset($existingImgByFile[$keptFile])) {
                        throw new RuntimeException('Referenced character image does not belong to this character.');
                    }
                    if (!isset($keptImageFiles[$keptFile])) {
                        $keptImageFiles[$keptFile] = true;
                        $newImagesMeta[] = $existingImgByFile[$keptFile];
                    }
                } elseif (is_string($entry['dataUrl'] ?? null) && trim($entry['dataUrl']) !== '') {
                    $decoded = decodeImageDataUrl($entry);
                    $savedFile = writeAssetFile($assetsDir, $id, 'image', $decoded);
                    $createdFiles[] = $savedFile;
                    $newImagesMeta[] = [
                        'file' => $savedFile,
                        'name' => $decoded['name'],
                        'type' => $decoded['mime'],
                        'size' => $decoded['size'],
                    ];
                } else {
                    throw new RuntimeException('Each character image must include image data or a valid saved URL.');
                }
            }
            foreach (array_keys($existingImgByFile) as $oldFile) {
                if (!isset($keptImageFiles[$oldFile])) {
                    $filesToDeleteAfter[] = $oldFile;
                }
            }
        } elseif (is_array($body['image'] ?? null) && !empty($body['image']['dataUrl'])) {
            $decoded = decodeImageDataUrl($body['image']);
            $savedFile = writeAssetFile($assetsDir, $id, 'image', $decoded);
            $createdFiles[] = $savedFile;
            $newImagesMeta = [
                [
                    'file' => $savedFile,
                    'name' => $decoded['name'],
                    'type' => $decoded['mime'],
                    'size' => $decoded['size'],
                ],
            ];
            foreach (array_keys($existingImgByFile) as $oldFile) {
                $filesToDeleteAfter[] = $oldFile;
            }
        } elseif ($keepImage && count($existingImgByFile) > 0) {
            $legacyImgs = getStoredCharacterImages($existing);
            $newImagesMeta = count($legacyImgs) > 0 ? $legacyImgs : array_slice(array_values($existingImgByFile), 0, 1);
            foreach ($newImagesMeta as $keptImg) {
                $keptImageFiles[(string)$keptImg['file']] = true;
            }
            foreach (array_keys($existingImgByFile) as $oldFile) {
                if (!isset($keptImageFiles[$oldFile])) {
                    $filesToDeleteAfter[] = $oldFile;
                }
            }
        } else {
            foreach (array_keys($existingImgByFile) as $oldFile) {
                $filesToDeleteAfter[] = $oldFile;
            }
        }

        // Resolve audio slot
        if (is_array($body['audio'] ?? null) && !empty($body['audio']['dataUrl'])) {
            $decoded = decodeAudioDataUrl($body['audio']);
            $savedFile = writeAssetFile($assetsDir, $id, 'audio', $decoded);
            $createdFiles[] = $savedFile;
            $newAudioMeta = [
                'file' => $savedFile,
                'name' => $decoded['name'],
                'type' => $decoded['mime'],
                'size' => $decoded['size'],
            ];
            if (!empty($existing['audio']['file'])) {
                $filesToDeleteAfter[] = (string)$existing['audio']['file'];
            }
        } elseif ($keepAudio && is_array($existing['audio'] ?? null) && !empty($existing['audio']['file'])) {
            $newAudioMeta = $existing['audio'];
        } else {
            if (!empty($existing['audio']['file'])) {
                $filesToDeleteAfter[] = (string)$existing['audio']['file'];
            }
        }

        if (count($newImagesMeta) === 0 && $newAudioMeta === null) {
            throw new RuntimeException('Character must include at least an image or voice audio clip.');
        }

        $record = [
            'id' => $id,
            'name' => $name,
            'description' => $description,
            'createdAt' => (string)$createdAt,
            'updatedAt' => $now,
            'image' => $newImagesMeta[0] ?? null,
            'images' => $newImagesMeta,
            'audio' => $newAudioMeta,
        ];

        $tmpMeta = $metaDir . '/.tmp-' . bin2hex(random_bytes(6));
        if (@file_put_contents($tmpMeta, json_encode($record, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES)) === false) {
            throw new RuntimeException('Unable to save character metadata.');
        }
        if (!@rename($tmpMeta, $metaPath)) {
            @unlink($tmpMeta);
            throw new RuntimeException('Unable to commit character metadata.');
        }

        foreach ($filesToDeleteAfter as $oldFile) {
            unlinkConfinedAsset($assetsDir, $oldFile);
        }

        jsonResponse(200, [
            'character' => formatCharacterResponse($record, $assetsDir, $basePath),
        ]);
    } catch (Throwable $e) {
        foreach ($createdFiles as $file) {
            unlinkConfinedAsset($assetsDir, $file);
        }
        jsonResponse(400, ['error' => $e->getMessage()]);
    }
}

jsonResponse(405, ['error' => 'Method not allowed.']);
