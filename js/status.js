// Shared status bar: KP colors, weather + KP index (from the Pi), CPU temp, sessionStorage cache

// "Don't count me": ?me=1 sets cookie rt_me=1 (1 year), ?me=0 clears it.
// Apache (SetEnvIf Cookie "rt_me=1" rt_me) then logs those requests separately.
// The ?me param is removed from the address bar so a shared/bookmarked link can't opt other people out.
(function() {
    try {
        const params = new URLSearchParams(location.search);
        const me = params.get('me');
        if (me !== '1' && me !== '0') return;
        const secure = location.protocol === 'https:' ? '; Secure' : '';
        document.cookie = me === '1'
            ? `rt_me=1; Max-Age=31536000; Path=/; SameSite=Lax${secure}`
            : `rt_me=; Max-Age=0; Path=/; SameSite=Lax${secure}`;
        params.delete('me');
        const qs = params.toString();
        history.replaceState(history.state, '', location.pathname + (qs ? '?' + qs : '') + location.hash);
    } catch (e) {}
})();

const KP_COLORS = {
    0: { color: '#2ecc71', label: 'Quiet' },
    1: { color: '#2ecc71', label: 'Quiet' },
    2: { color: '#2ecc71', label: 'Quiet' },
    3: { color: '#f1c40f', label: 'Unsettled' },
    4: { color: '#f39c12', label: 'Active' },
    5: { color: '#e67e22', label: 'Minor Storm' },
    6: { color: '#e74c3c', label: 'Moderate Storm' },
    7: { color: '#c0392b', label: 'Strong Storm' },
    8: { color: '#8e44ad', label: 'Severe Storm' },
    9: { color: '#6c3483', label: 'Extreme Storm' }
};

async function updateCpuTemp() {
    try {
        const response = await fetch('/api/stats.json');
        const data = await response.json();
        if (data.thermal?.cpu_temp) {
            const temp = Math.round(parseFloat(data.thermal.cpu_temp.replace('\u00b0C', '')));
            document.getElementById('cpu-temp').textContent = temp;
            try { sessionStorage.setItem('rt_cpu', JSON.stringify({ temp })); } catch(e) {}
        }
    } catch (_) {}
}

// Weather + Kp come from the Pi's own telemetry file (scripts/telemetry_stats.py fetches
// Open-Meteo and NOAA every 15 minutes), so a visit never makes the browser contact anyone else.
function weatherIcon(code) {
    if (code === 0)  return '☀️';
    if (code <= 3)   return '⛅';
    if (code <= 48)  return '🌫️';
    if (code <= 67)  return '🌧️';
    if (code <= 77)  return '🌨️';
    if (code <= 82)  return '🌦️';
    if (code >= 95)  return '⛈️';
    return '⛅';
}

async function updateSky() {
    try {
        const response = await fetch('/data/telemetry.json', { cache: 'no-store' });
        const sky = (await response.json()).sky || {};
        if (typeof sky.temp === 'number') {
            const temp = Math.round(sky.temp);
            const icon = weatherIcon(sky.weather_code);
            document.getElementById('weather-temp').textContent = temp;
            document.getElementById('weather-icon').textContent = icon;
            try { sessionStorage.setItem('rt_weather', JSON.stringify({ temp: String(temp), icon })); } catch(e) {}
        }
        if (typeof sky.kp_now === 'number') {
            const kpClamped = Math.min(9, Math.max(0, sky.kp_now));
            const colorData = KP_COLORS[Math.round(kpClamped)];
            const circle = document.querySelector('.kp-circle');
            if (circle) circle.style.setProperty('--kp-color', colorData.color);
            const kpEl = document.getElementById('kp-value');
            if (kpEl) kpEl.textContent = kpClamped.toFixed(1);
            try { sessionStorage.setItem('rt_kp', JSON.stringify({ value: kpClamped.toFixed(1), color: colorData.color, label: colorData.label })); } catch(e) {}
        }
    } catch (_) {}
}

// Restore status bar from cache instantly before fetching fresh data
(function() {
    try {
        const w = sessionStorage.getItem('rt_weather');
        if (w) { const d = JSON.parse(w); document.getElementById('weather-temp').textContent = d.temp; document.getElementById('weather-icon').textContent = d.icon; }
        const k = sessionStorage.getItem('rt_kp');
        if (k) { const d = JSON.parse(k); const c = document.querySelector('.kp-circle'); if (c) c.style.setProperty('--kp-color', d.color); const el = document.getElementById('kp-value'); if (el) el.textContent = d.value; }
        const c = sessionStorage.getItem('rt_cpu');
        if (c) { const d = JSON.parse(c); document.getElementById('cpu-temp').textContent = d.temp; }
    } catch(e) {}
})();

updateCpuTemp();
updateSky();
setInterval(updateCpuTemp, 30000);
setInterval(updateSky, 300000);
