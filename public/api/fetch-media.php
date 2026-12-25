<?php
declare(strict_types=1);

header('Cache-Control: no-store');

const H3_FETCH_MAX_IMAGE = 20971520;  // 20 MB
const H3_FETCH_MAX_AUDIO = 31457280;  // 30 MB
const H3_FETCH_MAX_VIDEO = 104857600; // 100 MB
const H3_FETCH_MAX_REDIRECTS = 3;

function sendJsonError(int $status, string $message): void {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(['error' => $message], JSON_UNESCAPED_SLASHES);
    exit;
}

function isBlockedFetchIp(string $ip): bool {
    $lower = strtolower($ip);
    if (str_starts_with($lower, '::ffff:')) {
        $mapped = substr($lower, 7);
        if (filter_var($mapped, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) {
            return isBlockedFetchIp($mapped);
        }
        $packed = @inet_pton($ip);
        if (is_string($packed) && strlen($packed) === 16) {
            $ipv4 = @inet_ntop(substr($packed, 12, 4));
            if (is_string($ipv4) && filter_var($ipv4, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) {
                return isBlockedFetchIp($ipv4);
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

function assertPublicFetchUrl(string $rawUrl, bool $isRedirect = false): string {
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
    if ($host === '' || $host === 'localhost' || str_ends_with($host, '.localhost') || str_ends_with($host, '.local')) {
        throw new RuntimeException('Local or private hostnames are not allowed.');
    }
    if (filter_var($host, FILTER_VALIDATE_IP)) {
        if (isBlockedFetchIp($host)) {
            throw new RuntimeException('Private or loopback IP addresses are not allowed.');
        }
        return $trimmed;
    }
    $ips = @gethostbynamel($host);
    if (!is_array($ips) || empty($ips)) {
        throw new RuntimeException("Could not resolve host \"{$safeHost}\".");
    }
    foreach ($ips as $ip) {
        if (isBlockedFetchIp($ip)) {
            $label = $isRedirect ? 'Redirect address' : 'Resolved address';
            throw new RuntimeException("{$label} for \"{$safeHost}\" points to a private or blocked network.");
        }
    }
    return $trimmed;
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    sendJsonError(405, 'Method not allowed.');
}

$rawBody = file_get_contents('php://input');
$body = is_string($rawBody) && $rawBody !== '' ? json_decode($rawBody, true) : [];
if (!is_array($body)) {
    sendJsonError(400, 'Invalid JSON payload.');
}

$rawUrl = trim((string)($body['url'] ?? ''));
$kind = (string)($body['kind'] ?? '');
if ($rawUrl === '' || !in_array($kind, ['image', 'audio', 'video'], true)) {
    sendJsonError(400, 'Provide a valid url and kind ("image", "audio", or "video").');
}

$maxBytes = $kind === 'image' ? H3_FETCH_MAX_IMAGE : ($kind === 'audio' ? H3_FETCH_MAX_AUDIO : H3_FETCH_MAX_VIDEO);

try {
    $currentUrl = assertPublicFetchUrl($rawUrl);
    if (!function_exists('curl_init')) {
        sendJsonError(500, 'PHP cURL extension is required for remote URL fetching.');
    }

    $data = '';
    $headers = [];
    $code = 0;

    for ($hop = 0; $hop <= H3_FETCH_MAX_REDIRECTS; $hop++) {
        $headers = [];
        $aborted = false;
        $ch = curl_init($currentUrl);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
            CURLOPT_REDIR_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
            CURLOPT_CONNECTTIMEOUT => 12,
            CURLOPT_TIMEOUT => $kind === 'video' ? 90 : 20,
            CURLOPT_USERAGENT => 'H3-Studio-MediaFetcher/1.0',
            CURLOPT_NOPROGRESS => false,
            CURLOPT_PROGRESSFUNCTION => static function ($res, $dlTotal, $dlNow) use ($maxBytes, &$aborted): int {
                if ($dlTotal > $maxBytes || $dlNow > $maxBytes) {
                    $aborted = true;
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
        $result = curl_exec($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $err = curl_error($ch);
        curl_close($ch);

        if ($aborted) {
            sendJsonError(400, 'File exceeds size limit.');
        }
        if ($code >= 300 && $code < 400 && !empty($headers['location'])) {
            if ($hop === H3_FETCH_MAX_REDIRECTS) {
                sendJsonError(400, 'Too many redirects while fetching media URL.');
            }
            $loc = $headers['location'];
            if (!preg_match('/^https?:\/\//i', $loc)) {
                $p = parse_url($currentUrl);
                $origin = ($p['scheme'] ?? 'https') . '://' . ($p['host'] ?? '') . (isset($p['port']) ? ':' . $p['port'] : '');
                $loc = str_starts_with($loc, '/') ? $origin . $loc : $origin . '/' . ltrim($loc, '/');
            }
            $currentUrl = assertPublicFetchUrl($loc, true);
            continue;
        }
        if ($result === false) {
            sendJsonError(502, $err !== '' ? $err : 'Failed to fetch remote media.');
        }
        $data = (string)$result;
        break;
    }

    if ($code < 200 || $code >= 300) {
        sendJsonError(502, "Remote server returned HTTP {$code}.");
    }
    if (strlen($data) === 0) {
        sendJsonError(502, 'Remote server returned an empty file.');
    }

    $contentType = strtolower(trim(explode(';', (string)($headers['content-type'] ?? ''))[0]));
    $ext = strtolower(pathinfo((string)(parse_url($currentUrl, PHP_URL_PATH) ?? ''), PATHINFO_EXTENSION));
    $resolvedMime = null;

    if ($kind === 'image') {
        $map = ['png' => 'image/png', 'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'webp' => 'image/webp', 'gif' => 'image/gif', 'bmp' => 'image/bmp', 'avif' => 'image/avif'];
        if (str_starts_with($contentType, 'image/')) {
            $resolvedMime = $contentType;
        } elseif (($contentType === '' || str_contains($contentType, 'octet-stream')) && isset($map[$ext])) {
            $resolvedMime = $map[$ext];
        }
    } elseif ($kind === 'audio') {
        $map = ['wav' => 'audio/wav', 'mp3' => 'audio/mpeg', 'm4a' => 'audio/mp4', 'ogg' => 'audio/ogg', 'opus' => 'audio/ogg', 'flac' => 'audio/flac', 'aac' => 'audio/aac', 'webm' => 'audio/webm'];
        if (str_starts_with($contentType, 'audio/') || $contentType === 'video/webm' || $contentType === 'video/mp4') {
            $resolvedMime = $contentType === 'video/mp4' ? 'audio/mp4' : $contentType;
        } elseif (($contentType === '' || str_contains($contentType, 'octet-stream')) && isset($map[$ext])) {
            $resolvedMime = $map[$ext];
        }
    } else {
        $map = ['mp4' => 'video/mp4', 'webm' => 'video/webm', 'mov' => 'video/quicktime'];
        if (str_starts_with($contentType, 'video/') || $contentType === 'application/mp4') {
            $resolvedMime = $contentType === 'application/mp4' ? 'video/mp4' : $contentType;
        } elseif (($contentType === '' || str_contains($contentType, 'octet-stream')) && isset($map[$ext])) {
            $resolvedMime = $map[$ext];
        } elseif (strlen($data) >= 12 && substr($data, 4, 4) === 'ftyp') {
            $resolvedMime = substr($data, 8, 4) === 'qt  ' ? 'video/quicktime' : 'video/mp4';
        } elseif (strlen($data) >= 4 && $data[0] === "\x1a" && $data[1] === "\x45" && $data[2] === "\xdf" && $data[3] === "\xa3") {
            $resolvedMime = 'video/webm';
        }
    }

    if ($resolvedMime === null) {
        sendJsonError(415, "URL did not return a supported {$kind} file.");
    }

    $base = basename((string)(parse_url($currentUrl, PHP_URL_PATH) ?? ''));
    $safeName = preg_replace('/[^a-zA-Z0-9._-]/', '_', $base) ?: ('remote-' . $kind);
    header('Content-Type: ' . $resolvedMime);
    header('Content-Length: ' . strlen($data));
    header('X-Media-Filename: ' . substr($safeName, 0, 80));
    echo $data;
} catch (Throwable $e) {
    sendJsonError(400, $e->getMessage());
}
