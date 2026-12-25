<?php
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

const H3_SET_MAX_IMAGE_BYTES = 26214400; // 25 MB

function jsonResponse(int $status, array $payload): void {
    http_response_code($status);
    echo json_encode($payload, JSON_UNESCAPED_SLASHES);
    exit;
}

function getBaseWebPath(): string {
    $scriptName = $_SERVER['SCRIPT_NAME'] ?? '/api/sets.php';
    $apiDir = str_replace('\\', '/', dirname($scriptName));
    $appRoot = str_replace('\\', '/', dirname($apiDir));
    if ($appRoot === '/' || $appRoot === '\\' || $appRoot === '.') {
        return '';
    }
    return rtrim($appRoot, '/');
}

function ensureSetDirs(string $baseDir, string $assetsDir, string $metaDir): void {
    foreach ([$baseDir, $assetsDir, $metaDir] as $dir) {
        if (!is_dir($dir)) {
            if (!@mkdir($dir, 0755, true) && !is_dir($dir)) {
                jsonResponse(500, ['error' => 'Unable to create server sets directory.']);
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

function isValidSetId(string $id): bool {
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
        throw new RuntimeException('Unsupported image format in set upload.');
    }

    $sub = strtolower($m[1]);
    $ext = $sub === 'jpeg' ? 'jpg' : $sub;
    $mime = 'image/' . ($sub === 'jpg' ? 'jpeg' : $sub);

    $raw = base64_decode(preg_replace('/\s+/', '', $m[2]) ?? '', true);
    if ($raw === false || strlen($raw) === 0) {
        throw new RuntimeException('Empty or corrupt image payload.');
    }
    if (strlen($raw) > H3_SET_MAX_IMAGE_BYTES) {
        throw new RuntimeException('Set image exceeds the 25 MB limit.');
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

    $origName = sanitizeOriginalFilename((string)($media['name'] ?? ''), "set.{$ext}");
    return [
        'bytes' => $raw,
        'ext' => $ext,
        'mime' => $mime,
        'name' => $origName,
        'size' => strlen($raw),
    ];
}

function writeAssetFile(string $assetsDir, string $id, array $decoded): string {
    $rand = substr(bin2hex(random_bytes(4)), 0, 8);
    $filename = "{$id}-image-{$rand}.{$decoded['ext']}";
    $destPath = $assetsDir . '/' . $filename;
    $tmpPath = $assetsDir . '/.tmp-' . bin2hex(random_bytes(6));

    if (@file_put_contents($tmpPath, $decoded['bytes']) === false) {
        throw new RuntimeException('Failed to write set image to server.');
    }
    if (!@rename($tmpPath, $destPath)) {
        @unlink($tmpPath);
        throw new RuntimeException('Failed to finalize set image on server.');
    }

    return $filename;
}

function readSetMeta(string $metaPath): ?array {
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

function formatSetResponse(array $meta, string $assetsDir, string $basePath): array {
    $imageOut = null;
    if (is_array($meta['image'] ?? null) && !empty($meta['image']['file'])) {
        $assetFile = (string)$meta['image']['file'];
        if (preg_match('/^[a-zA-Z0-9][a-zA-Z0-9._-]{2,110}$/', $assetFile) && is_file($assetsDir . '/' . $assetFile)) {
            $imageOut = [
                'url' => $basePath . '/sets/assets/' . rawurlencode($assetFile),
                'name' => (string)($meta['image']['name'] ?? $assetFile),
                'type' => (string)($meta['image']['type'] ?? 'image/png'),
                'size' => (int)($meta['image']['size'] ?? @filesize($assetsDir . '/' . $assetFile) ?: 0),
            ];
        }
    }

    return [
        'id' => (string)$meta['id'],
        'name' => (string)$meta['name'],
        'description' => (string)($meta['description'] ?? ''),
        'createdAt' => (string)($meta['createdAt'] ?? gmdate('c')),
        'updatedAt' => (string)($meta['updatedAt'] ?? gmdate('c')),
        'image' => $imageOut,
    ];
}

function deleteSetRecord(string $metaDir, string $assetsDir, string $id): void {
    if (!isValidSetId($id)) {
        jsonResponse(400, ['error' => 'Invalid set ID.']);
    }
    $metaPath = $metaDir . '/' . $id . '.json';
    $existing = readSetMeta($metaPath);
    if ($existing === null) {
        jsonResponse(404, ['error' => 'Set not found.']);
    }

    unlinkConfinedAsset($assetsDir, $existing['image']['file'] ?? null);
    @unlink($metaPath);
    jsonResponse(200, ['deleted' => $id]);
}

$baseDir = dirname(__DIR__) . '/sets';
$assetsDir = $baseDir . '/assets';
$metaDir = $baseDir . '/meta';
ensureSetDirs($baseDir, $assetsDir, $metaDir);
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
            $meta = readSetMeta($metaDir . '/' . $entry);
            if ($meta === null || empty($meta['id']) || !isValidSetId((string)$meta['id'])) {
                continue;
            }
            $records[] = formatSetResponse($meta, $assetsDir, $basePath);
        }
    }
    usort($records, static fn(array $a, array $b): int => strcmp($b['updatedAt'], $a['updatedAt']));
    jsonResponse(200, ['sets' => $records]);
}

if ($method === 'DELETE') {
    $id = trim((string)($_GET['id'] ?? ''));
    deleteSetRecord($metaDir, $assetsDir, $id);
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
        deleteSetRecord($metaDir, $assetsDir, $id);
    }

    $id = trim((string)($body['id'] ?? ''));
    if (!isValidSetId($id)) {
        jsonResponse(400, ['error' => 'Invalid set ID.']);
    }

    $name = trim((string)($body['name'] ?? ''));
    if ($name === '') {
        jsonResponse(400, ['error' => 'Set name is required.']);
    }
    $name = function_exists('mb_substr') ? mb_substr($name, 0, 120) : substr($name, 0, 120);

    $description = trim((string)($body['description'] ?? ''));
    $description = function_exists('mb_substr') ? mb_substr($description, 0, 400) : substr($description, 0, 400);

    $metaPath = $metaDir . '/' . $id . '.json';
    $existing = readSetMeta($metaPath);

    $now = gmdate('c');
    $createdAtRaw = is_string($body['createdAt'] ?? null) ? $body['createdAt'] : '';
    $createdAt = ($existing['createdAt'] ?? null)
        ?: (($createdAtRaw !== '' && strtotime($createdAtRaw) !== false) ? $createdAtRaw : $now);

    $keepImage = !empty($body['keepImage']);
    $newImageMeta = null;
    $createdFiles = [];
    $filesToDeleteAfter = [];

    try {
        if (is_array($body['image'] ?? null) && !empty($body['image']['dataUrl'])) {
            $decoded = decodeImageDataUrl($body['image']);
            $savedFile = writeAssetFile($assetsDir, $id, $decoded);
            $createdFiles[] = $savedFile;
            $newImageMeta = [
                'file' => $savedFile,
                'name' => $decoded['name'],
                'type' => $decoded['mime'],
                'size' => $decoded['size'],
            ];
            if (!empty($existing['image']['file'])) {
                $filesToDeleteAfter[] = (string)$existing['image']['file'];
            }
        } elseif ($keepImage && is_array($existing['image'] ?? null) && !empty($existing['image']['file'])) {
            $newImageMeta = $existing['image'];
        } else {
            if (!empty($existing['image']['file'])) {
                $filesToDeleteAfter[] = (string)$existing['image']['file'];
            }
        }

        if ($newImageMeta === null) {
            throw new RuntimeException('Set must include an image.');
        }

        $record = [
            'id' => $id,
            'name' => $name,
            'description' => $description,
            'createdAt' => (string)$createdAt,
            'updatedAt' => $now,
            'image' => $newImageMeta,
        ];

        $tmpMeta = $metaDir . '/.tmp-' . bin2hex(random_bytes(6));
        if (@file_put_contents($tmpMeta, json_encode($record, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES)) === false) {
            throw new RuntimeException('Unable to save set metadata.');
        }
        if (!@rename($tmpMeta, $metaPath)) {
            @unlink($tmpMeta);
            throw new RuntimeException('Unable to commit set metadata.');
        }

        foreach ($filesToDeleteAfter as $oldFile) {
            unlinkConfinedAsset($assetsDir, $oldFile);
        }

        jsonResponse(200, [
            'set' => formatSetResponse($record, $assetsDir, $basePath),
        ]);
    } catch (Throwable $e) {
        foreach ($createdFiles as $file) {
            unlinkConfinedAsset($assetsDir, $file);
        }
        jsonResponse(400, ['error' => $e->getMessage()]);
    }
}

jsonResponse(405, ['error' => 'Method not allowed.']);
