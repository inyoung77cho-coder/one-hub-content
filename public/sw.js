// public/sw.js — ONE-HUB PWA Service Worker

// [V1] 배포마다 갱신 → 구 SW 강제 교체 트리거. 설정 화면에도 표기(사용자가 최신 여부 확인).
const SW_VERSION = 'v10.5-20261129'; // [SW-FIX] GET 외 요청 미관여 · 실패 시 빈 응답 대신 오류/안내(CACHE_VERSION 은 그대로 — 캐시 삭제 없음)
// [S43] v29→v30: 영어 오디오(speak/audio)가 SWR 캐시에 '빈 파일(고장 때)'로 박혀 음성이 안 나오던
//   사고를 끊는다. 버전을 올리면 activate 에서 구 onehub-v29/-api 캐시(오염분 포함)를 전부 삭제한다.
const CACHE_VERSION = 'onehub-v30';
const API_CACHE = CACHE_VERSION + '-api'; // [S29-3] 읽기 전용 GET SWR 런타임 캐시

// [N3] 알림 종류별 착지점 — 백엔드는 kind만 실어 보내면 된다.
//   ★sample_30(정식 통계 열림)이 재방문 루프의 핵심: 오늘 탭 ⑤ 진행바 → 30건 도달 알림 → 열람.
const LANDING = {
  stop_loss: '/pwa/today',                  // 손절 임박 → 오늘 ① 결정 대기
  approve: '/pwa/today',                    // 승인 대기 → 오늘 ① 결정 대기
  judged: '/pwa?tab=report&sec=vs',         // 채점 완료 → 나 vs AI
  daily: '/pwa?tab=report&sec=archive',     // 일일 리포트 → 아카이브
  weekly: '/pwa?tab=report&sec=archive',    // 주간 리포트
  realestate: '/pwa/realestate',            // 부동산 신고가
  sample_30: '/pwa?tab=report&sec=verify',  // 30건 도달 = 정식 통계 열림
};
const CACHE_NAME = CACHE_VERSION;
const STATIC_ASSETS = ['/pwa', '/icons/icon-192.png', '/icons/icon-512.png'];

// [SW-FIX 2026-11-29] 페이지 이동이 네트워크 실패 + 캐시 없음일 때 돌려줄 안내 화면.
//   예전엔 caches.match() 의 빈 값(undefined)을 그대로 respondWith 에 넘겨 'Failed to convert value to Response' 오류가 났다.
//   저장하지 않는다(no-store) — 다음 이동 때 다시 네트워크를 시도한다.
const OFFLINE_HTML = '<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>연결 끊김 · ONE-HUB</title></head>' +
  '<body style="margin:0;font-family:system-ui,-apple-system,sans-serif;text-align:center;padding:64px 20px;color:#1f2937;background:#f5f7fb">' +
  '<h1 style="font-size:20px;margin:0 0 8px">연결이 끊겼습니다</h1><p style="margin:0;color:#6b7280;font-size:15px">인터넷 연결을 확인한 뒤 다시 시도해 주세요.</p>' +
  '<button type="button" onclick="location.reload()" style="margin-top:18px;padding:10px 20px;border:0;border-radius:999px;background:#2563eb;color:#fff;font-size:15px;font-weight:700">다시 시도</button></body></html>';
