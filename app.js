/* 생각대로 날씨·정보 (songpa-weather) — app.js */
(function () {
  'use strict';

  var API = 'https://hmyukcqlynanbbzjtxbf.supabase.co/functions/v1/weather-api';
  var APP_VERSION = '4';
  var DEFAULT_LOC = { mode: 'songpa', lat: 37.5048, lon: 127.0901, area: '송파 삼전동' };
  // 생각대로 지정 삼전동 좌표 — 기상청 레이더 iframe·크게 보기 링크 기준
  var KMA_SONGPA = { lon: 127.090016, lat: 37.493231 };
  var KMA_BASE = 'https://www.weather.go.kr/wgis-nuri/html/map.html?_1st=simple&_2nd=simple-pop';
  var TTL_MS = 10 * 60 * 1000;

  var K = {
    locMode: 'songpaWeather.locMode',
    locLat: 'songpaWeather.locLat',
    locLon: 'songpaWeather.locLon',
    locArea: 'songpaWeather.locArea',
    notify: 'songpaWeather.notify',
    seenAlerts: 'songpaWeather.seenAlerts',
    seenRainSig: 'songpaWeather.seenRainSig',
    seenChangeIds: 'songpaWeather.seenChangeIds',
    popupPrefix: 'songpaWeather.dailyPopup.'
  };

  var state = {
    loc: { mode: DEFAULT_LOC.mode, lat: DEFAULT_LOC.lat, lon: DEFAULT_LOC.lon, area: DEFAULT_LOC.area },
    weather: null,
    weatherAt: 0,
    traffic: null,
    trafficAt: 0,
    trafficLoadOk: false,
    popupOpen: false,
    notify: false,
    pushSubscribed: false,
    deferredPrompt: null,
    installInstalled: false,
    radarSrc: '',
    radarLoadTimer: null
  };

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pad2(n) { n = Number(n); return n < 10 ? '0' + n : String(n); }
  function round1(v) { var n = Number(v); if (!isFinite(n)) return null; n = Math.round(n * 10) / 10; if (n === 0) n = 0; return n; }
  function fmtT(v) { var n = round1(v); return n == null ? '--' : String(n); }
  function fmtN(v) { var n = Number(v); return isFinite(n) ? String(Math.round(n)) : '--'; }

  // KST helpers (Asia/Seoul, UTC+9)
  var KST = 9 * 3600 * 1000;
  function kstDate(ts) {
    var d = new Date((ts == null ? Date.now() : ts) + KST);
    return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), w: d.getUTCDay(), hh: d.getUTCHours(), mm: d.getUTCMinutes() };
  }
  function kstDateKey() { var p = kstDate(); return p.y + '-' + pad2(p.m) + '-' + pad2(p.d); }
  var DOW = ['일', '월', '화', '수', '목', '금', '토'];

  function toast(msg, ms) {
    var el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.remove('show'); }, ms || 2800);
  }

  function api(action, payload) {
    var body = { action: action };
    if (payload) for (var k in payload) if (Object.prototype.hasOwnProperty.call(payload, k)) body[k] = payload[k];
    return fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body),
      cache: 'no-store'
    }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }

  // ------------------------------ icons ------------------------------
  function iconSvg(kind, size) {
    var k = (kind === 'cloud' || kind === 'rain' || kind === 'snow' || kind === 'fog') ? kind : 'clear';
    var s = size || 26;
    var head = '<svg class="wx-ic wx-ic-' + k + '" width="' + s + '" height="' + s + '" viewBox="0 0 24 24" aria-hidden="true">';
    if (k === 'clear') {
      return head + '<circle cx="12" cy="12" r="5" fill="#F59E0B"/><g stroke="#F59E0B" stroke-width="2" stroke-linecap="round"><path d="M12 2.6v2.2M12 19.2v2.2M2.6 12h2.2M19.2 12h2.2M5.4 5.4l1.5 1.5M17.1 17.1l1.5 1.5M5.4 18.6l1.5-1.5M17.1 6.9l1.5-1.5"/></g></svg>';
    }
    if (k === 'cloud') {
      return head + '<path d="M7.5 18.5h9.2a3.8 3.8 0 0 0 .5-7.56A5.6 5.6 0 0 0 6.4 10.2a4.2 4.2 0 0 0 1.1 8.3Z" fill="#94A3B8"/></svg>';
    }
    if (k === 'rain') {
      return head + '<path d="M7.5 15.2h9.2a3.8 3.8 0 0 0 .5-7.56A5.6 5.6 0 0 0 6.4 6.9a4.2 4.2 0 0 0 1.1 8.3Z" fill="#64748B"/><g stroke="#2563EB" stroke-width="2" stroke-linecap="round"><path d="M8.5 18.2l-1 2.6M12.5 18.2l-1 2.6M16.5 18.2l-1 2.6"/></g></svg>';
    }
    if (k === 'snow') {
      return head + '<g stroke="#60A5FA" stroke-width="1.8" stroke-linecap="round"><path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9"/></g><circle cx="12" cy="12" r="2.6" fill="#fff" stroke="#60A5FA" stroke-width="1.6"/></svg>';
    }
    return head + '<g stroke="#94A3B8" stroke-width="2" stroke-linecap="round"><path d="M4 8.5h12M7 12h13M4 15.5h11"/></g></svg>';
  }

  // ------------------------------ traffic formatting ------------------------------
  function fmtTrafficRange(a) {
    function parts(iso) { var p = kstDate(Date.parse(iso)); return { y: p.y, m: p.m, d: p.d, w: DOW[p.w], hh: pad2(p.hh), mm: pad2(p.mm) }; }
    var s = parts(a.start_at), e = parts(a.end_at);
    var left = s.m + '/' + s.d + '(' + s.w + ') ' + s.hh + ':' + s.mm;
    var right = (s.y === e.y && s.m === e.m && s.d === e.d) ? (e.hh + ':' + e.mm) : (e.m + '/' + e.d + '(' + e.w + ') ' + e.hh + ':' + e.mm);
    return left + ' ~ ' + right;
  }

  // ------------------------------ location ------------------------------
  function loadSavedLoc() {
    try {
      var mode = localStorage.getItem(K.locMode);
      if (mode === 'mine') {
        var lat = Number(localStorage.getItem(K.locLat)), lon = Number(localStorage.getItem(K.locLon));
        if (isFinite(lat) && isFinite(lon) && lat !== 0 && lon !== 0) {
          state.loc = { mode: 'mine', lat: lat, lon: lon, area: localStorage.getItem(K.locArea) || '내 위치' };
        }
      }
    } catch (e) { /* ignore */ }
    updateLocPill();
  }
  function saveLoc() {
    try {
      localStorage.setItem(K.locMode, state.loc.mode);
      if (state.loc.mode === 'mine') {
        localStorage.setItem(K.locLat, String(state.loc.lat));
        localStorage.setItem(K.locLon, String(state.loc.lon));
        localStorage.setItem(K.locArea, state.loc.area || '내 위치');
      }
    } catch (e) { /* ignore */ }
  }
  function updateLocPill() {
    var b = $('locBtn');
    if (!b) return;
    if (state.loc.mode === 'mine') {
      var nm = state.loc.area || '내 위치';
      if (nm.length > 8) nm = nm.slice(0, 8) + '…';
      b.textContent = '📍 ' + nm;
      b.classList.add('mine');
      b.title = '누르면 송파 삼전동 기준으로 전환';
    } else {
      b.textContent = '📍 송파 삼전동';
      b.classList.remove('mine');
      b.title = '누르면 내 위치로 전환';
    }
  }
  function haversineKm(lat1, lon1, lat2, lon2) {
    var R = 6371, toRad = Math.PI / 180;
    var dLat = (lat2 - lat1) * toRad, dLon = (lon2 - lon1) * toRad;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.asin(Math.sqrt(a));
  }
  function reverseGeocode(lat, lon) {
    if (haversineKm(lat, lon, DEFAULT_LOC.lat, DEFAULT_LOC.lon) < 1.5) return Promise.resolve(DEFAULT_LOC.area);
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 4000) : null;
    return fetch('https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=' + encodeURIComponent(lat) + '&longitude=' + encodeURIComponent(lon) + '&localityLanguage=ko', ctrl ? { signal: ctrl.signal } : {})
      .then(function (r) { if (!r.ok) throw new Error('geo'); return r.json(); })
      .then(function (d) {
        if (timer) clearTimeout(timer);
        var label = d.locality || d.city || d.principalSubdivision || '';
        if (label) return String(label).slice(0, 20);
        return '내 위치 (' + lat.toFixed(2) + ', ' + lon.toFixed(2) + ')';
      })
      .catch(function () {
        if (timer) clearTimeout(timer);
        return '내 위치 (' + lat.toFixed(2) + ', ' + lon.toFixed(2) + ')';
      });
  }
  function requestMyLocation(silent) {
    if (!navigator.geolocation) { if (!silent) toast('이 브라우저는 위치 기능을 지원하지 않아요'); return; }
    if (!silent) toast('현재 위치를 확인하는 중…', 1600);
    navigator.geolocation.getCurrentPosition(function (pos) {
      var lat = Math.round(pos.coords.latitude * 100) / 100;
      var lon = Math.round(pos.coords.longitude * 100) / 100;
      reverseGeocode(lat, lon).then(function (label) {
        state.loc = { mode: 'mine', lat: lat, lon: lon, area: label || '내 위치' };
        saveLoc();
        updateLocPill();
        updateKmaLink();
        refreshWeather(true);
        if (!silent) toast('내 위치(' + (state.loc.area || '') + ') 기준으로 불러왔어요');
      });
    }, function () {
      if (!silent) toast('위치 권한이 없어 송파 삼전동 기준으로 보여드려요');
    }, { enableHighAccuracy: false, timeout: 8000, maximumAge: 300000 });
  }
  function toggleLocation() {
    if (state.loc.mode === 'songpa') {
      requestMyLocation(false);
    } else {
      state.loc = { mode: 'songpa', lat: DEFAULT_LOC.lat, lon: DEFAULT_LOC.lon, area: DEFAULT_LOC.area };
      saveLoc();
      updateLocPill();
      updateKmaLink();
      refreshWeather(true);
      toast('송파 삼전동 기준으로 전환했어요');
    }
  }

  // ------------------------------ weather data ------------------------------
  function cacheKeyWeather(loc) { return 'songpaWeather.wx.' + loc.lat.toFixed(2) + ',' + loc.lon.toFixed(2); }
  function readWeatherCache() {
    try {
      var raw = localStorage.getItem(cacheKeyWeather(state.loc));
      if (!raw) return null;
      var o = JSON.parse(raw);
      if (o && o.data && o.data.ok === true && o.data.source && (Date.now() - (o.at || 0) < TTL_MS)) return o.data;
    } catch (e) { /* ignore */ }
    return null;
  }
  function writeWeatherCache(data) {
    try { localStorage.setItem(cacheKeyWeather(state.loc), JSON.stringify({ at: Date.now(), data: data })); } catch (e) { /* ignore */ }
  }

  function refreshWeather(force) {
    var loc = state.loc, lat = loc.lat, lon = loc.lon;
    if (!force) {
      var cached = readWeatherCache();
      if (cached) { state.weather = cached; state.weatherAt = Date.now(); renderWeather(); }
    }
    $('updatedAt').textContent = state.weather ? '새로고침 중…' : '불러오는 중…';
    return api('getWeather', { lat: lat, lon: lon }).then(function (data) {
      if (!data || data.ok !== true) throw new Error((data && data.message) || 'weather');
      if (state.loc.lat !== lat || state.loc.lon !== lon) return null; // 위치가 바뀌었으면 무시
      state.weather = data;
      state.weatherAt = Date.now();
      writeWeatherCache(data);
      renderWeather();
      updateKmaLink();
      return data;
    }).catch(function () {
      if (!state.weather) {
        $('heroCond').textContent = '날씨를 불러오지 못했어요 · 잠시 후 다시 시도';
        $('updatedAt').textContent = '';
      } else {
        $('updatedAt').textContent = '연결 끊김 · 저장된 데이터';
      }
      return null;
    });
  }

  function renderWeather() {
    var w = state.weather;
    if (!w || w.ok !== true) return;
    var area = state.loc.area || '송파 삼전동';
    $('areaName').textContent = area;
    $('updatedAt').textContent = (w.updatedAt ? w.updatedAt + ' 갱신' : '');
    var srcNote = $('srcNote');
    if (srcNote) srcNote.textContent = w.sourceLabel || (w.source === 'open-meteo' ? 'Open-Meteo 보조' : '기상청 예보 기준');
    $('heroIcon').innerHTML = iconSvg(w.weatherKind, 50);
    $('heroTemp').textContent = fmtT(w.temp);
    $('heroCond').textContent = (w.weatherText || '') + ' · 체감 ' + fmtT(w.feelsLike) + '°C';
    var diff = $('heroDiff');
    var dk = w.diffKind || 'same';
    diff.className = 'diff-badge ' + dk;
    diff.textContent = (dk === 'down' ? '▼ ' : dk === 'up' ? '▲ ' : '') + (w.diffText || '어제와 비슷해요');
    $('heroChips').innerHTML =
      chip('강수확률', fmtN(w.popMax) + '%') +
      chip('바람', fmtT(w.wind) + 'm/s') +
      chip('습도', fmtN(w.humidity) + '%') +
      chip('최저/최고', fmtT(w.minTemp) + '° / ' + fmtT(w.maxTemp) + '°');

    renderHourly(w.hourly || []);
    renderDaily(w.daily || []);
    renderChanges(w.recent_changes || []);
    if (state.popupOpen) renderPopup();
  }
  function chip(label, val) { return '<div class="chip"><span>' + esc(label) + '</span><b>' + esc(val) + '</b></div>'; }

  function renderHourly(hours) {
    var html = '';
    for (var i = 0; i < hours.length; i++) {
      var h = hours[i];
      var label = i === 0 ? '지금' : String(h.hour || '').replace(/^0/, '');
      var hi = Number(h.pop) >= 30;
      html += '<div class="hour' + (i === 0 ? ' now' : '') + '">' +
        '<div class="h-time">' + esc(label) + '</div>' +
        '<div class="h-ic">' + iconSvg(h.weatherKind, 24) + '</div>' +
        '<div class="h-temp">' + esc(fmtT(h.temp)) + '°</div>' +
        '<div class="h-pop' + (hi ? ' hi' : '') + '">💧' + esc(fmtN(h.pop)) + '%</div>' +
        '</div>';
    }
    $('hourlyStrip').innerHTML = html || '<div class="empty">시간별 예보를 불러오지 못했어요</div>';
  }

  function renderDaily(days) {
    var html = '', precipDays = 0;
    for (var i = 0; i < days.length; i++) {
      var d = days[i];
      if (d.isPrecip) precipDays++;
      var badge = '';
      if (d.isPrecip) {
        badge = '<span class="pop-badge ' + (d.weatherKind === 'snow' ? 'snow' : 'rain') + '">' +
          (d.weatherKind === 'snow' ? '❄️' : '💧') + ' ' + esc(fmtN(d.popMax)) + '%</span>';
      }
      html += '<div class="day-row' + (d.isPrecip ? ' is-precip' : '') + (i === 0 ? ' today' : '') + '">' +
        '<div class="d-name">' + esc(d.dayLabel) + '<span>' + esc(d.dow) + '</span></div>' +
        '<div class="d-ic">' + iconSvg(d.weatherKind, 24) + '</div>' +
        '<div class="d-mid"><span class="d-wx">' + esc(d.weatherText || '') + '</span>' + badge + '</div>' +
        '<div class="d-temp"><b>' + esc(fmtT(d.max)) + '°</b><span>' + esc(fmtT(d.min)) + '°</span></div>' +
        '</div>';
    }
    $('dailyList').innerHTML = html || '<div class="empty">7일 예보를 불러오지 못했어요</div>';
    $('dailySub').textContent = precipDays ? ('비·눈 예보 ' + precipDays + '일') : '비·눈 소식 없음';
  }

  function timeAgo(iso) {
    var t = Date.parse(iso);
    if (!isFinite(t)) return '';
    var min = Math.max(0, Math.round((Date.now() - t) / 60000));
    if (min < 1) return '방금';
    if (min < 60) return min + '분 전';
    var hr = Math.round(min / 60);
    if (hr < 24) return hr + '시간 전';
    return Math.round(hr / 24) + '일 전';
  }

  function renderChanges(list) {
    var sec = $('changesSec');
    var ul = $('changesList');
    // 최근 48시간 내 변경만 표시
    var recent = (list || []).filter(function (c) {
      var t = Date.parse(c.detected_at);
      return isFinite(t) && (Date.now() - t) < 48 * 3600 * 1000;
    });
    if (!recent.length) { sec.hidden = true; ul.innerHTML = ''; return; }
    var sub = $('changesSub');
    if (sub) sub.textContent = recent[0].source || (state.weather && state.weather.sourceLabel) || '기상청 예보 기준';
    var html = '';
    for (var i = 0; i < Math.min(4, recent.length); i++) {
      var c = recent[i];
      html += '<li><span class="ci">🔄</span><span>' + esc(c.message || '') + '</span><span class="ct">' + esc(timeAgo(c.detected_at)) + '</span></li>';
    }
    ul.innerHTML = html;
    sec.hidden = false;
  }

  // ------------------------------ traffic data ------------------------------
  function readTrafficCache() {
    try {
      var raw = localStorage.getItem('songpaWeather.traffic');
      if (!raw) return null;
      var o = JSON.parse(raw);
      if (o && o.data && o.data.ok === true && (Date.now() - (o.at || 0) < TTL_MS)) return o.data;
    } catch (e) { /* ignore */ }
    return null;
  }
  function refreshTraffic(force) {
    if (!force) {
      var c = readTrafficCache();
      if (c) { state.traffic = c.alerts || []; state.trafficAt = Date.now(); state.trafficLoadOk = true; renderTraffic(); }
    }
    return api('getTrafficAlerts').then(function (data) {
      if (!data || data.ok !== true) throw new Error('traffic');
      state.traffic = data.alerts || [];
      state.trafficAt = Date.now();
      state.trafficLoadOk = true;
      try { localStorage.setItem('songpaWeather.traffic', JSON.stringify({ at: Date.now(), data: data })); } catch (e) { /* ignore */ }
      renderTraffic();
      return data;
    }).catch(function () {
      $('trafficSub').textContent = '불러오기 실패';
      if (!state.traffic) $('trafficList').innerHTML = '<div class="empty">🚧 도로통제 정보를 불러오지 못했어요</div>';
      return null;
    });
  }
  function renderTraffic() {
    var list = state.traffic || [];
    var sub = $('trafficSub');
    $('trafficSub').textContent = list.length ? (list.length + '건 · 자동 갱신') : '송파구 공지 기준';
    if (!list.length) {
      $('trafficList').innerHTML = '<div class="empty">✅ 예정된 도로통제 없음</div>';
    } else {
      var html = '';
      for (var i = 0; i < list.length; i++) {
        var a = list[i];
        var sev = (a.severity === 'high' || a.severity === 'medium') ? a.severity : 'info';
        var sevLabel = sev === 'high' ? '높음' : sev === 'medium' ? '보통' : '안내';
        var st = a.status === 'ongoing' ? '<span class="status-chip ongoing">● 진행 중</span>' : '<span class="status-chip upcoming">예정</span>';
        html += '<div class="alert ' + sev + '">' +
          '<div class="alert-top"><span class="badge ' + sev + '">' + sevLabel + '</span>' + st + '</div>' +
          '<div class="alert-title">🚧 ' + esc(a.title || '') + '</div>' +
          '<div class="alert-time">' + esc(fmtTrafficRange(a)) + '</div>' +
          (a.area ? '<div class="alert-area">📍 ' + esc(a.area) + '</div>' : '') +
          (a.summary ? '<div class="alert-summary">' + esc(a.summary) + '</div>' : '') +
          (a.source_url ? '<a class="alert-src" href="' + esc(a.source_url) + '" target="_blank" rel="noopener">출처 · 송파구 공지 보기 →</a>' : '') +
          '</div>';
      }
      $('trafficList').innerHTML = html;
    }
    if (state.popupOpen) renderPopup();
  }

  // ------------------------------ daily popup ------------------------------
  function openPopup(markSeen) {
    if (!state.weather || state.weather.ok !== true) { toast('날씨 정보를 아직 불러오지 못했어요'); return; }
    renderPopup();
    $('dailyOverlay').hidden = false;
    document.body.classList.add('modal-open');
    state.popupOpen = true;
    if (markSeen) {
      try { localStorage.setItem(K.popupPrefix + kstDateKey(), '1'); } catch (e) { /* ignore */ }
    }
  }
  function closePopup() {
    $('dailyOverlay').hidden = true;
    document.body.classList.remove('modal-open');
    state.popupOpen = false;
  }
  function renderPopup() {
    var w = state.weather;
    if (!w || w.ok !== true) return;
    var p = kstDate();
    $('popupDate').textContent = p.m + '월 ' + p.d + '일 ' + DOW[p.w] + '요일 · ' + (state.loc.area || '송파 삼전동');
    $('popupIcon').innerHTML = iconSvg(w.weatherKind, 48);
    $('popupTemp').textContent = fmtT(w.temp);
    $('popupCond').textContent = (w.weatherText || '') + ' · 체감 ' + fmtT(w.feelsLike) + '°C';
    var diff = $('popupDiff');
    var dk = w.diffKind || 'same';
    diff.className = 'popup-diff ' + dk;
    diff.textContent = (dk === 'down' ? '▼ ' : dk === 'up' ? '▲ ' : '') + (w.diffText || '어제와 비슷해요');

    // 7일 비·눈 소식
    var alerts = w.week_precip_alerts || [];
    var rainHtml = '';
    if (alerts.length) {
      var first = alerts[0], best = alerts[0];
      for (var i = 0; i < alerts.length; i++) if (alerts[i].pop > best.pop) best = alerts[i];
      var anySnow = false, anyRain = false;
      for (var j = 0; j < alerts.length; j++) { if (alerts[j].weatherKind === 'snow') anySnow = true; else anyRain = true; }
      var ic = anySnow && !anyRain ? '❄️' : '☔';
      var head = anySnow && anyRain ? '비·눈 소식' : (anySnow ? '눈 소식' : '비 소식');
      rainHtml += '<div class="pb-head">' + ic + ' 7일 내 ' + head + '</div>';
      rainHtml += '<div class="pb-main">' + esc(first.dayLabel) + '(' + esc(first.dow) + ') ' + esc(first.weatherText) + ' ' + esc(fmtN(first.pop)) + '%</div>';
      if (best !== first && best.pop > first.pop) {
        rainHtml += '<div class="pb-sub">최대 · ' + esc(best.dayLabel) + '(' + esc(best.dow) + ') ' + esc(best.weatherText) + ' ' + esc(fmtN(best.pop)) + '%' + (best.precipSum > 0 ? ' · ' + esc(best.precipSum) + 'mm' : '') + '</div>';
      }
      rainHtml += '<div class="pb-chips">';
      for (var m = 0; m < alerts.length; m++) {
        var a = alerts[m];
        var hot = (a === first || a === best) ? ' hot' : '';
        var snow = a.weatherKind === 'snow' ? ' snow' : '';
        rainHtml += '<span class="pb-chip' + snow + hot + '">' + esc(a.dayLabel) + '(' + esc(a.dow) + ') ' + (a.weatherKind === 'snow' ? '❄️' : '💧') + ' ' + esc(fmtN(a.pop)) + '%</span>';
      }
      rainHtml += '</div>';
    } else {
      rainHtml += '<div class="pb-head">☀️ 7일 내 비·눈 소식</div><div class="pb-empty">7일 내 뚜렷한 비·눈 소식 없음</div>';
    }
    // 최근 예보 변경(24시간 내) 한 줄
    var chg = (w.recent_changes || []).filter(function (c) { var t = Date.parse(c.detected_at); return isFinite(t) && (Date.now() - t) < 24 * 3600 * 1000; });
    if (chg.length) {
      rainHtml += '<div class="pb-change">🔄 ' + esc(chg[0].message) + '<br><span style="font-weight:700;color:#B45309;opacity:.8">' + esc(chg[0].source || w.sourceLabel || '기상청 예보 기준') + '</span></div>';
    }
    $('popupRain').innerHTML = rainHtml;

    // 송파 도로통제
    var list = state.traffic || [];
    var trHtml = '<div class="pb-head">🚧 송파구 도로통제 · 행사<span class="pb-src">송파구 공지</span></div>';
    if (list.length) {
      for (var t = 0; t < Math.min(2, list.length); t++) {
        var al = list[t];
        trHtml += '<div class="pb-alert-item"><b>' + esc(al.title || '') + '</b><span>' + esc(fmtTrafficRange(al)) + '</span></div>';
      }
      if (list.length > 2) trHtml += '<div class="pb-sub">외 ' + (list.length - 2) + '건 더</div>';
    } else if (state.trafficLoadOk) {
      trHtml += '<div class="pb-empty">예정된 도로통제 없음</div>';
    } else {
      trHtml += '<div class="pb-empty">도로통제 정보를 확인하는 중…</div>';
    }
    $('popupTraffic').innerHTML = trHtml;
  }

  // ------------------------------ radar (기상청 wgis-nuri iframe) ------------------------------
  // 생각대로 지정 삼전동이면 exact 좌표, 내 위치면 현재 좌표 (경도,위도 순서)
  function kmaRadarCoords() {
    if (state.loc.mode === 'songpa') return KMA_SONGPA;
    return { lon: Number(state.loc.lon), lat: Number(state.loc.lat) };
  }
  function kmaRadarUrl() {
    var c = kmaRadarCoords();
    var ll = encodeURIComponent(c.lon.toFixed(6) + ',' + c.lat.toFixed(6));
    return KMA_BASE + '&location=' + ll + '&center=' + ll + '&zoom=8.5&fold=on';
  }
  function setRadarLoading(on) {
    var el = $('radarLoading');
    if (!el) return;
    clearTimeout(state.radarLoadTimer);
    if (on) {
      el.innerHTML = '<span class="radar-spin" aria-hidden="true"></span><span>기상청 레이더 불러오는 중…</span>';
      el.classList.remove('hide');
      state.radarLoadTimer = setTimeout(function () {
        if (!el.classList.contains('hide')) {
          el.innerHTML = '<span>레이더가 늦게 뜨고 있어요.<br>아래 <b>기상청 레이더 크게 보기 →</b>로 확인해 주세요.</span>';
        }
      }, 12000);
    } else {
      el.classList.add('hide');
    }
  }
  function updateKmaLink() {
    var url = kmaRadarUrl();
    var a = $('kmaLink');
    if (a) a.href = url;
    var f = $('kmaFrame');
    if (f && state.radarSrc !== url) {
      state.radarSrc = url;
      setRadarLoading(true);
      f.src = url; // 보이는 iframe + '크게 보기' 링크 모두 같은 기상청 레이더 주소
    }
  }
  function initRadarFrame() {
    var f = $('kmaFrame');
    if (f) {
      f.addEventListener('load', function () { setRadarLoading(false); });
    }
    updateKmaLink();
  }

  // ------------------------------ notifications ------------------------------
  function isStandalone() {
    return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  }
  function isIOS() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }
  function b64ToUint8(base64String) {
    var padding = '='.repeat((4 - base64String.length % 4) % 4);
    var base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    var raw = atob(base64);
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  function alertSnapshot() {
    var w = state.weather || {};
    var ids = (state.traffic || []).map(function (a) { return a.id; });
    var sig = (w.week_precip_alerts || []).map(function (a) { return a.date + ':' + a.weatherKind; }).join('|');
    var chg = (w.recent_changes || []).map(function (c) { return String(c.id); });
    return { ids: ids, sig: sig, chg: chg };
  }
  function saveBaseline() {
    var b = alertSnapshot();
    try {
      localStorage.setItem(K.seenAlerts, JSON.stringify(b.ids));
      localStorage.setItem(K.seenRainSig, b.sig);
      localStorage.setItem(K.seenChangeIds, JSON.stringify(b.chg));
    } catch (e) { /* ignore */ }
  }
  function updateNotifyUI() {
    var on = state.notify;
    var st = $('notifyState'), btn = $('notifyBtn'), foot = $('notifyFoot');
    if (!st || !btn || !foot) return;
    st.textContent = on ? '켜짐 · 비·눈·통제만 알림' : '꺼짐';
    st.className = 'notify-state ' + (on ? 'on' : 'off');
    btn.textContent = on ? '알림 끄기' : '🔔 비·눈 · 도로통제 알림 받기';
    btn.className = 'notify-btn' + (on ? ' on' : '');
    if (on) {
      var msg = state.pushSubscribed ? '백그라운드 푸시 연결됨 · 앱이 꺼져 있어도 알림' : '앱을 열 때 새 소식을 알려드려요';
      if (isIOS() && !isStandalone()) msg = '아이폰은 홈 화면에 추가한 앱에서 알림을 받을 수 있어요';
      foot.innerHTML = '<span>' + esc(msg) + '</span><button id="notifyTest" class="link-btn" type="button">테스트 알림</button>';
      var t = $('notifyTest');
      if (t) t.onclick = function () { notifyLocal('🔔 알림 테스트 · 생각대로 날씨·정보', '비·눈 소식, 예보 변경, 새 송파 도로통제가 생길 때만 알려드려요.', 'test-' + Date.now()); toast('테스트 알림을 보냈어요'); };
    } else {
      foot.innerHTML = '<span>기기 알림 권한을 한 번만 허용해 주세요</span>';
    }
  }
  function notifyLocal(title, body, tag) {
    var opts = { body: body, icon: './icon-192.png', badge: './icon-192.png', tag: tag, data: { url: './' }, vibrate: [120, 60, 120] };
    try {
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.ready.then(function (reg) {
          try { reg.showNotification(title, opts); }
          catch (e) { try { new Notification(title, { body: body, icon: './icon-192.png', tag: tag }); } catch (e2) {} }
        });
        return;
      }
    } catch (e) { /* fallthrough */ }
    try { new Notification(title, { body: body, icon: './icon-192.png', tag: tag }); } catch (e3) {}
  }

  function pushSubscribe() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return Promise.resolve(false);
    return navigator.serviceWorker.ready.then(function (reg) {
      return api('getPushInfo').then(function (info) {
        if (!info || info.ok !== true || !info.vapid_public_key) return false;
        return reg.pushManager.getSubscription().then(function (sub) {
          if (sub) return sub;
          return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToUint8(info.vapid_public_key) });
        }).then(function (sub) {
          var j = sub.toJSON();
          return api('subscribePush', {
            subscription: { endpoint: j.endpoint, keys: j.keys },
            lat: state.loc.lat, lon: state.loc.lon, label: state.loc.area,
            ua: String(navigator.userAgent || '').slice(0, 110)
          }).then(function (r) { return !!(r && r.ok === true); });
        });
      }).catch(function () { return false; });
    }).catch(function () { return false; });
  }
  function pushUnsubscribe() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return Promise.resolve();
    return navigator.serviceWorker.ready.then(function (reg) {
      return reg.pushManager.getSubscription().then(function (sub) {
        if (!sub) return null;
        var ep = sub.endpoint;
        return api('unsubscribePush', { endpoint: ep }).catch(function () {}).then(function () { return sub.unsubscribe().catch(function () {}); });
      });
    }).catch(function () {});
  }

  function enableNotify() {
    if (!('Notification' in window)) {
      toast('이 브라우저는 알림을 지원하지 않아요. 홈 화면에 추가한 앱으로 열어 주세요.');
      return;
    }
    var ask = (Notification.permission === 'granted') ? Promise.resolve('granted') : Notification.requestPermission();
    Promise.resolve(ask).then(function (perm) {
      if (perm !== 'granted') {
        toast('알림 권한이 거부됐어요. 브라우저 설정에서 알림을 허용해 주세요.');
        return;
      }
      state.notify = true;
      try { localStorage.setItem(K.notify, 'on'); } catch (e) { /* ignore */ }
      saveBaseline();
      updateNotifyUI();
      return pushSubscribe().then(function (ok) {
        state.pushSubscribed = !!ok;
        updateNotifyUI();
        toast(ok ? '알림을 켰어요 · 비·눈·도로통제·예보 변경만 알려드려요' : '알림을 켰어요 · 앱을 열 때 새 소식을 알려드려요');
      });
    }).catch(function () { toast('알림 설정 중 문제가 생겼어요'); });
  }
  function disableNotify() {
    state.notify = false;
    state.pushSubscribed = false;
    try { localStorage.setItem(K.notify, 'off'); } catch (e) { /* ignore */ }
    updateNotifyUI();
    pushUnsubscribe().then(function () { toast('알림을 껐어요'); });
  }
  function toggleNotify() {
    if (state.notify) disableNotify(); else enableNotify();
  }

  // 앱이 열려 있을 때 새 소식(비·눈 / 새 도로통제 / 예보 변경)만 로컬 알림 + 토스트
  function runInAppAlerts() {
    if (!state.notify) return;
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    var w = state.weather;
    if (!w || w.ok !== true) return;
    var seenAlerts = [], seenChg = [];
    try { seenAlerts = JSON.parse(localStorage.getItem(K.seenAlerts) || '[]'); } catch (e) { seenAlerts = []; }
    try { seenChg = JSON.parse(localStorage.getItem(K.seenChangeIds) || '[]'); } catch (e) { seenChg = []; }
    var lastRain = '';
    try { lastRain = localStorage.getItem(K.seenRainSig) || ''; } catch (e) { lastRain = ''; }

    // 1) 비·눈 소식
    var items = w.week_precip_alerts || [];
    var sig = items.map(function (a) { return a.date + ':' + a.weatherKind; }).join('|');
    if (!sig) {
      try { if (lastRain) localStorage.setItem(K.seenRainSig, ''); } catch (e) {}
    } else if (sig !== lastRain) {
      var first = items[0];
      var kw = first.weatherKind === 'snow' ? '눈' : '비';
      var body = items.slice(0, 3).map(function (a) { return a.dayLabel + '(' + a.dow + ') ' + a.weatherText + ' ' + a.pop + '%'; }).join(' · ');
      notifyLocal((first.weatherKind === 'snow' ? '❄️' : '☔') + ' 송파 ' + kw + ' 소식 · ' + first.dayLabel + ' ' + kw + ' ' + first.pop + '%', body, 'rain-snow');
      try { localStorage.setItem(K.seenRainSig, sig); } catch (e) {}
      toast((first.weatherKind === 'snow' ? '❄️' : '☔') + ' 새 ' + kw + ' 소식이 있어요');
    } else if (items.length) {
      // 같은 이벤트라도 안 본 항목이 생기면 기준 갱신만
      try { localStorage.setItem(K.seenRainSig, sig); } catch (e) {}
    }

    // 2) 새 도로통제
    var list = state.traffic;
    if (state.trafficLoadOk && list) {
      var newOnes = list.filter(function (a) { return seenAlerts.indexOf(a.id) < 0; });
      if (newOnes.length) {
        var a0 = newOnes[0];
        var tb = fmtTrafficRange(a0) + (a0.area ? ' · ' + a0.area : '') + (newOnes.length > 1 ? ' 외 ' + (newOnes.length - 1) + '건' : '');
        notifyLocal('🚧 송파 도로통제 · ' + a0.title, tb, 'traffic-' + a0.id);
        toast('🚧 새 도로통제 정보가 올라왔어요');
      }
      try { localStorage.setItem(K.seenAlerts, JSON.stringify(list.map(function (a) { return a.id; }))); } catch (e) {}
    }

    // 3) 예보 변경
    var chgAll = w.recent_changes || [];
    var chgNew = chgAll.filter(function (c) { return seenChg.indexOf(String(c.id)) < 0; });
    if (chgNew.length) {
      var msg = chgNew.slice(0, 2).map(function (c) { return c.message; }).join('\n');
      notifyLocal('🔄 예보 변경 · ' + (chgNew[0].hour_label || ''), msg + '\n' + (chgNew[0].source || w.sourceLabel || '기상청 예보 기준'), 'forecast-change');
      toast('🔄 예보가 바뀌었어요 — 알림을 보냈어요');
    }
    try { localStorage.setItem(K.seenChangeIds, JSON.stringify(chgAll.map(function (c) { return String(c.id); }))); } catch (e) {}
  }

  // ------------------------------ install ------------------------------
  function getDeferredPrompt() {
    return window.__deferredInstallPrompt || state.deferredPrompt || null;
  }
  function isInAppBrowser() {
    var ua = navigator.userAgent || '';
    return /KAKAOTALK|KakaoTalk|NAVER\(inapp|Instagram|FBAN|FBAV|Line\/|DaumApps|BAND|EverytimeApp|Snapchat|TikTok|Twitter/i.test(ua);
  }
  function isEdgeBrowser() { return /Edg(e)?\//.test(navigator.userAgent || ''); }
  function isAndroidPhone() { return /Android/i.test(navigator.userAgent || ''); }

  // 설치 방법 안내(프롬프트가 없을 때 모달 내용)
  function installHelpContent() {
    var note = '';
    if (isInAppBrowser()) note = '지금은 카카오톡·네이버 등 <b>앱 안의 브라우저</b>예요. 오른쪽 위 <b>⋯</b> → <b>다른 브라우저에서 열기</b>(Chrome·Edge)로 먼저 연 뒤 설치해 주세요.';
    var steps = [];
    if (isIOS()) {
      steps = ['Safari 하단 <b>공유(⬆️)</b> 버튼을 누르기', '<b>홈 화면에 추가</b> → <b>추가</b> 누르기'];
    } else if (isEdgeBrowser()) {
      steps = ['주소창 오른쪽의 <b>설치 아이콘</b>(모니터+화살표)을 누르기', '또는 주소창 오른쪽 <b>···</b> → <b>앱</b> → <b>이 사이트를 앱으로 설치</b> 누르기', '<b>설치</b>를 누르면 바탕화면에 아이콘이 생겨요'];
    } else if (isAndroidPhone()) {
      steps = ['Chrome 오른쪽 위 <b>⋮</b> 메뉴를 누르기', '<b>앱 설치</b>(또는 <b>홈 화면에 추가</b>) → <b>설치</b> 누르기'];
    } else {
      steps = ['주소창 오른쪽의 <b>설치 아이콘</b>(모니터+⬇ 화살표)을 누르기', '또는 <b>⋮</b> → <b>저장 및 공유</b> → <b>페이지를 앱으로 설치</b> 누르기', '<b>설치</b>를 누르면 바탕화면에 아이콘이 생겨요'];
    }
    return { note: note, steps: steps };
  }
  function openInstallHelp() {
    var c = installHelpContent();
    var note = $('installHelpNote'), steps = $('installHelpSteps'), ov = $('installHelp');
    if (!ov || !steps) { toast('주소창 오른쪽 설치 아이콘 또는 ⋮ → 저장 및 공유 → 페이지를 앱으로 설치'); return; }
    if (note) {
      if (c.note) { note.innerHTML = c.note; note.hidden = false; } else { note.innerHTML = ''; note.hidden = true; }
    }
    var html = '';
    for (var i = 0; i < c.steps.length; i++) html += '<li>' + c.steps[i] + '</li>';
    steps.innerHTML = html;
    ov.hidden = false;
    document.body.classList.add('modal-open');
  }
  function closeInstallHelp() {
    var el = $('installHelp');
    if (!el || el.hidden) return;
    el.hidden = true;
    if (!state.popupOpen) document.body.classList.remove('modal-open');
  }

  function updateInstallUI() {
    var desc = $('installAndroidDesc'), btn = $('installBtn'), steps = $('installSteps');
    if (!desc || !btn) return;
    var card = desc.parentNode;
    var p = getDeferredPrompt();
    if (card && card.classList) card.classList.remove('warn');
    if (steps) { steps.hidden = true; steps.innerHTML = ''; }
    if (state.installInstalled || isStandalone()) {
      desc.innerHTML = '이미 <b>앱으로 실행 중</b>이에요 ✅ 홈 화면·바탕화면 아이콘으로 언제든 열 수 있어요.';
      btn.hidden = true;
      return;
    }
    // 설치 프롬프트(beforeinstallprompt)가 없어도 버튼은 항상 보이게 — 누르면 설치 방법 모달
    btn.hidden = false;
    if (isInAppBrowser()) {
      if (card && card.classList) card.classList.add('warn');
      desc.innerHTML = '지금 보시는 <b>앱 내부 브라우저</b>에서는 바로 설치가 안 돼요. <b>앱 설치하기</b>를 누르면 방법을 알려드려요.';
    } else if (p) {
      desc.innerHTML = '<b>앱 설치하기</b>를 누르면 홈 화면·바탕화면에 추가돼요.';
    } else if (isEdgeBrowser()) {
      desc.innerHTML = '<b>앱 설치하기</b>를 누르면 설치 방법을 알려드려요.<br>주소창 오른쪽 <b>···</b> → <b>앱</b> → <b>이 사이트를 앱으로 설치</b>';
    } else if (isAndroidPhone()) {
      desc.innerHTML = '<b>앱 설치하기</b>를 누르면 설치 방법을 알려드려요.<br><b>⋮</b> → <b>앱 설치</b>(또는 <b>홈 화면에 추가</b>)';
    } else {
      desc.innerHTML = '<b>앱 설치하기</b>를 누르면 설치 방법을 알려드려요.<br>주소창 오른쪽 <b>설치 아이콘</b> 또는 <b>⋮</b> → <b>저장 및 공유</b> → <b>페이지를 앱으로 설치</b>';
    }
  }
  function initInstall() {
    state.deferredPrompt = window.__deferredInstallPrompt || state.deferredPrompt || null;
    updateInstallUI();
    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      state.deferredPrompt = e;
      window.__deferredInstallPrompt = e;
      updateInstallUI();
    });
    window.addEventListener('pwa-install-available', function () {
      state.deferredPrompt = window.__deferredInstallPrompt || state.deferredPrompt;
      updateInstallUI();
    });
    window.addEventListener('appinstalled', function () {
      state.deferredPrompt = null;
      window.__deferredInstallPrompt = null;
      state.installInstalled = true;
      updateInstallUI();
      toast('앱을 설치했어요! 홈 화면·바탕화면에서 열 수 있어요');
    });
    window.addEventListener('load', function () { setTimeout(updateInstallUI, 1500); });
    var btn = $('installBtn');
    if (btn) btn.onclick = function () {
      var p = getDeferredPrompt();
      if (!p) { openInstallHelp(); return; }
      var choice = null;
      try {
        p.prompt();
        choice = p.userChoice;
      } catch (err) {
        state.deferredPrompt = null;
        window.__deferredInstallPrompt = null;
        updateInstallUI();
        openInstallHelp();
        return;
      }
      Promise.resolve(choice).then(function (ch) {
        state.deferredPrompt = null;
        window.__deferredInstallPrompt = null;
        updateInstallUI();
        if (ch && ch.outcome === 'accepted') toast('설치를 시작했어요! 잠시만 기다려 주세요');
        else toast('설치 창을 닫았어요 — 앱 설치하기를 다시 누르면 설치 방법을 알려드려요');
      }).catch(function () {
        state.deferredPrompt = null;
        window.__deferredInstallPrompt = null;
        updateInstallUI();
      });
    };
  }

  // ------------------------------ refresh loop ------------------------------
  function refreshAll(force) {
    var p1 = refreshWeather(!!force);
    var p2 = refreshTraffic(!!force);
    return Promise.all([p1, p2]).then(function () {
      runInAppAlerts();
      if (state.popupOpen) renderPopup();
    });
  }

  // ------------------------------ init ------------------------------
  function bindEvents() {
    $('locBtn').onclick = toggleLocation;
    $('dailyBtn').onclick = function () { openPopup(false); };
    $('popupClose').onclick = closePopup;
    $('popupCta').onclick = function () {
      closePopup();
      var sec = $('radarSec');
      if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    $('dailyOverlay').addEventListener('click', function (ev) { if (ev.target === $('dailyOverlay')) closePopup(); });
    var ih = $('installHelp');
    if (ih) {
      if ($('installHelpClose')) $('installHelpClose').onclick = closeInstallHelp;
      if ($('installHelpOk')) $('installHelpOk').onclick = closeInstallHelp;
      ih.addEventListener('click', function (ev) { if (ev.target === ih) closeInstallHelp(); });
    }
    document.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Escape') return;
      if (state.popupOpen) closePopup();
      closeInstallHelp();
    });
    $('notifyBtn').onclick = toggleNotify;
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && Date.now() - state.weatherAt > 5 * 60 * 1000) refreshAll(false);
    });
    setInterval(function () {
      if (document.visibilityState === 'visible') refreshAll(false);
    }, TTL_MS);
  }

  function initSW() {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('./sw.js').then(function (reg) {
      fetch('./version.json?ts=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (v) {
        if (v && v.version && String(v.version) !== APP_VERSION && !sessionStorage.getItem('swReloaded')) {
          sessionStorage.setItem('swReloaded', '1');
          reg.update().then(function () { setTimeout(function () { location.reload(); }, 400); }).catch(function () {});
        }
      }).catch(function () {});
    }).catch(function () {});
    navigator.serviceWorker.ready.then(function (reg) {
      if (reg.pushManager && reg.pushManager.getSubscription) {
        reg.pushManager.getSubscription().then(function (s) {
          state.pushSubscribed = !!s && state.notify;
          updateNotifyUI();
        }).catch(function () {});
      }
    });
  }

  function init() {
    loadSavedLoc();
    state.notify = (function () { try { return localStorage.getItem(K.notify) === 'on'; } catch (e) { return false; } })();
    updateNotifyUI();
    bindEvents();
    initInstall();
    initSW();
    initRadarFrame();

    // 위치 권한이 이미 허용돼 있으면 조용히 내 위치로 전환 시도
    try {
      if (navigator.permissions && navigator.permissions.query) {
        navigator.permissions.query({ name: 'geolocation' }).then(function (st) {
          if (st.state === 'granted' && state.loc.mode === 'songpa') requestMyLocation(true);
        }).catch(function () {});
      }
    } catch (e) { /* ignore */ }

    refreshAll(false).then(function () {
      // 첫 방문(하루 1회) 오늘의 날씨 팝업
      var seen = false;
      try { seen = !!localStorage.getItem(K.popupPrefix + kstDateKey()); } catch (e) { seen = false; }
      if (!seen && state.weather && state.weather.ok === true) openPopup(true);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
