<?php
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

const H3_MAX_VIDEO_BYTES = 262144000; // 250 MB
const H3_MAX_THUMB_BYTES = 4194304;   // 4 MB
const H3_MAX_REDIRECTS = 3;

function jsonResponse(int $status, array $payload): void {
    http_response_code($status);
    echo json_encode($payload, JSON_UNESCAPED_SLASHES);
    exit;
}

function getBaseWebPath(): string {
    $scriptName = $_SERVER['SCRIPT_NAME'] ?? '/api/videos.php';
    $apiDir = str_replace('\\', '/', dirname($scriptName));
    $appRoot = str_replace('\\', '/', dirname($apiDir));
    if ($appRoot === '/' || $appRoot === '\\' || $appRoot === '.') {
        return '';
    }
    return rtrim($appRoot, '/');
}

function ensureDirectories(string $videosDir, string $thumbsDir, string $metaDir): void {
    foreach ([$videosDir, $thumbsDir, $metaDir] as $dir) {
        if (!is_dir($dir)) {
            if (!@mkdir($dir, 0755, true) && !is_dir($dir)) {
                jsonResponse(500, ['error' => 'Unable to create server videos directory.']);
            }
        }
    }
}

function isBlockedIp(string $ip): bool {
    $lower = strtolower($ip);
    if (str_starts_with($lower, '::ffff:')) {
        $mapped = substr($lower, 7);
        if (filter_var($mapped, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) {
            return isBlockedIp($mapped);
        }
        $packed = @inet_pton($ip);
        if (is_string($packed) && strlen($packed) === 16) {
            $ipv4 = @inet_ntop(substr($packed, 12, 4));
            if (is_string($ipv4) && filter_var($ipv4, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) {
                return isBlockedIp($ipv4);
            }
        }
        return true;
    }
    if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) === false) {
        return true;
    }
    if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) {
        $parts = explode('.', $ip);
        if (count($parts) !== 4) {
            return true;
        }
        $a = (int)$parts[0];
        $b = (int)$parts[1];
        // 0.0.0.0/8, 100.64.0.0/10 (CGNAT), 198.18.0.0/15 (benchmarking), and multicast/reserved
        if ($a === 0 || ($a === 100 && $b >= 64 && $b <= 127) || ($a === 198 && ($b === 18 || $b === 19)) || $a >= 224) {
            return true;
        }
    }
    return false;
}

function assertPublicHttpUrl(string $rawUrl, bool $isRedirect = false): string {
    $trimmed = trim($rawUrl);
    $parts = @parse_url($trimmed);
    if (!is_array($parts) || empty($parts['scheme']) || empty($parts['host'])) {
        throw new RuntimeException('Invalid URL format.');
    }
    $scheme = strtolower($parts['scheme']);
    if ($scheme !== 'http' && $scheme !== 'https') {
        throw new RuntimeException('Only http:// and https:// URLs are allowed.');
    }
    $host = strtolower(trim($parts['host'], '[]'));
    $safeHost = preg_replace('/[^a-z0-9._:-]/i', '', $host) ?: 'remote host';
    if (
        $host === '' ||
        $host === 'localhost' ||
        str_ends_with($host, '.localhost') ||
        str_ends_with($host, '.local')
    ) {
        throw new RuntimeException('Local or private hostnames are not allowed.');
    }

    if (filter_var($host, FILTER_VALIDATE_IP)) {
        if (isBlockedIp($host)) {
            throw new RuntimeException('Private or loopback IP addresses are not allowed.');
        }
        return $trimmed;
    }

    $ips = [];
    if (function_exists('dns_get_record')) {
        $aRecords = @dns_get_record($host, DNS_A);
        if (is_array($aRecords)) {
            foreach ($aRecords as $rec) {
                if (!empty($rec['ip'])) {
                    $ips[] = $rec['ip'];
                }
            }
        }
        $aaaaRecords = @dns_get_record($host, DNS_AAAA);
        if (is_array($aaaaRecords)) {
            foreach ($aaaaRecords as $rec) {
                if (!empty($rec['ipv6'])) {
                    $ips[] = $rec['ipv6'];
                }
            }
        }
    }
    if (empty($ips)) {
        $v4 = @gethostbynamel($host);
        if (is_array($v4)) {
            $ips = $v4;
        }
    }
    if (empty($ips)) {
        throw new RuntimeException("Could not resolve remote host \"{$safeHost}\".");
    }
    foreach ($ips as $ip) {
        if (isBlockedIp($ip)) {
            $label = $isRedirect ? 'Redirect address' : 'Resolved address';
            throw new RuntimeException("{$label} for \"{$safeHost}\" points to a private or blocked network.");
        }
    }
    return $trimmed;
}

