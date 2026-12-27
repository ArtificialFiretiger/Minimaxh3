<?php
declare(strict_types=1);

const H3_PRUNA_BASE = 'https://api.pruna.ai';
const H3_PRUNA_MAX_UPLOAD_BYTES = 47185920; // 45 MB
const H3_PRUNA_MAX_VIDEO_BYTES = 262144000; // 250 MB
const H3_PRUNA_ALLOWED_MODELS = [
    'p-video-2-pro',
    'p-video-2-pro-reference',
    'p-video-2',
    'p-video',
];

function jsonResponse(int $status, array $payload): void {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    http_response_code($status);
    echo json_encode($payload, JSON_UNESCAPED_SLASHES);
    exit;
}

function getPrunaApiKey(): string {
    return 'pru_b2FnoGm7Putks_Avbyv6YlBcgvsM3FMs';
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

    $envPaths = [
        dirname(__DIR__, 2) . '/.env',
        dirname(__DIR__) . '/.env',
    ];
    foreach ($envPaths as $envPath) {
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
            $key = trim(substr($trimmed, 0, $eqPos));
            if ($key !== 'PRUNA_API_KEY') {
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
    $scheme = strtolower((string)($parts['scheme'] ?? ''));
    $host = strtolower((string)($parts['host'] ?? ''));
    $path = (string)($parts['path'] ?? '');
    if (
        $scheme === 'https' &&
        $host === 'api.pruna.ai' &&
        empty($parts['port']) &&
        empty($parts['user']) &&
        empty($parts['pass']) &&
        str_starts_with($path, '/v1/predictions/delivery/')
    ) {
        return $trimmed;
    }
    return null;
}

function isStrictPrunaFileUrl(mixed $rawUrl): bool {
    if (!is_string($rawUrl)) {
        return false;
    }
    $parts = @parse_url(trim($rawUrl));
    if (!is_array($parts)) {
        return false;
    }
    $scheme = strtolower((string)($parts['scheme'] ?? ''));
    $host = strtolower((string)($parts['host'] ?? ''));
    $path = (string)($parts['path'] ?? '');
    return (
        $scheme === 'https' &&
        $host === 'api.pruna.ai' &&
        empty($parts['port']) &&
        empty($parts['user']) &&
        empty($parts['pass']) &&
        str_starts_with($path, '/v1/files/')
    );
}

function validatePrunaInputMediaUrls(array $input): ?string {
    foreach (['image', 'audio', 'video'] as $field) {
        if (!array_key_exists($field, $input) || $input[$field] === null) {
            continue;
        }
        $val = $input[$field];
        if (is_string($val)) {
            if (!isStrictPrunaFileUrl($val)) {
                return "Invalid {$field} URL: upload media via api/pruna.php first.";
            }
        } elseif (is_array($val)) {
            foreach ($val as $item) {
                if (!isStrictPrunaFileUrl($item)) {
                    return "Invalid {$field} URL entry: upload media via api/pruna.php first.";
                }
            }
        } else {
            return "Invalid {$field} field type.";
        }
    }
    foreach (['first_frame_image', 'last_frame_image'] as $field) {
        if (!array_key_exists($field, $input) || $input[$field] === null) {
            continue;
        }
        if (!isStrictPrunaFileUrl($input[$field])) {
            return "Invalid {$field} URL: upload media via api/pruna.php first.";
        }
    }
    return null;
}

function sanitizeUploadFilename(string $rawName): string {
    $base = basename(str_replace('\\', '/', $rawName));
    $cleaned = preg_replace('/[^a-zA-Z0-9._-]/', '_', $base) ?? '';
    $cleaned = ltrim($cleaned, '.');
    $cleaned = substr($cleaned, 0, 80);
    if ($cleaned === '' || $cleaned === '.' || $cleaned === '..') {
        return 'media-upload.bin';
    }
    return $cleaned;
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

function assertPublicHttpUrl(string $rawUrl): string {
    $trimmed = trim($rawUrl);
    $parts = @parse_url($trimmed);
    if (!is_array($parts) || empty($parts['scheme']) || empty($parts['host'])) {
        throw new RuntimeException('Invalid redirect URL.');
    }
    $scheme = strtolower($parts['scheme']);
    if ($scheme !== 'http' && $scheme !== 'https') {
        throw new RuntimeException('Only http/https redirect URLs are allowed.');
    }
    $host = strtolower(trim($parts['host'], '[]'));
    $safeHost = preg_replace('/[^a-z0-9._:-]/i', '', $host) ?: 'redirect host';
    if ($host === '' || $host === 'localhost' || str_ends_with($host, '.localhost') || str_ends_with($host, '.local')) {
        throw new RuntimeException('Blocked private or local redirect host.');
    }
    if (filter_var($host, FILTER_VALIDATE_IP)) {
        if (isBlockedIp($host)) {
            throw new RuntimeException('Blocked private or loopback redirect IP.');
        }
        return $trimmed;
    }
    $ips = @gethostbynamel($host);
    if (!is_array($ips) || empty($ips)) {
        throw new RuntimeException("Unable to resolve redirect host \"{$safeHost}\".");
    }
    foreach ($ips as $ip) {
        if (isBlockedIp($ip)) {
            throw new RuntimeException("Redirect host \"{$safeHost}\" resolved to a private or blocked network.");
        }
    }
    return $trimmed;
}

function curlJsonRequest(string $method, string $url, array $headers, ?string $body = null, int $timeout = 30): array {
    if (!function_exists('curl_init')) {
        throw new RuntimeException('PHP cURL extension is required for Pruna API proxy.');
    }
    $ch = curl_init($url);
    $opts = [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_CONNECTTIMEOUT => 12,
        CURLOPT_TIMEOUT => $timeout,
        CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
    ];
    if ($body !== null) {
        $opts[CURLOPT_POSTFIELDS] = $body;
    }
    curl_setopt_array($ch, $opts);
    $raw = curl_exec($ch);
    $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $err = curl_error($ch);
    curl_close($ch);

    if ($raw === false) {
        throw new RuntimeException($err !== '' ? $err : 'Upstream request to api.pruna.ai failed.');
    }
    $decoded = json_decode((string)$raw, true);
    return [
        'status' => $code,
        'json' => is_array($decoded) ? $decoded : ['raw' => (string)$raw],
    ];
}

function shellQuoteForCurl(string $value): string {
    return "'" . str_replace("'", "'\\''", $value) . "'";
}

function isTruthyDebugFlag(mixed $val): bool {
    return $val === true || $val === 1 || $val === '1' || $val === 'true';
}

function buildPrunaDebugTrace(string $curl, int $status, int $latencyMs, mixed $response, ?string $note = null): array {
    $serialized = '';
    if ($response !== null) {
        $encoded = json_encode($response, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES);
        $serialized = is_string($encoded) ? $encoded : '';
        if (strlen($serialized) > 4000) {
            $serialized = substr($serialized, 0, 4000) . "\n... [truncated]";
        }
    }
    $trace = [
        'curl' => $curl,
        'status' => $status,
        'latencyMs' => $latencyMs,
        'response' => $serialized,
    ];
    if ($note !== null && $note !== '') {
        $trace['note'] = $note;
    }
    return $trace;
}

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

if ($method === 'GET') {
    $action = (string)($_GET['action'] ?? 'health');
    $debug = isTruthyDebugFlag($_GET['debug'] ?? null);

    if ($action === 'health') {
        $apiKey = getPrunaApiKey();
        if ($apiKey === '') {
            jsonResponse(200, [
                'ok' => false,
                'configured' => false,
                'error' => 'PRUNA_API_KEY is not configured on the server (.env or host environment).',
            ]);
        }
        $targetUrl = H3_PRUNA_BASE . '/v1/predictions/status/health-probe-check';
        $debugCurl = "curl -X GET " . shellQuoteForCurl($targetUrl) . " \\\n  -H 'apikey: \$PRUNA_API_KEY' \\\n  -H 'Accept: application/json'";
        $started = microtime(true);
        try {
            $resp = curlJsonRequest(
                'GET',
                $targetUrl,
                ['apikey: ' . $apiKey, 'Accept: application/json'],
                null,
                12
            );
            $latencyMs = (int)round((microtime(true) - $started) * 1000);
            $code = $resp['status'];
            $debugTrace = $debug ? buildPrunaDebugTrace($debugCurl, $code, $latencyMs, $resp['json']) : null;
            if ($debug) {
                error_log("[pruna/debug] GET health -> HTTP {$code} ({$latencyMs}ms)");
            }
            if ($code === 401 || $code === 403) {
                $out = [
                    'ok' => false,
                    'configured' => true,
                    'latencyMs' => $latencyMs,
                    'error' => "Pruna API rejected PRUNA_API_KEY (HTTP {$code}).",
                ];
                if ($debugTrace !== null) {
                    $out['_debug'] = $debugTrace;
                }
                jsonResponse(401, $out);
            }
            $out = [
                'ok' => $code > 0 && $code < 500,
                'configured' => true,
                'latencyMs' => $latencyMs,
                'status' => $code,
            ];
            if ($debugTrace !== null) {
                $out['_debug'] = $debugTrace;
            }
            jsonResponse(200, $out);
        } catch (Throwable $e) {
            $latencyMs = (int)round((microtime(true) - $started) * 1000);
            $out = [
                'ok' => false,
                'configured' => true,
                'error' => $e->getMessage(),
            ];
            if ($debug) {
                $out['_debug'] = buildPrunaDebugTrace($debugCurl, 0, $latencyMs, ['error' => $e->getMessage()]);
            }
            jsonResponse(502, $out);
        }
    }

    if ($action === 'status') {
        $apiKey = getPrunaApiKey();
        if ($apiKey === '') {
            jsonResponse(500, ['error' => 'PRUNA_API_KEY is not configured on the server.']);
        }
        $id = trim((string)($_GET['id'] ?? ''));
        if (!preg_match('/^[a-zA-Z0-9_-]{4,120}$/', $id)) {
            jsonResponse(400, ['error' => 'Invalid prediction ID.']);
        }
        $targetUrl = H3_PRUNA_BASE . '/v1/predictions/status/' . rawurlencode($id);
        $debugCurl = "curl -X GET " . shellQuoteForCurl($targetUrl) . " \\\n  -H 'apikey: \$PRUNA_API_KEY' \\\n  -H 'Accept: application/json'";
        $started = microtime(true);
        try {
            $resp = curlJsonRequest(
                'GET',
                $targetUrl,
                ['apikey: ' . $apiKey, 'Accept: application/json'],
                null,
                20
            );
            $latencyMs = (int)round((microtime(true) - $started) * 1000);
            $payload = $resp['json'];
            if ($debug) {
                $payload['_debug'] = buildPrunaDebugTrace($debugCurl, $resp['status'], $latencyMs, $resp['json']);
                error_log("[pruna/debug] GET /v1/predictions/status/{$id} -> HTTP {$resp['status']} ({$latencyMs}ms)");
            }
            jsonResponse($resp['status'] > 0 ? $resp['status'] : 502, $payload);
        } catch (Throwable $e) {
            $latencyMs = (int)round((microtime(true) - $started) * 1000);
            $out = ['error' => $e->getMessage()];
            if ($debug) {
                $out['_debug'] = buildPrunaDebugTrace($debugCurl, 0, $latencyMs, ['error' => $e->getMessage()]);
            }
            jsonResponse(502, $out);
        }
    }

    if ($action === 'delivery') {
        $apiKey = getPrunaApiKey();
        if ($apiKey === '') {
            jsonResponse(500, ['error' => 'PRUNA_API_KEY is not configured on the server.']);
        }
        $rawUrl = trim((string)($_GET['url'] ?? ''));
        $targetUrl = isStrictPrunaDeliveryUrl($rawUrl);
        if ($targetUrl === null) {
            jsonResponse(400, ['error' => 'Invalid Pruna delivery URL.']);
        }
        if (!function_exists('curl_init')) {
            jsonResponse(500, ['error' => 'PHP cURL extension is required.']);
        }

        $ch = curl_init($targetUrl);
        $reqHeaders = ['apikey: ' . $apiKey, 'Accept: video/*,*/*;q=0.5'];
        if (!empty($_SERVER['HTTP_RANGE'])) {
            $reqHeaders[] = 'Range: ' . $_SERVER['HTTP_RANGE'];
        }
        $respHeaders = [];
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_HTTPHEADER => $reqHeaders,
            CURLOPT_CONNECTTIMEOUT => 15,
            CURLOPT_TIMEOUT => 120,
            CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
            CURLOPT_HEADERFUNCTION => static function ($ch, string $line) use (&$respHeaders): int {
                $parts = explode(':', $line, 2);
                if (count($parts) === 2) {
                    $respHeaders[strtolower(trim($parts[0]))] = trim($parts[1]);
                }
                return strlen($line);
            },
        ]);
        $data = curl_exec($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $err = curl_error($ch);
        curl_close($ch);

        if ($data === false) {
            jsonResponse(502, ['error' => $err !== '' ? $err : 'Failed to fetch Pruna video delivery.']);
        }
        if ($code >= 300 && $code < 400 && !empty($respHeaders['location'])) {
            // Re-fetch redirected CDN asset WITHOUT Pruna apikey header and with SSRF check
            try {
                $loc = assertPublicHttpUrl((string)$respHeaders['location']);
            } catch (Throwable $e) {
                jsonResponse(400, ['error' => $e->getMessage()]);
            }
            $ch2 = curl_init($loc);
            $cdnHeaders = ['Accept: video/*,*/*;q=0.5'];
            if (!empty($_SERVER['HTTP_RANGE'])) {
                $cdnHeaders[] = 'Range: ' . $_SERVER['HTTP_RANGE'];
            }
            $respHeaders = [];
            curl_setopt_array($ch2, [
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_FOLLOWLOCATION => false,
                CURLOPT_HTTPHEADER => $cdnHeaders,
                CURLOPT_CONNECTTIMEOUT => 15,
                CURLOPT_TIMEOUT => 120,
                CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
                CURLOPT_HEADERFUNCTION => static function ($ch, string $line) use (&$respHeaders): int {
                    $parts = explode(':', $line, 2);
                    if (count($parts) === 2) {
                        $respHeaders[strtolower(trim($parts[0]))] = trim($parts[1]);
                    }
                    return strlen($line);
                },
            ]);
            $data = curl_exec($ch2);
            $code = (int)curl_getinfo($ch2, CURLINFO_HTTP_CODE);
            curl_close($ch2);
            if ($data === false) {
                jsonResponse(502, ['error' => 'Failed to fetch redirected video stream.']);
            }
        }

        if (strlen((string)$data) > H3_PRUNA_MAX_VIDEO_BYTES) {
            jsonResponse(413, ['error' => 'Video exceeds size limit.']);
        }

        http_response_code($code > 0 ? $code : 200);
        header('Content-Type: ' . ($respHeaders['content-type'] ?? 'video/mp4'));
        if (!empty($respHeaders['content-length'])) {
            header('Content-Length: ' . $respHeaders['content-length']);
        } else {
            header('Content-Length: ' . strlen((string)$data));
        }
        if (!empty($respHeaders['content-range'])) {
            header('Content-Range: ' . $respHeaders['content-range']);
        }
        if (!empty($respHeaders['accept-ranges'])) {
            header('Accept-Ranges: ' . $respHeaders['accept-ranges']);
        }
        header('Cache-Control: no-store');
        echo $data;
        exit;
    }

    jsonResponse(400, ['error' => 'Unknown GET action.']);
}

if ($method === 'POST') {
    $apiKey = getPrunaApiKey();
    if ($apiKey === '') {
        jsonResponse(500, ['error' => 'PRUNA_API_KEY is not configured on the server.']);
    }

    $contentLength = (int)($_SERVER['CONTENT_LENGTH'] ?? 0);
    $rawBody = file_get_contents('php://input');
    if ((!is_string($rawBody) || $rawBody === '') && $contentLength > 0) {
        $postMax = (string)ini_get('post_max_size');
        jsonResponse(413, [
            'error' => "Upload body was rejected or truncated by PHP post_max_size ({$postMax}). Compress the file or increase post_max_size (e.g. 64M).",
        ]);
    }
    $body = is_string($rawBody) && $rawBody !== '' ? json_decode($rawBody, true) : [];
    if (!is_array($body)) {
        jsonResponse(400, ['error' => 'Invalid JSON request body.']);
    }
    $action = (string)($body['action'] ?? '');

    $canonicalizeMime = static function (string $raw): string {
        $clean = strtolower(trim(explode(';', $raw, 2)[0]));
        if (in_array($clean, ['audio/x-wav', 'audio/wave', 'audio/vnd.wave', 'audio/x-pn-wav'], true)) {
            return 'audio/wav';
        }
        if (in_array($clean, ['audio/mp3', 'audio/x-mp3', 'audio/x-mpeg'], true)) {
            return 'audio/mpeg';
        }
        if (in_array($clean, ['audio/x-m4a', 'audio/m4a'], true)) {
            return 'audio/mp4';
        }
        if ($clean === 'audio/x-flac') {
            return 'audio/flac';
        }
        if ($clean === 'audio/x-aac') {
            return 'audio/aac';
        }
        return $clean;
    };

    $resolveUploadMime = static function (string $rawMime, mixed $bodyType, string $filename) use ($canonicalizeMime): string {
        $cleanRaw = $canonicalizeMime($rawMime);
        if (
            str_starts_with($cleanRaw, 'image/') ||
            str_starts_with($cleanRaw, 'audio/') ||
            $cleanRaw === 'video/mp4' ||
            $cleanRaw === 'video/webm'
        ) {
            return $cleanRaw;
        }
        $cleanBody = is_string($bodyType) ? $canonicalizeMime($bodyType) : '';
        if (
            str_starts_with($cleanBody, 'image/') ||
            str_starts_with($cleanBody, 'audio/') ||
            $cleanBody === 'video/mp4' ||
            $cleanBody === 'video/webm'
        ) {
            return $cleanBody;
        }
        $extMap = [
            'png' => 'image/png',
            'jpg' => 'image/jpeg',
            'jpeg' => 'image/jpeg',
            'webp' => 'image/webp',
            'gif' => 'image/gif',
            'bmp' => 'image/bmp',
            'avif' => 'image/avif',
            'wav' => 'audio/wav',
            'mp3' => 'audio/mpeg',
            'm4a' => 'audio/mp4',
            'aac' => 'audio/aac',
            'ogg' => 'audio/ogg',
            'opus' => 'audio/ogg',
            'flac' => 'audio/flac',
            'mp4' => 'video/mp4',
            'webm' => 'video/webm',
        ];
        $ext = strtolower(pathinfo($filename, PATHINFO_EXTENSION));
        return $extMap[$ext] ?? $cleanRaw;
    };

    $extractPrunaError = static function (array $json, string $fallback): string {
        if (is_string($json['error'] ?? null) && trim($json['error']) !== '') {
            return trim($json['error']);
        }
        if (is_array($json['error'] ?? null) && is_string($json['error']['message'] ?? null)) {
            $m = trim($json['error']['message']);
            if ($m !== '') {
                return $m;
            }
        }
        if (is_string($json['message'] ?? null) && trim($json['message']) !== '') {
            return trim($json['message']);
        }
        if (is_string($json['detail'] ?? null) && trim($json['detail']) !== '') {
            return trim($json['detail']);
        }
        if (is_array($json['detail'] ?? null) && !empty($json['detail'])) {
            $parts = [];
            foreach ($json['detail'] as $item) {
                if (is_string($item)) {
                    $parts[] = $item;
                } elseif (is_array($item)) {
                    $loc = is_array($item['loc'] ?? null) ? implode('.', $item['loc']) : '';
                    $msg = is_string($item['msg'] ?? null) ? $item['msg'] : json_encode($item);
                    $parts[] = $loc !== '' ? "{$loc}: {$msg}" : (string)$msg;
                }
            }
            if (!empty($parts)) {
                return implode('; ', $parts);
            }
        }
        if (is_string($json['raw'] ?? null) && trim($json['raw']) !== '') {
            return substr(trim($json['raw']), 0, 300);
        }
        return $fallback;
    };

    if ($action === 'files') {
        $dataUrl = trim((string)($body['dataUrl'] ?? ''));
        $fileName = sanitizeUploadFilename((string)($body['name'] ?? 'media-upload.bin'));
        if (!preg_match('/^data:([a-zA-Z0-9.+\/-]*)(?:;[^,]*)?;base64,([A-Za-z0-9+\/=\s]+)$/i', $dataUrl, $m)) {
            jsonResponse(400, ['error' => 'Invalid base64 media payload.']);
        }
        $mime = $resolveUploadMime($m[1], $body['type'] ?? null, $fileName);
        if (
            !str_starts_with($mime, 'image/') &&
            !str_starts_with($mime, 'audio/') &&
            $mime !== 'video/mp4' &&
            $mime !== 'video/webm'
        ) {
            jsonResponse(415, ['error' => 'Unsupported media type for Pruna upload: ' . ($mime !== '' ? $mime : 'unknown')]);
        }
        $binary = base64_decode(preg_replace('/\s+/', '', $m[2]) ?? '', true);
        if ($binary === false || strlen($binary) === 0) {
            jsonResponse(400, ['error' => 'Media file payload is empty or invalid base64.']);
        }
        if (str_starts_with($mime, 'image/') && strlen($binary) > 20971520) {
            jsonResponse(413, ['error' => 'Image exceeds Pruna’s 20 MB per-image upload limit.']);
        }
        if (strlen($binary) > H3_PRUNA_MAX_UPLOAD_BYTES) {
            jsonResponse(413, ['error' => 'Media file exceeds the 45 MB upload limit.']);
        }

        if (!function_exists('curl_init')) {
            jsonResponse(500, ['error' => 'PHP cURL extension is required.']);
        }

        $tmpFile = tempnam(sys_get_temp_dir(), 'h3p_');
        if ($tmpFile === false) {
            jsonResponse(500, ['error' => 'Unable to allocate temporary upload file.']);
        }
        file_put_contents($tmpFile, $binary);

        $debug = isTruthyDebugFlag($body['debug'] ?? null);
        $originalMime = trim($m[1]) !== '' ? strtolower(trim($m[1])) : 'unspecified';
        $debugCurl = "curl -X POST " . shellQuoteForCurl(H3_PRUNA_BASE . '/v1/files') . " \\\n  -H 'apikey: \$PRUNA_API_KEY' \\\n  -F " . shellQuoteForCurl("content=@{$fileName};type={$mime}");
        $debugNote = 'size=' . strlen($binary) . " bytes, sentMime={$mime}, dataUrlMime={$originalMime}";
        $started = microtime(true);

        try {
            $ch = curl_init(H3_PRUNA_BASE . '/v1/files');
            $cfile = new CURLFile($tmpFile, $mime, $fileName);
            curl_setopt_array($ch, [
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_POST => true,
                CURLOPT_HTTPHEADER => ['apikey: ' . $apiKey],
                CURLOPT_POSTFIELDS => ['content' => $cfile],
                CURLOPT_CONNECTTIMEOUT => 15,
                CURLOPT_TIMEOUT => 90,
                CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
            ]);
            $raw = curl_exec($ch);
            $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
            $err = curl_error($ch);
            curl_close($ch);
            $latencyMs = (int)round((microtime(true) - $started) * 1000);

            if ($raw === false) {
                throw new RuntimeException($err !== '' ? $err : 'Pruna file upload failed.');
            }
            $json = json_decode((string)$raw, true);
            if (!is_array($json)) {
                $json = ['raw' => (string)$raw];
            }
            $debugTrace = $debug ? buildPrunaDebugTrace($debugCurl, $code, $latencyMs, $json, $debugNote) : null;
            if ($debug) {
                error_log("[pruna/debug] POST /v1/files ({$fileName}, {$mime}, " . strlen($binary) . "B) -> HTTP {$code} ({$latencyMs}ms)");
            }
            if ($code < 200 || $code >= 300) {
                $msg = $extractPrunaError($json, "Pruna file upload failed (HTTP {$code}).");
                $out = array_merge($json, ['error' => $msg]);
                if ($debugTrace !== null) {
                    $out['_debug'] = $debugTrace;
                }
                jsonResponse($code > 0 ? $code : 502, $out);
            }
            $urls = is_array($json['urls'] ?? null) ? $json['urls'] : [];
            $fileId = is_string($json['id'] ?? null) ? $json['id'] : '';
            $fileUrl =
                (is_string($urls['get'] ?? null) && $urls['get'] !== '' ? $urls['get'] : '') ?:
                (is_string($json['url'] ?? null) && $json['url'] !== '' ? $json['url'] : '') ?:
                ($fileId !== '' ? H3_PRUNA_BASE . '/v1/files/' . $fileId : '');
            if ($fileUrl === '' || !isStrictPrunaFileUrl($fileUrl)) {
                $out = ['error' => 'Pruna /v1/files response did not include a valid file URL.'];
                if ($debugTrace !== null) {
                    $out['_debug'] = $debugTrace;
                }
                jsonResponse(502, $out);
            }
            error_log("[pruna/files] uploaded {$mime} (" . strlen($binary) . ' B) -> ' . ($fileId !== '' ? $fileId : 'ok'));
            $out = ['id' => $fileId, 'url' => $fileUrl, 'raw' => $json];
            if ($debugTrace !== null) {
                $out['_debug'] = $debugTrace;
            }
            jsonResponse(200, $out);
        } catch (Throwable $e) {
            $latencyMs = (int)round((microtime(true) - $started) * 1000);
            $out = ['error' => $e->getMessage()];
            if ($debug) {
                $out['_debug'] = buildPrunaDebugTrace($debugCurl, 0, $latencyMs, ['error' => $e->getMessage()], $debugNote);
            }
            jsonResponse(502, $out);
        } finally {
            @unlink($tmpFile);
        }
    }

    if ($action === 'predictions') {
        $debug = isTruthyDebugFlag($body['debug'] ?? null);
        $model = trim((string)($body['model'] ?? ''));
        $input = $body['input'] ?? null;
        if (!in_array($model, H3_PRUNA_ALLOWED_MODELS, true)) {
            jsonResponse(400, ['error' => "Unsupported Pruna model \"{$model}\"."]);
        }
        if (!is_array($input) || !is_string($input['prompt'] ?? null) || trim($input['prompt']) === '') {
            jsonResponse(400, ['error' => 'Prediction prompt is required.']);
        }
        $urlErr = validatePrunaInputMediaUrls($input);
        if ($urlErr !== null) {
            jsonResponse(400, ['error' => $urlErr]);
        }
        $imgCount = is_array($input['image'] ?? null) ? count($input['image']) : (!empty($input['image']) ? 1 : 0);
        $audCount = is_array($input['audio'] ?? null) ? count($input['audio']) : (!empty($input['audio']) ? 1 : 0);
        $kfCount = (!empty($input['first_frame_image']) ? 1 : 0) + (!empty($input['last_frame_image']) ? 1 : 0);
        $upsampler = (string)($input['prompt_upsampler'] ?? 'default');
        error_log("[pruna/predictions] model={$model} keys=" . implode(',', array_keys($input)) . " images={$imgCount} keyframes={$kfCount} audios={$audCount} upsampler={$upsampler}");
        $prettyPayload = json_encode(['input' => $input], JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES) ?: '{}';
        $debugCurl = "curl -X POST " . shellQuoteForCurl(H3_PRUNA_BASE . '/v1/predictions') . " \\\n  -H 'apikey: \$PRUNA_API_KEY' \\\n  -H " . shellQuoteForCurl("Model: {$model}") . " \\\n  -H 'Content-Type: application/json' \\\n  -H 'Accept: application/json' \\\n  -d " . shellQuoteForCurl($prettyPayload);
        $debugNote = "model={$model}, images={$imgCount}, keyframes={$kfCount}, audios={$audCount}, upsampler={$upsampler}";
        if ($debug) {
            error_log("[pruna/debug] DRY RUN POST /v1/predictions ({$model}) — request NOT sent");
            jsonResponse(200, [
                'dryRun' => true,
                'status' => 'dry_run',
                'model' => $model,
                'message' => 'Debug mode enabled — prediction request was NOT sent to Pruna AI.',
                '_debug' => buildPrunaDebugTrace(
                    $debugCurl,
                    0,
                    0,
                    [
                        'dryRun' => true,
                        'message' => 'Debug mode enabled — prediction request was NOT sent to Pruna AI.',
                    ],
                    "DRY RUN (NOT SENT) · {$debugNote}"
                ),
            ]);
        }
        $started = microtime(true);
        try {
            $resp = curlJsonRequest(
                'POST',
                H3_PRUNA_BASE . '/v1/predictions',
                [
                    'apikey: ' . $apiKey,
                    'Model: ' . $model,
                    'Content-Type: application/json',
                    'Accept: application/json',
                ],
                json_encode(['input' => $input], JSON_UNESCAPED_SLASHES),
                30
            );
            $latencyMs = (int)round((microtime(true) - $started) * 1000);
            $code = $resp['status'] > 0 ? $resp['status'] : 502;
            $payload = $resp['json'];
            if ($debug) {
                $payload['_debug'] = buildPrunaDebugTrace($debugCurl, $code, $latencyMs, $resp['json'], $debugNote);
                error_log("[pruna/debug] POST /v1/predictions ({$model}) -> HTTP {$code} ({$latencyMs}ms)");
            }
            if ($code >= 400) {
                $payload['error'] = $extractPrunaError(
                    $payload,
                    "Pruna prediction request failed (HTTP {$code})."
                );
            }
            jsonResponse($code, $payload);
        } catch (Throwable $e) {
            $latencyMs = (int)round((microtime(true) - $started) * 1000);
            $out = ['error' => $e->getMessage()];
            if ($debug) {
                $out['_debug'] = buildPrunaDebugTrace($debugCurl, 0, $latencyMs, ['error' => $e->getMessage()], $debugNote);
            }
            jsonResponse(502, $out);
        }
    }

    jsonResponse(400, ['error' => 'Unknown POST action.']);
}

jsonResponse(405, ['error' => 'Method not allowed.']);
