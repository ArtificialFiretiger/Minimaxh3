<?php
declare(strict_types=1);

$videosDir = __DIR__;
$thumbsDir = $videosDir . '/thumbs';
$metaDir = $videosDir . '/meta';

$scheme = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
    || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https')
    ? 'https'
    : 'http';
$host = $_SERVER['HTTP_HOST'] ?? 'localhost';
$dirPath = rtrim(str_replace('\\', '/', dirname($_SERVER['SCRIPT_NAME'] ?? '/videos/index.php')), '/');
$appBasePath = preg_replace('#/videos$#', '', $dirPath) ?? '';

function h(string $value): string {
    return htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

function formatBytes(int $bytes): string {
    if ($bytes < 1024) {
        return $bytes . ' B';
    }
    if ($bytes < 1048576) {
        return number_format($bytes / 1024, 0) . ' KB';
    }
    return number_format($bytes / 1048576, 1) . ' MB';
}

$videos = [];
$entries = @scandir($videosDir);
if (is_array($entries)) {
    foreach ($entries as $entry) {
        if ($entry === '.' || $entry === '..') {
            continue;
        }
        if (!preg_match('/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}\.(mp4|webm|mov)$/i', $entry)) {
            continue;
        }
        $fullPath = $videosDir . '/' . $entry;
        if (!is_file($fullPath)) {
            continue;
        }
        $stem = pathinfo($entry, PATHINFO_FILENAME);
        $thumbRel = null;
        foreach (['jpg', 'jpeg', 'png', 'webp'] as $ext) {
            if (is_file($thumbsDir . '/' . $stem . '.' . $ext)) {
                $thumbRel = 'thumbs/' . rawurlencode($stem . '.' . $ext);
                break;
            }
        }
        $prompt = '';
        $metaPath = $metaDir . '/' . $stem . '.json';
        if (is_file($metaPath)) {
            $meta = json_decode((string)@file_get_contents($metaPath), true);
            if (is_array($meta) && is_string($meta['prompt'] ?? null)) {
                $prompt = $meta['prompt'];
            }
        }
        $mtime = @filemtime($fullPath) ?: time();
        $relUrl = rawurlencode($entry);
        $absUrl = $scheme . '://' . $host . $dirPath . '/' . $relUrl;
        $videos[] = [
            'name' => $entry,
            'relUrl' => $relUrl,
            'absUrl' => $absUrl,
            'thumbRel' => $thumbRel,
            'size' => @filesize($fullPath) ?: 0,
            'mtime' => $mtime,
            'prompt' => $prompt,
        ];
    }
}

usort($videos, static fn(array $a, array $b): int => $b['mtime'] <=> $a['mtime']);
?><!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Videos Archive — H3 Studio</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #0B0D10;
      --surface: #12151B;
      --surface-2: #0E1116;
      --border: #222732;
      --border-strong: #313847;
      --text: #F1F3F7;
      --muted: #9BA3B4;
      --dim: #6E7789;
      --accent: #E59F3D;
      --accent-hover: #F0AF52;
      --ok: #86EFAC;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    .wrap {
      max-width: 1400px;
      margin: 0 auto;
      padding: 24px 20px 56px;
    }
    .header {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-end;
      justify-content: space-between;
      gap: 16px;
      padding-bottom: 18px;
      border-bottom: 1px solid var(--border);
      margin-bottom: 20px;
    }
    h1 {
      margin: 0;
      font-size: 24px;
      font-weight: 650;
      letter-spacing: -0.02em;
    }
    .sub {
      margin: 6px 0 0;
      font-size: 13px;
      color: var(--muted);
    }
    .toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
    }
    .search {
      height: 36px;
      width: 260px;
      max-width: 100%;
      border-radius: 6px;
      border: 1px solid var(--border-strong);
      background: var(--surface);
      color: var(--text);
      padding: 0 12px;
      font-size: 13px;
    }
    .search:focus {
      outline: none;
      border-color: var(--accent);
    }
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      height: 36px;
      padding: 0 13px;
      border-radius: 6px;
      border: 1px solid var(--border-strong);
      background: var(--surface);
      color: var(--text);
      font-size: 12px;
      font-weight: 600;
      text-decoration: none;
      cursor: pointer;
      white-space: nowrap;
    }
    .btn:hover { border-color: #475066; background: #171B23; }
    .btn-accent {
      background: var(--accent);
      border-color: var(--accent);
      color: #0B0D10;
    }
    .btn-accent:hover { background: var(--accent-hover); border-color: var(--accent-hover); }
    .btn-sm { height: 32px; padding: 0 10px; font-size: 12px; }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
      gap: 16px;
    }
    .card {
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      border: 1px solid var(--border);
      background: var(--surface);
      border-radius: 8px;
      overflow: hidden;
    }
    .thumb-box {
      position: relative;
      aspect-ratio: 16 / 9;
      background: #07080A;
      border-bottom: 1px solid var(--border);
      overflow: hidden;
      cursor: pointer;
    }
    .thumb-box img,
    .thumb-box video {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .play-badge {
      position: absolute;
      right: 10px;
      bottom: 10px;
      background: rgba(11, 13, 16, 0.85);
      border: 1px solid var(--border-strong);
      color: var(--text);
      border-radius: 4px;
      padding: 4px 8px;
      font-size: 11px;
      font-weight: 600;
    }
    .body { padding: 14px; }
    .name {
      margin: 0;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      color: var(--text);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .prompt {
      margin: 6px 0 0;
      font-size: 12px;
      line-height: 1.45;
      color: var(--muted);
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .meta {
      margin: 8px 0 0;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      color: var(--dim);
    }
    .actions {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 10px 14px;
      border-top: 1px solid var(--border);
      background: var(--surface-2);
    }
    .empty {
      border: 1px solid var(--border);
      background: var(--surface);
      border-radius: 8px;
      padding: 56px 24px;
      text-align: center;
      color: var(--muted);
    }
    .modal {
      position: fixed;
      inset: 0;
      background: rgba(7, 8, 10, 0.85);
      display: none;
      align-items: center;
      justify-content: center;
      padding: 20px;
      z-index: 50;
    }
    .modal.open { display: flex; }
    .modal-inner {
      width: 100%;
      max-width: 920px;
      background: var(--surface);
      border: 1px solid var(--border-strong);
      border-radius: 8px;
      overflow: hidden;
    }
    .modal-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 12px 16px;
      border-bottom: 1px solid var(--border);
    }
    .modal video {
      width: 100%;
      max-height: 72vh;
      background: #000;
      display: block;
    }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="header">
      <div>
        <h1>Server Videos Folder</h1>
        <p class="sub"><?= count($videos) ?> saved video<?= count($videos) === 1 ? '' : 's' ?> in <code>/videos</code></p>
      </div>
      <div class="toolbar">
        <input id="filterInput" class="search" type="search" placeholder="Filter by filename or prompt..." />
        <a class="btn" href="<?= h($appBasePath !== '' ? $appBasePath . '/' : '../') ?>">Open H3 Studio</a>
      </div>
    </div>

    <?php if (count($videos) === 0): ?>
      <div class="empty">
        <p>No videos have been pulled into <code>/videos</code> yet.</p>
      </div>
    <?php else: ?>
      <div id="videoGrid" class="grid">
        <?php foreach ($videos as $v): ?>
          <article class="card" data-search="<?= h(strtolower($v['name'] . ' ' . $v['prompt'])) ?>">
            <div>
              <div
                class="thumb-box js-play"
                data-url="<?= h($v['relUrl']) ?>"
                data-name="<?= h($v['name']) ?>"
              >
                <?php if ($v['thumbRel'] !== null): ?>
                  <img src="<?= h($v['thumbRel']) ?>" alt="<?= h($v['name']) ?>" loading="lazy" />
                <?php else: ?>
                  <video
                    src="<?= h($v['relUrl']) ?>#t=0.2"
                    muted
                    playsinline
                    preload="metadata"
                    class="js-auto-thumb"
                    data-video-name="<?= h($v['name']) ?>"
                  ></video>
                <?php endif; ?>
                <span class="play-badge">Play</span>
              </div>
              <div class="body">
                <p class="name" title="<?= h($v['name']) ?>"><?= h($v['name']) ?></p>
                <?php if ($v['prompt'] !== ''): ?>
                  <p class="prompt"><?= h($v['prompt']) ?></p>
                <?php endif; ?>
                <p class="meta"><?= h(formatBytes((int)$v['size'])) ?> · <?= h(date('Y-m-d H:i', (int)$v['mtime'])) ?></p>
              </div>
            </div>
            <div class="actions">
              <button
                type="button"
                class="btn btn-sm btn-accent js-copy"
                data-url="<?= h($v['absUrl']) ?>"
              >Copy URL</button>
              <a class="btn btn-sm" href="<?= h($v['relUrl']) ?>" download="<?= h($v['name']) ?>">Download</a>
            </div>
          </article>
        <?php endforeach; ?>
      </div>
    <?php endif; ?>
  </div>

  <div id="playerModal" class="modal" role="dialog" aria-modal="true">
    <div class="modal-inner">
      <div class="modal-top">
        <span id="modalTitle" class="name"></span>
        <button id="closeModal" type="button" class="btn btn-sm">Close</button>
      </div>
      <video id="modalVideo" controls autoplay playsinline></video>
    </div>
  </div>

  <script>
    (function () {
      const filterInput = document.getElementById('filterInput');
      const cards = Array.from(document.querySelectorAll('#videoGrid .card'));
      if (filterInput) {
        filterInput.addEventListener('input', function () {
          const q = filterInput.value.trim().toLowerCase();
          cards.forEach(function (card) {
            const hay = card.getAttribute('data-search') || '';
            card.style.display = !q || hay.includes(q) ? '' : 'none';
          });
        });
      }

      document.querySelectorAll('.js-copy').forEach(function (btn) {
        btn.addEventListener('click', async function () {
          const url = btn.getAttribute('data-url') || '';
          try {
            await navigator.clipboard.writeText(url);
            const orig = btn.textContent;
            btn.textContent = 'Copied!';
            setTimeout(function () { btn.textContent = orig; }, 1600);
          } catch (e) {
            window.prompt('Copy video URL:', url);
          }
        });
      });

      const modal = document.getElementById('playerModal');
      const modalVideo = document.getElementById('modalVideo');
      const modalTitle = document.getElementById('modalTitle');
      const closeModal = document.getElementById('closeModal');

      function hideModal() {
        modal.classList.remove('open');
        modalVideo.pause();
        modalVideo.removeAttribute('src');
        modalVideo.load();
      }

      document.querySelectorAll('.js-play').forEach(function (box) {
        box.addEventListener('click', function () {
          const url = box.getAttribute('data-url') || '';
          const name = box.getAttribute('data-name') || '';
          modalTitle.textContent = name;
          modalVideo.src = url;
          modal.classList.add('open');
        });
      });

      closeModal.addEventListener('click', hideModal);
      modal.addEventListener('click', function (e) {
        if (e.target === modal) hideModal();
      });

      // Lazily capture & persist JPEG thumbnails for videos missing one
      document.querySelectorAll('.js-auto-thumb').forEach(function (vid) {
        vid.addEventListener('loadeddata', function () {
          if (!vid.videoWidth || !vid.videoHeight) return;
          try {
            const canvas = document.createElement('canvas');
            const scale = Math.min(1, 640 / vid.videoWidth);
            canvas.width = Math.max(1, Math.round(vid.videoWidth * scale));
            canvas.height = Math.max(1, Math.round(vid.videoHeight * scale));
            const ctx = canvas.getContext('2d');
            if (!ctx) return;
            ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
            const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
            const videoName = vid.getAttribute('data-video-name');
            if (!videoName || !dataUrl.startsWith('data:image/jpeg')) return;
            fetch('../api/videos.php', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'thumbnail', name: videoName, thumbnailDataUrl: dataUrl })
            }).catch(function () {});
          } catch (e) {}
        }, { once: true });
      });
    })();
  </script>
</body>
</html>