function offlinePage() {
  return new Response(OFFLINE_HTML, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith('onehub-') && key !== CACHE_NAME && key !== API_CACHE)
          .map((key) => {
            console.log('[SW] 이전 캐시 삭제:', key);
            return caches.delete(key);
          })
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  // [SW-FIX] GET 이 아니면 관여하지 않는다(브라우저 기본 네트워크). 예전엔 /api 밖의 POST(예: Vercel Analytics
  //   /_vercel/insights/view)가 맨 아래 cache-first 분기로 가서 cache.put(POST) 오류가 페이지마다 났다.
  if (event.request.method !== 'GET') return;
  const url = event.request.url;

  // [S29-3] API 요청 — 읽기 전용 GET 만 stale-while-revalidate(재방문 즉시 + 백그라운드 갱신).
  //   ★쓰기(POST 등)·인증·개인 상태 변경 경로는 절대 캐시하지 않는다.
  if (url.includes('/api/')) {
    // [S43] 영어 오디오(speak/audio/karaoke-audio)는 SWR 캐시 금지 — 항상 네트워크.
    //   오디오는 바이너리라 SWR 로 캐시하면 고장 시 '빈 파일'이 박혀 영구 무음이 된다(2026-10-14 사고).
    //   백엔드 해시캐시 + 프록시 Cache-Control 이 신선도를 이미 담당한다.
    const noCache = /\/api\/(auth|push-|feedback|.*-pending|queue-|skip-|approve-|user\/state|comments|ops\/|me\/consent|proposals\/decide|pwa\/sell|pwa\/re\/spot|english\/speak|english\/audio|english\/karaoke-audio)/.test(url);
    if (event.request.method === 'GET' && !noCache) {
      event.respondWith(
        caches.open(API_CACHE).then((cache) =>
          cache.match(event.request).then((cached) => {
            const network = fetch(event.request).then((response) => {
              if (response && response.status === 200) cache.put(event.request, response.clone());
              return response;
            }).catch(() => cached || Response.error()); // [SW-FIX] 캐시도 없으면 빈 값 대신 네트워크 오류
            return cached || network; // 캐시 있으면 즉시 + 백그라운드 갱신, 없으면 네트워크
          })
        )
      );
      return;
    }
    return; // 그 외(쓰기 등)는 항상 네트워크 — 캐시 금지
  }

  // HTML 페이지(navigation) → network-first: 항상 최신 HTML 서빙, 실패 시만 캐시
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request).then((response) => {
        if (response && response.status === 200) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return response;
      }).catch(() => caches.match(event.request).then((hit) => hit || offlinePage())) // [SW-FIX] 캐시 없으면 안내 화면
    );
    return;
  }

  // _next/static(JS/CSS/이미지) → cache-first (해시 변경 시 자동 갱신)
  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((response) => {
        if (response && response.status === 200 && response.type === 'basic') {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return response;
      }).catch(() => Response.error()); // [SW-FIX] 여기 오면 cached 는 늘 비어 있다 — 빈 값 대신 네트워크 오류
    })
  );
});

self.addEventListener('push', (event) => {
  let payload = { title: 'ONE-HUB', body: '새 알림이 도착했습니다.' };
  try {
    if (event.data) payload = event.data.json();
  } catch (e) {
    try { payload.body = event.data.text(); } catch (e2) { /* 무시 */ }
  }

  const title = payload.title || 'ONE-HUB';
  const options = {
    body: payload.body || '',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    // [H3/N3] 딥링크 — kind(알림 종류) → LANDING 매핑이 1순위. code/name·tab·url도 계속 지원.
    data: {
      url: payload.url || '/pwa', tab: payload.tab || null,
      kind: payload.kind || null, complex: payload.complex || null,
      code: payload.code || null, name: payload.name || null,
    },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  let targetUrl = '/pwa';
  if (data.kind && LANDING[data.kind]) {
    // [N3] 종류별 착지 — 부동산 신고가는 단지까지 지정
    targetUrl = LANDING[data.kind];
    if (data.kind === 'realestate' && data.complex) {
      targetUrl += `?complex=${encodeURIComponent(data.complex)}`;
    }
  } else if (data.code && data.name) {
    const params = new URLSearchParams({ tab: 'analyze', code: data.code, name: data.name });
    targetUrl = '/pwa?' + params.toString();
  } else if (data.tab) {
    // [H3] 임의 탭 딥링크(예: report=AI 신뢰도, dashboard=종합자산)
    targetUrl = '/pwa?tab=' + encodeURIComponent(data.tab);
  } else if (data.url) {
    targetUrl = data.url;
  }
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url.includes('/pwa') && 'focus' in client) {
          client.focus();
          client.navigate(targetUrl);
          return;
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
    })
  );
});