function getPrunaApiKeyForPull(): string {
    $candidates = [
        getenv('PRUNA_API_KEY') ?: '',
        $_ENV['PRUNA_API_KEY'] ?? '',
        $_SERVER['PRUNA_API_KEY'] ?? '',
    ];
    foreach ($candidates as $val) {
        $trimmed = trim((string)$val);
        if ($trimmed !== '' && $trimmed !== 'MY_PRUNA_API_KEY') {
            return $trimmed;
        }
    }
    foreach ([dirname(__DIR__, 2) . '/.env', dirname(__DIR__) . '/.env'] as $envPath) {
        if (!is_file($envPath) || !is_readable($envPath)) {
            continue;
        }
        $lines = @file($envPath, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
        if (!is_array($lines)) {
            continue;
        }
        foreach ($lines as $line) {
            $trimmed = trim($line);
            if ($trimmed === '' || str_starts_with($trimmed, '#')) {
                continue;
            }
            $eqPos = strpos($trimmed, '=');
            if ($eqPos === false) {
                continue;
            }
            if (trim(substr($trimmed, 0, $eqPos)) !== 'PRUNA_API_KEY') {
                continue;
            }
            $val = trim(substr($trimmed, $eqPos + 1));
            if (
                (str_starts_with($val, '"') && str_ends_with($val, '"')) ||
                (str_starts_with($val, "'") && str_ends_with($val, "'"))
            ) {
                $val = trim(substr($val, 1, -1));
            }
            if ($val !== '' && $val !== 'MY_PRUNA_API_KEY') {
                return $val;
            }
        }
    }
    return '';
}

function isStrictPrunaDeliveryUrl(string $rawUrl): ?string {
    $trimmed = trim($rawUrl);
    $parts = @parse_url($trimmed);
    if (!is_array($parts)) {
        return null;
    }
    if (
        strtolower((string)($parts['scheme'] ?? '')) === 'https' &&
        strtolower((string)($parts['host'] ?? '')) === 'api.pruna.ai' &&
        empty($parts['port']) &&
        empty($parts['user']) &&
        empty($parts['pass']) &&
        str_starts_with((string)($parts['path'] ?? ''), '/v1/predictions/delivery/')
    ) {
        return $trimmed;
    }
    return null;
}

function unwrapPrunaPullUrl(string $rawUrl): string {
    $parts = @parse_url(trim($rawUrl));
    if (!is_array($parts)) {
        return $rawUrl;
    }
    $path = '/' . ltrim((string)($parts['path'] ?? ''), '/');
    $isDeliveryProxy = str_ends_with($path, '/api/pruna/delivery');
    $isPhpProxy = str_ends_with($path, '/api/pruna.php');
    if ($isDeliveryProxy || $isPhpProxy) {
        $query = [];
        parse_str((string)($parts['query'] ?? ''), $query);
        if ($isPhpProxy && (($query['action'] ?? '') !== 'delivery')) {
            return $rawUrl;
        }
        $inner = trim((string)($query['url'] ?? ''));
        $strict = isStrictPrunaDeliveryUrl($inner);
        if ($strict !== null) {
            return $strict;
        }
    }
    return $rawUrl;
}

function sanitizeVideoFilename(string $rawName, string $fallbackExt = '.mp4'): string {
    $base = basename(str_replace('\\', '/', $rawName));
    $base = preg_replace('/[?#].*$/', '', $base) ?? '';
    $cleaned = preg_replace('/[^a-zA-Z0-9._-]/', '_', $base) ?? '';
    $cleaned = ltrim($cleaned, '.');
    $ext = strtolower(pathinfo($cleaned, PATHINFO_EXTENSION));
    if (!in_array($ext, ['mp4', 'webm', 'mov'], true)) {
        $stem = preg_replace('/\.[^.]*$/', '', $cleaned) ?: ('h3-video-' . date('Ymd-His'));
        $cleaned = substr($stem, 0, 72) . $fallbackExt;
    } else {
        $cleaned = substr($cleaned, 0, 80);
    }
    if ($cleaned === '' || $cleaned === '.' || $cleaned === '..') {
        return 'h3-video-' . date('Ymd-His') . $fallbackExt;
    }
    return $cleaned;
}

function isAllowedVideoName(string $name): bool {
    return (bool)preg_match('/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}\.(mp4|webm|mov)$/i', $name);
}

function findThumbnailFile(string $thumbsDir, string $videoName): ?string {
    $stem = pathinfo($videoName, PATHINFO_FILENAME);
    foreach (['jpg', 'jpeg', 'png', 'webp'] as $ext) {
        $candidate = $thumbsDir . '/' . $stem . '.' . $ext;
        if (is_file($candidate)) {
            return $stem . '.' . $ext;
        }
    }
    return null;
}

function readMeta(string $metaDir, string $videoName): array {
    $stem = pathinfo($videoName, PATHINFO_FILENAME);
    $metaPath = $metaDir . '/' . $stem . '.json';
    if (!is_file($metaPath)) {
        return [];
    }
    $raw = @file_get_contents($metaPath);
    if (!is_string($raw) || $raw === '') {
        return [];
    }
    $decoded = json_decode($raw, true);
    return is_array($decoded) ? $decoded : [];
}

function writeMeta(string $metaDir, string $videoName, array $meta): void {
    $stem = pathinfo($videoName, PATHINFO_FILENAME);
    $metaPath = $metaDir . '/' . $stem . '.json';
    @file_put_contents($metaPath, json_encode($meta, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES));
}

function saveThumbnailDataUrl(string $thumbsDir, string $videoName, string $dataUrl): ?string {
    if (!preg_match('/^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+\/=\s]+)$/i', trim($dataUrl), $m)) {
        return null;
    }
    $ext = strtolower($m[1]) === 'jpeg' ? 'jpg' : strtolower($m[1]);
    $raw = base64_decode(preg_replace('/\s+/', '', $m[2]) ?? '', true);
    if ($raw === false || strlen($raw) === 0 || strlen($raw) > H3_MAX_THUMB_BYTES) {
        return null;
    }
    if (@getimagesizefromstring($raw) === false) {
        return null;
    }
    $stem = pathinfo($videoName, PATHINFO_FILENAME);
    // Remove old thumb extensions if replacing
    foreach (['jpg', 'jpeg', 'png', 'webp'] as $oldExt) {
        $oldPath = $thumbsDir . '/' . $stem . '.' . $oldExt;
        if (is_file($oldPath)) {
            @unlink($oldPath);
        }
    }
    $thumbName = $stem . '.' . $ext;
    if (@file_put_contents($thumbsDir . '/' . $thumbName, $raw) === false) {
        return null;
    }
    return $thumbName;
}

function sniffVideoExtFromFile(string $filePath): ?string {
    $fh = @fopen($filePath, 'rb');
    if (!$fh) {
        return null;
    }
    $head = fread($fh, 16);
    fclose($fh);
    if (!is_string($head) || strlen($head) < 12) {
        return null;
    }
    if (substr($head, 4, 4) === 'ftyp') {
        $brand = substr($head, 8, 4);
        return $brand === 'qt  ' ? '.mov' : '.mp4';
    }
    if ($head[0] === "\x1a" && $head[1] === "\x45" && $head[2] === "\xdf" && $head[3] === "\xa3") {
        return '.webm';
    }
    return null;
}

function buildVideoRecord(string $videosDir, string $thumbsDir, string $metaDir, string $name, string $basePath): array {
    $filePath = $videosDir . '/' . $name;
    $meta = readMeta($metaDir, $name);
    $thumbFile = findThumbnailFile($thumbsDir, $name);
    $mtime = @filemtime($filePath) ?: time();
    return [
        'name' => $name,
        'url' => $basePath . '/videos/' . rawurlencode($name),
        'thumbnailUrl' => $thumbFile ? ($basePath . '/videos/thumbs/' . rawurlencode($thumbFile)) : null,
        'size' => @filesize($filePath) ?: 0,
        'modifiedAt' => gmdate('c', $mtime),
        'prompt' => is_string($meta['prompt'] ?? null) ? $meta['prompt'] : '',
        'sourceUrl' => is_string($meta['sourceUrl'] ?? null) ? $meta['sourceUrl'] : '',
    ];
}

function downloadRemoteVideo(string $rawUrl, string $destPath): array {
    $currentUrl = assertPublicHttpUrl($rawUrl);
    $finalHeaders = [];
    $finalCode = 0;

    if (function_exists('curl_init')) {
        for ($hop = 0; $hop <= H3_MAX_REDIRECTS; $hop++) {
            $fp = @fopen($destPath, 'wb');
            if (!$fp) {
                throw new RuntimeException('Unable to open destination file in videos folder.');
            }
            $headers = [];
            $abortedBySize = false;
            $reqHeaders = ['Accept: video/*,*/*;q=0.4'];
            $urlParts = @parse_url($currentUrl);
            if (
                is_array($urlParts) &&
                strtolower((string)($urlParts['scheme'] ?? '')) === 'https' &&
                strtolower((string)($urlParts['host'] ?? '')) === 'api.pruna.ai' &&
                empty($urlParts['port']) &&
                empty($urlParts['user']) &&
                empty($urlParts['pass'])
            ) {
                $prunaKey = getPrunaApiKeyForPull();
                if ($prunaKey !== '') {
                    $reqHeaders[] = 'apikey: ' . $prunaKey;
                }
            }
            $ch = curl_init($currentUrl);
            curl_setopt_array($ch, [
                CURLOPT_FILE => $fp,
                CURLOPT_FOLLOWLOCATION => false,
                CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
                CURLOPT_REDIR_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
                CURLOPT_CONNECTTIMEOUT => 15,
                CURLOPT_TIMEOUT => 180,
                CURLOPT_USERAGENT => 'H3-Studio-VideoPuller/1.0',
                CURLOPT_HTTPHEADER => $reqHeaders,
                CURLOPT_NOPROGRESS => false,
                CURLOPT_PROGRESSFUNCTION => static function ($res, $dlTotal, $dlNow) use (&$abortedBySize): int {
                    if ($dlTotal > H3_MAX_VIDEO_BYTES || $dlNow > H3_MAX_VIDEO_BYTES) {
                        $abortedBySize = true;
                        return 1;
                    }
                    return 0;
                },
                CURLOPT_HEADERFUNCTION => static function ($ch, string $line) use (&$headers): int {
                    $len = strlen($line);
                    $parts = explode(':', $line, 2);
                    if (count($parts) === 2) {
                        $headers[strtolower(trim($parts[0]))] = trim($parts[1]);
                    }
                    return $len;
                },
            ]);

            $ok = curl_exec($ch);
            $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
            $err = curl_error($ch);
            curl_close($ch);
            fclose($fp);

            if ($abortedBySize) {
                @unlink($destPath);
                throw new RuntimeException('Remote video exceeds the 250 MB limit.');
            }

            if ($code >= 300 && $code < 400 && !empty($headers['location'])) {
                @unlink($destPath);
                if ($hop === H3_MAX_REDIRECTS) {
                    throw new RuntimeException('Too many redirects while pulling video.');
                }
                $loc = $headers['location'];
                if (!preg_match('/^https?:\/\//i', $loc)) {
                    $p = parse_url($currentUrl);
                    $origin = ($p['scheme'] ?? 'https') . '://' . ($p['host'] ?? '') . (isset($p['port']) ? ':' . $p['port'] : '');
                    $loc = str_starts_with($loc, '/') ? $origin . $loc : $origin . '/' . ltrim($loc, '/');
                }
                $currentUrl = assertPublicHttpUrl($loc, true);
                continue;
            }

            if ($ok === false) {
                @unlink($destPath);
                throw new RuntimeException($err !== '' ? $err : 'Failed to download video from remote server.');
            }

            $finalCode = $code;
            $finalHeaders = $headers;
            break;
        }
    } else {
        $ctx = stream_context_create([
            'http' => [
                'method' => 'GET',
                'timeout' => 120,
                'follow_location' => 0,
                'header' => "User-Agent: H3-Studio-VideoPuller/1.0\r\nAccept: video/*,*/*;q=0.4\r\n",
            ],
        ]);
        $in = @fopen($currentUrl, 'rb', false, $ctx);
        if (!$in) {
            throw new RuntimeException('Failed to open remote video stream.');
        }
        $out = @fopen($destPath, 'wb');
        if (!$out) {
            fclose($in);
            throw new RuntimeException('Unable to write video file in videos folder.');
        }
        $bytes = 0;
        while (!feof($in)) {
            $chunk = fread($in, 65536);
            if ($chunk === false) {
                break;
            }
            $bytes += strlen($chunk);
            if ($bytes > H3_MAX_VIDEO_BYTES) {
                fclose($in);
                fclose($out);
                @unlink($destPath);
                throw new RuntimeException('Remote video exceeds the 250 MB limit.');
            }
            fwrite($out, $chunk);
        }
        fclose($in);
        fclose($out);
        $finalCode = 200;
    }

    if ($finalCode < 200 || $finalCode >= 300) {
        @unlink($destPath);
        throw new RuntimeException("Remote server returned HTTP {$finalCode}.");
    }

    if (!is_file($destPath) || filesize($destPath) === 0) {
        @unlink($destPath);
        throw new RuntimeException('Downloaded video file was empty.');
    }

    return [
        'url' => $currentUrl,
        'headers' => $finalHeaders,
    ];
}

$videosDir = dirname(__DIR__) . '/videos';
$thumbsDir = $videosDir . '/thumbs';
$metaDir = $videosDir . '/meta';
ensureDirectories($videosDir, $thumbsDir, $metaDir);
$basePath = getBaseWebPath();

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

if ($method === 'GET') {
    $items = [];
    $entries = @scandir($videosDir);
    if (is_array($entries)) {
        foreach ($entries as $entry) {
            if ($entry === '.' || $entry === '..') {
                continue;
            }
            $full = $videosDir . '/' . $entry;
            if (!is_file($full) || !isAllowedVideoName($entry)) {
                continue;
            }
            $items[] = buildVideoRecord($videosDir, $thumbsDir, $metaDir, $entry, $basePath);
        }
    }
    usort($items, static fn(array $a, array $b): int => strcmp($b['modifiedAt'], $a['modifiedAt']));
    jsonResponse(200, ['videos' => $items]);
}

if ($method === 'DELETE') {
    $name = (string)($_GET['name'] ?? '');
    if (!isAllowedVideoName($name)) {
        jsonResponse(400, ['error' => 'Invalid video filename.']);
    }
    $target = realpath($videosDir . '/' . $name);
    $realBase = realpath($videosDir);
    if ($target === false || $realBase === false || !str_starts_with($target, $realBase . DIRECTORY_SEPARATOR)) {
        jsonResponse(404, ['error' => 'Video not found.']);
    }
    @unlink($target);
    $stem = pathinfo($name, PATHINFO_FILENAME);
    foreach (['jpg', 'jpeg', 'png', 'webp'] as $ext) {
        @unlink($thumbsDir . '/' . $stem . '.' . $ext);
    }
    @unlink($metaDir . '/' . $stem . '.json');
    jsonResponse(200, ['deleted' => $name]);
}

if ($method === 'POST') {
    $rawBody = file_get_contents('php://input');
    $body = is_string($rawBody) && $rawBody !== '' ? json_decode($rawBody, true) : [];
    if (!is_array($body)) {
        jsonResponse(400, ['error' => 'Invalid JSON request body.']);
    }
    $action = (string)($body['action'] ?? 'pull');

    if ($action === 'delete') {
        $name = (string)($body['name'] ?? '');
        if (!isAllowedVideoName($name)) {
            jsonResponse(400, ['error' => 'Invalid video filename.']);
        }
        $target = realpath($videosDir . '/' . $name);
        $realBase = realpath($videosDir);
        if ($target === false || $realBase === false || !str_starts_with($target, $realBase . DIRECTORY_SEPARATOR)) {
            jsonResponse(404, ['error' => 'Video not found.']);
        }
        @unlink($target);
        $stem = pathinfo($name, PATHINFO_FILENAME);
        foreach (['jpg', 'jpeg', 'png', 'webp'] as $ext) {
            @unlink($thumbsDir . '/' . $stem . '.' . $ext);
        }
        @unlink($metaDir . '/' . $stem . '.json');
        jsonResponse(200, ['deleted' => $name]);
    }

    if ($action === 'thumbnail') {
        $name = (string)($body['name'] ?? '');
        $thumbDataUrl = (string)($body['thumbnailDataUrl'] ?? '');
        if (!isAllowedVideoName($name) || !is_file($videosDir . '/' . $name)) {
            jsonResponse(404, ['error' => 'Video not found.']);
        }
        $savedThumb = saveThumbnailDataUrl($thumbsDir, $name, $thumbDataUrl);
        if ($savedThumb === null) {
            jsonResponse(400, ['error' => 'Invalid thumbnail image payload.']);
        }
        jsonResponse(200, [
            'thumbnailUrl' => $basePath . '/videos/thumbs/' . rawurlencode($savedThumb),
        ]);
    }

    // Default action: pull completed video into server /videos folder
    $remoteUrl = unwrapPrunaPullUrl(trim((string)($body['url'] ?? '')));
    if ($remoteUrl === '') {
        jsonResponse(400, ['error' => 'Missing video url.']);
    }

    // Deduplicate if this exact sourceUrl was already pulled
    $existingEntries = @scandir($videosDir) ?: [];
    foreach ($existingEntries as $entry) {
        if (!isAllowedVideoName($entry) || !is_file($videosDir . '/' . $entry)) {
            continue;
        }
        $existingMeta = readMeta($metaDir, $entry);
        if (($existingMeta['sourceUrl'] ?? '') === $remoteUrl) {
            if (!empty($body['thumbnailDataUrl']) && is_string($body['thumbnailDataUrl'])) {
                saveThumbnailDataUrl($thumbsDir, $entry, $body['thumbnailDataUrl']);
            }
            jsonResponse(200, [
                'alreadyExists' => true,
                'video' => buildVideoRecord($videosDir, $thumbsDir, $metaDir, $entry, $basePath),
            ]);
        }
    }

    $tmpPath = $videosDir . '/.pull-' . bin2hex(random_bytes(8)) . '.tmp';
    try {
        $download = downloadRemoteVideo($remoteUrl, $tmpPath);
        $sniffedExt = sniffVideoExtFromFile($tmpPath);
        $contentType = strtolower((string)($download['headers']['content-type'] ?? ''));
        if ($sniffedExt === null && !str_starts_with($contentType, 'video/')) {
            @unlink($tmpPath);
            throw new RuntimeException('URL did not return a valid MP4/WebM/MOV video file.');
        }
        $resolvedExt = $sniffedExt ?? (str_contains($contentType, 'webm') ? '.webm' : (str_contains($contentType, 'quicktime') ? '.mov' : '.mp4'));

        $preferredName = (string)($body['filename'] ?? '');
        if ($preferredName === '') {
            $parsedPath = parse_url($download['url'], PHP_URL_PATH);
            $preferredName = is_string($parsedPath) ? basename($parsedPath) : '';
        }
        $safeName = sanitizeVideoFilename($preferredName, $resolvedExt);
        if (str_starts_with($safeName, 'aiq_video')) {
            $safeName = 'h3-' . date('Ymd-His') . '-' . substr(bin2hex(random_bytes(3)), 0, 6) . $resolvedExt;
        }

        // Ensure unique filename if collision exists
        $finalName = $safeName;
        if (is_file($videosDir . '/' . $finalName)) {
            $stem = pathinfo($safeName, PATHINFO_FILENAME);
            $ext = pathinfo($safeName, PATHINFO_EXTENSION);
            $finalName = substr($stem, 0, 56) . '-' . date('His') . '-' . substr(bin2hex(random_bytes(2)), 0, 4) . '.' . $ext;
        }

        $destPath = $videosDir . '/' . $finalName;
        if (!@rename($tmpPath, $destPath)) {
            @unlink($tmpPath);
            throw new RuntimeException('Failed to finalize video file in videos folder.');
        }

        $prompt = is_string($body['prompt'] ?? null) ? substr(trim($body['prompt']), 0, 2000) : '';
        writeMeta($metaDir, $finalName, [
            'prompt' => $prompt,
            'sourceUrl' => $remoteUrl,
            'createdAt' => gmdate('c'),
        ]);

        if (!empty($body['thumbnailDataUrl']) && is_string($body['thumbnailDataUrl'])) {
            saveThumbnailDataUrl($thumbsDir, $finalName, $body['thumbnailDataUrl']);
        }

        jsonResponse(200, [
            'alreadyExists' => false,
            'video' => buildVideoRecord($videosDir, $thumbsDir, $metaDir, $finalName, $basePath),
        ]);
    } catch (Throwable $e) {
        if (is_file($tmpPath)) {
            @unlink($tmpPath);
        }
        jsonResponse(400, ['error' => $e->getMessage()]);
    }
}

jsonResponse(405, ['error' => 'Method not allowed.']);
