(() => {
    "use strict";

    // =========================================================================
    // Configuration
    // =========================================================================
    const CONFIG = {
        lat: 41.7370,
        lon: -111.8338,
        refreshSeconds: 60,
        usuJsonPath: "./data/usu-weather.json",
        // Provided UDOT API key (note: client-side keys are visible on static sites;
        // restrict by domain in UDOT if supported, or proxy via GitHub Actions later).
        udotApiKey: "c1dbc11163924ff8952921042bedbdb2",
        cameras: {
            cam1: {
                id: "cam1",
                title: "Main St / US-91 @ 1000 N",
                directUrl: "https://www.udottraffic.utah.gov/map/Cctv/179297",
                matchKeywords: ["1000 N", "US-91", "Main", "Logan"],
            },
            cam2: {
                id: "cam2",
                title: "US-89/91 @ Main St / SR-165",
                directUrl: "https://www.udottraffic.utah.gov/map/Cctv/179626",
            },
        },
        radarUrls: {
            windy:
                "https://embed.windy.com/embed.html?type=map&location=coordinates&metricRain=in&metricTemp=%C2%B0F&metricWind=mph&zoom=9&overlay=radar&product=radar&level=surface&lat=41.7370&lon=-111.8338",
            rainviewer:
                "https://www.rainviewer.com/map.html?loc=41.7370,-111.8338,9&oFa=0&oC=0&oU=0&oCS=1&oF=0&oAP=1&c=3&o=83&lm=1&layer=radar&sm=1&sn=1",
        },
    };

    // State
    let countdown = CONFIG.refreshSeconds;
    let countdownTimer = null;
    let activeModalCamId = null;
    const resolvedCameraUrls = {
        cam1: CONFIG.cameras.cam1.directUrl || "",
        cam2: CONFIG.cameras.cam2.directUrl || "",
    };

    // DOM References
    const refreshBtn = document.getElementById("refresh-all-btn");
    const countdownText = document.getElementById("countdown-text");
    const camsUpdatedBadge = document.getElementById("cams-updated");

    const modal = document.getElementById("cam-modal");
    const modalTitle = document.getElementById("modal-cam-title");
    const modalMeta = document.getElementById("modal-cam-meta");
    const modalImg = document.getElementById("modal-cam-img");
    const modalCloseBtn = document.getElementById("modal-close-btn");
    const modalRefreshBtn = document.getElementById("modal-refresh-btn");

    // =========================================================================
    // Helpers
    // =========================================================================
    function formatTime(date = new Date()) {
        return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" });
    }

    function formatShortHour(isoString) {
        const d = new Date(isoString);
        return d.toLocaleTimeString([], { hour: "numeric" });
    }

    function formatTimestamp(isoString) {
        if (!isoString) return "Unknown";
        const d = new Date(isoString);
        if (Number.isNaN(d.getTime())) return isoString;
        return d.toLocaleString([], {
            month: "short",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit",
        });
    }

    function withCacheBuster(url) {
        const sep = url.includes("?") ? "&" : "?";
        return `${url}${sep}t=${Date.now()}`;
    }

    // =========================================================================
    // 1. USU QANR Local JSON
    // =========================================================================
    async function loadUsuWeather() {
        const stationEl = document.getElementById("usu-station");
        const updatedEl = document.getElementById("usu-updated");
        const placeholderBadge = document.getElementById("usu-placeholder-badge");

        const airTempEl = document.getElementById("kpi-air-temp");
        const dewPointEl = document.getElementById("kpi-dew-point");
        const surfaceTempEl = document.getElementById("kpi-surface-temp");
        const surfaceCard = document.getElementById("surface-card");
        const roadRiskEl = document.getElementById("kpi-road-risk");
        const humidityEl = document.getElementById("kpi-humidity");
        const windSpeedEl = document.getElementById("kpi-wind-speed");
        const windDirEl = document.getElementById("kpi-wind-dir");
        const windGustEl = document.getElementById("kpi-wind-gust");

        try {
            const resp = await fetch(withCacheBuster(CONFIG.usuJsonPath), { cache: "no-store" });
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const data = await resp.json();

            if (data.station) stationEl.textContent = data.station;
            updatedEl.textContent = `Updated: ${formatTimestamp(data.last_updated)}`;
            placeholderBadge.hidden = !data.is_placeholder;

            airTempEl.textContent = data.air_temp_f ?? "--";
            dewPointEl.textContent =
                data.dew_point_f != null ? `Dew point: ${data.dew_point_f}°F` : "Dew point: --";

            const surf = data.surface_temp_f;
            surfaceTempEl.textContent = surf ?? "--";
            if (surf != null && Number(surf) <= 32) {
                surfaceCard.classList.add("is-freezing");
                roadRiskEl.textContent =
                    Number(surf) <= 28 ? "High ice / refreeze risk" : "Near freezing — watch bridges";
            } else {
                surfaceCard.classList.remove("is-freezing");
                roadRiskEl.textContent = surf != null ? "Above freezing" : "Surface feed pending";
            }

            humidityEl.textContent = data.relative_humidity_pct ?? "--";
            windSpeedEl.textContent = data.wind_speed_mph ?? "--";
            windDirEl.textContent = data.wind_direction || "--";
            windGustEl.textContent =
                data.wind_gust_mph != null ? `Gusts: ${data.wind_gust_mph} mph` : "Gusts: --";

            // Render Air & Ground/Surface temperature trend charts
            const history = Array.isArray(data.history) ? data.history : [];
            renderTempChart("air-temp-chart", "air-chart-latest", history, "air_temp_f", "#38bdf8");
            renderTempChart("surface-temp-chart", "surface-chart-latest", history, "surface_temp_f", "#facc15");
        } catch (err) {
            console.error("Failed to load USU weather JSON:", err);
            updatedEl.textContent = "Data unavailable";
            placeholderBadge.hidden = true;
        }
    }

    function renderTempChart(containerId, latestId, history, field, strokeColor) {
        const container = document.getElementById(containerId);
        const latestEl = document.getElementById(latestId);
        if (!container) return;

        const points = history
            .filter((row) => row && row.t && row[field] != null && !Number.isNaN(Number(row[field])))
            .map((row) => ({ t: new Date(row.t), v: Number(row[field]) }))
            .filter((p) => !Number.isNaN(p.t.getTime()));

        if (points.length < 2) {
            if (latestEl) latestEl.textContent = points[0] ? `${points[0].v.toFixed(1)}°F` : "--";
            container.innerHTML = `<div class="loading-box">Collecting temperature history…</div>`;
            return;
        }

        if (latestEl) {
            latestEl.textContent = `${points[points.length - 1].v.toFixed(1)}°F`;
            latestEl.style.color = strokeColor;
        }

        const W = 440;
        const H = 180;
        const padL = 38;
        const padR = 14;
        const padT = 14;
        const padB = 28;
        const plotW = W - padL - padR;
        const plotH = H - padT - padB;

        const vals = points.map((p) => p.v);
        let minV = Math.min(...vals, 32) - 2;
        let maxV = Math.max(...vals, 32) + 2;
        if (maxV - minV < 8) {
            minV -= 3;
            maxV += 3;
        }

        const tMin = points[0].t.getTime();
        const tMax = points[points.length - 1].t.getTime();
        const tSpan = Math.max(1, tMax - tMin);

        const xOf = (t) => padL + ((t.getTime() - tMin) / tSpan) * plotW;
        const yOf = (v) => padT + (1 - (v - minV) / (maxV - minV)) * plotH;

        const polyPoints = points.map((p) => `${xOf(p.t).toFixed(1)},${yOf(p.v).toFixed(1)}`).join(" ");
        const areaPath =
            `M ${xOf(points[0].t).toFixed(1)},${(padT + plotH).toFixed(1)} ` +
            points.map((p) => `L ${xOf(p.t).toFixed(1)},${yOf(p.v).toFixed(1)}`).join(" ") +
            ` L ${xOf(points[points.length - 1].t).toFixed(1)},${(padT + plotH).toFixed(1)} Z`;

        const freezeY = yOf(32).toFixed(1);
        const midV = ((minV + maxV) / 2).toFixed(0);
        const startLabel = formatShortHour(points[0].t.toISOString());
        const midLabel = formatShortHour(points[Math.floor(points.length / 2)].t.toISOString());
        const endLabel = formatShortHour(points[points.length - 1].t.toISOString());
        const gradId = `${containerId}-grad`;

        const lastPt = points[points.length - 1];
        const dots = points
            .map((p, idx) => {
                const isLast = idx === points.length - 1;
                const r = isLast ? 4.5 : 2.6;
                return `<circle cx="${xOf(p.t).toFixed(1)}" cy="${yOf(p.v).toFixed(1)}" r="${r}" fill="${strokeColor}" />`;
            })
            .join("");

        container.innerHTML = `
            <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
                <defs>
                    <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stop-color="${strokeColor}" stop-opacity="0.28" />
                        <stop offset="100%" stop-color="${strokeColor}" stop-opacity="0.02" />
                    </linearGradient>
                </defs>
                <!-- Horizontal grid -->
                <line x1="${padL}" y1="${padT}" x2="${W - padR}" y2="${padT}" stroke="rgba(148,163,184,0.16)" stroke-width="1" />
                <line x1="${padL}" y1="${(padT + plotH / 2).toFixed(1)}" x2="${W - padR}" y2="${(padT + plotH / 2).toFixed(1)}" stroke="rgba(148,163,184,0.12)" stroke-width="1" />
                <line x1="${padL}" y1="${padT + plotH}" x2="${W - padR}" y2="${padT + plotH}" stroke="rgba(148,163,184,0.22)" stroke-width="1" />
                <!-- 32°F freezing reference -->
                <line x1="${padL}" y1="${freezeY}" x2="${W - padR}" y2="${freezeY}" stroke="rgba(125,211,252,0.55)" stroke-width="1.2" stroke-dasharray="5 4" />
                <text x="${padL - 5}" y="${Number(freezeY) + 3}" text-anchor="end" fill="#7dd3fc" font-size="9.5" font-weight="700">32°</text>
                <!-- Y axis labels -->
                <text x="${padL - 5}" y="${padT + 4}" text-anchor="end" fill="#94a3b8" font-size="10">${maxV.toFixed(0)}°</text>
                <text x="${padL - 5}" y="${(padT + plotH / 2 + 3).toFixed(1)}" text-anchor="end" fill="#94a3b8" font-size="10">${midV}°</text>
                <text x="${padL - 5}" y="${padT + plotH}" text-anchor="end" fill="#94a3b8" font-size="10">${minV.toFixed(0)}°</text>
                <!-- Area & line -->
                <path d="${areaPath}" fill="url(#${gradId})" />
                <polyline fill="none" stroke="${strokeColor}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" points="${polyPoints}" />
                ${dots}
                <!-- X axis labels -->
                <text x="${padL}" y="${H - 8}" text-anchor="start" fill="#94a3b8" font-size="10">${escapeHtml(startLabel)}</text>
                <text x="${(padL + plotW / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="#94a3b8" font-size="10">${escapeHtml(midLabel)}</text>
                <text x="${W - padR}" y="${H - 8}" text-anchor="end" fill="#94a3b8" font-size="10">${escapeHtml(endLabel)}</text>
            </svg>
        `;
    }

    // =========================================================================
    // 2. UDOT Traffic Cameras
    // =========================================================================
    async function resolveCam1UrlFromApi() {
        if (resolvedCameraUrls.cam1) return resolvedCameraUrls.cam1;

        const statusEl = document.getElementById("cam1-status");
        const fallbackEl = document.getElementById("cam1-fallback");
        const apiUrl = `https://www.udottraffic.utah.gov/api/v2/get/cameras?key=${encodeURIComponent(
            CONFIG.udotApiKey
        )}&format=json`;

        try {
            const resp = await fetch(apiUrl);
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const cameras = await resp.json();

            if (!Array.isArray(cameras)) throw new Error("Unexpected API payload");

            // Find the best match for Main St / US-91 @ 1000 N in Logan
            const match = cameras.find((cam) => {
                const text = `${cam.Location || ""} ${cam.Roadway || ""} ${cam.Name || ""}`.toLowerCase();
                return (
                    text.includes("1000 n") &&
                    (text.includes("main") || text.includes("us-91") || text.includes("91") || text.includes("logan"))
                );
            }) || cameras.find((cam) => {
                const text = `${cam.Location || ""} ${cam.Roadway || ""} ${cam.Name || ""}`.toLowerCase();
                return text.includes("logan") && text.includes("main");
            });

            if (match && Array.isArray(match.Views) && match.Views.length > 0 && match.Views[0].Url) {
                resolvedCameraUrls.cam1 = match.Views[0].Url;
                statusEl.textContent = match.Location || "UDOT Live Snapshot";
                return resolvedCameraUrls.cam1;
            }

            throw new Error("Camera match not found in UDOT response");
        } catch (err) {
            console.warn("UDOT API lookup for cam1 failed:", err);
            statusEl.textContent = "API blocked or unavailable — paste direct URL in weather.js";
            fallbackEl.hidden = false;
            fallbackEl.querySelector("p").textContent =
                "Could not auto-fetch Main St / US-91 @ 1000 N from the browser (CORS or no match). You can add the direct CCTV image URL in weather.js.";
            return "";
        }
    }

    function updateCameraImage(camId, baseUrl) {
        const img = document.getElementById(`${camId}-img`);
        const fallback = document.getElementById(`${camId}-fallback`);
        if (!img || !baseUrl) return;

        const busted = withCacheBuster(baseUrl);
        img.onload = () => {
            img.hidden = false;
            if (fallback) fallback.hidden = true;
        };
        img.onerror = () => {
            img.hidden = true;
            if (fallback) fallback.hidden = false;
        };
        img.src = busted;

        if (activeModalCamId === camId && modalImg) {
            modalImg.src = busted;
            modalMeta.textContent = `Refreshed at ${formatTime()}`;
        }
    }

    async function refreshCameras() {
        const cam1Url = await resolveCam1UrlFromApi();
        if (cam1Url) updateCameraImage("cam1", cam1Url);

        if (resolvedCameraUrls.cam2) {
            updateCameraImage("cam2", resolvedCameraUrls.cam2);
        }

        camsUpdatedBadge.textContent = `Snapshots: ${formatTime()}`;
    }

    // Modal handlers
    function openCameraModal(camId) {
        const cam = CONFIG.cameras[camId];
        const baseUrl = resolvedCameraUrls[camId];
        if (!cam || !baseUrl) return;

        activeModalCamId = camId;
        modalTitle.textContent = cam.title;
        modalMeta.textContent = `Refreshed at ${formatTime()}`;
        modalImg.src = withCacheBuster(baseUrl);
        modal.hidden = false;
        document.body.style.overflow = "hidden";
    }

    function closeCameraModal() {
        activeModalCamId = null;
        modal.hidden = true;
        document.body.style.overflow = "";
    }

    document.querySelectorAll(".cam-card").forEach((card) => {
        const camId = card.dataset.camId;
        card.addEventListener("click", () => openCameraModal(camId));
        card.addEventListener("keydown", (e) => {
            if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                openCameraModal(camId);
            }
        });
    });

    modalCloseBtn.addEventListener("click", closeCameraModal);
    modalRefreshBtn.addEventListener("click", () => {
        if (activeModalCamId && resolvedCameraUrls[activeModalCamId]) {
            updateCameraImage(activeModalCamId, resolvedCameraUrls[activeModalCamId]);
        }
    });
    modal.addEventListener("click", (e) => {
        if (e.target.dataset.closeModal === "true") closeCameraModal();
    });
    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && !modal.hidden) closeCameraModal();
    });

    // =========================================================================
    // 3. Radar Toggle
    // =========================================================================
    const radarIframe = document.getElementById("radar-iframe");
    document.querySelectorAll(".radar-toggle .toggle-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
            const key = btn.dataset.radar;
            if (!CONFIG.radarUrls[key]) return;

            document.querySelectorAll(".radar-toggle .toggle-btn").forEach((b) => {
                b.classList.remove("active");
                b.setAttribute("aria-selected", "false");
            });
            btn.classList.add("active");
            btn.setAttribute("aria-selected", "true");
            radarIframe.src = CONFIG.radarUrls[key];
        });
    });

    // =========================================================================
    // 4. National Weather Service API (Alerts, Next 12 Hours, 7-Day)
    // =========================================================================
    async function loadNwsAlerts() {
        const container = document.getElementById("alerts-container");
        const url = `https://api.weather.gov/alerts/active?point=${CONFIG.lat},${CONFIG.lon}`;

        try {
            const resp = await fetch(url, { headers: { Accept: "application/geo+json" } });
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const data = await resp.json();
            const features = data.features || [];

            if (features.length === 0) {
                container.innerHTML = `<div class="alert-calm">No active NWS weather alerts for Logan, UT.</div>`;
                return;
            }

            container.innerHTML = features
                .map((f) => {
                    const p = f.properties || {};
                    const severity = (p.severity || "").toLowerCase();
                    const cls = severity === "extreme" || severity === "severe" ? "alert-card severe" : "alert-card";
                    const title = p.event || "Weather Alert";
                    const headline = p.headline || p.description || "";
                    return `
                        <div class="${cls}">
                            <div class="alert-title">${escapeHtml(title)}</div>
                            <p class="alert-desc">${escapeHtml(headline)}</p>
                        </div>
                    `;
                })
                .join("");
        } catch (err) {
            console.warn("NWS alerts failed:", err);
            container.innerHTML = `<div class="alert-calm">Unable to check NWS alerts right now.</div>`;
        }
    }

    async function loadNwsForecast() {
        const hourlyGrid = document.getElementById("hourly-grid");
        const dailyGrid = document.getElementById("daily-grid");
        const hourlyStatus = document.getElementById("nws-hourly-status");
        const dailyStatus = document.getElementById("nws-daily-status");

        try {
            const pointResp = await fetch(`https://api.weather.gov/points/${CONFIG.lat},${CONFIG.lon}`, {
                headers: { Accept: "application/geo+json" },
            });
            if (!pointResp.ok) throw new Error(`Points HTTP ${pointResp.status}`);
            const pointData = await pointResp.json();
            const props = pointData.properties || {};

            const [hourlyResp, dailyResp] = await Promise.all([
                fetch(props.forecastHourly, { headers: { Accept: "application/geo+json" } }),
                fetch(props.forecast, { headers: { Accept: "application/geo+json" } }),
            ]);

            if (!hourlyResp.ok || !dailyResp.ok) throw new Error("Forecast fetch failed");

            const hourlyData = await hourlyResp.json();
            const dailyData = await dailyResp.json();

            const next12 = (hourlyData.properties?.periods || []).slice(0, 12);
            hourlyGrid.innerHTML = next12
                .map((p) => {
                    const precip = p.probabilityOfPrecipitation?.value ?? 0;
                    return `
                        <div class="hour-card">
                            <span class="hour-time">${escapeHtml(formatShortHour(p.startTime))}</span>
                            <span class="hour-temp">${p.temperature}&deg;</span>
                            <span class="hour-precip">${precip}% precip</span>
                            <span class="hour-short">${escapeHtml(p.shortForecast || "")}</span>
                        </div>
                    `;
                })
                .join("");
            hourlyStatus.textContent = `Updated ${formatTime()}`;

            const periods = (dailyData.properties?.periods || []).slice(0, 14);
            dailyGrid.innerHTML = periods
                .map((p) => {
                    return `
                        <div class="day-card">
                            <span class="day-name">${escapeHtml(p.name)}</span>
                            <span class="day-temp">${p.temperature}&deg;${escapeHtml(p.temperatureUnit || "F")}</span>
                            <span class="day-desc">${escapeHtml(p.shortForecast || "")} &bull; Wind ${escapeHtml(p.windSpeed || "")} ${escapeHtml(p.windDirection || "")}</span>
                        </div>
                    `;
                })
                .join("");
            dailyStatus.textContent = `Updated ${formatTime()}`;
        } catch (err) {
            console.error("NWS forecast failed:", err);
            hourlyGrid.innerHTML = `<div class="loading-box">Unable to load NWS hourly forecast.</div>`;
            dailyGrid.innerHTML = `<div class="loading-box">Unable to load NWS 7-day forecast.</div>`;
        }
    }

    function escapeHtml(str) {
        return String(str)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    // =========================================================================
    // 5. Refresh Controller & 60s Countdown
    // =========================================================================
    async function refreshAll() {
        refreshBtn.classList.add("is-loading");
        refreshBtn.disabled = true;
        countdown = CONFIG.refreshSeconds;
        countdownText.textContent = `Refreshing…`;

        await Promise.allSettled([
            loadUsuWeather(),
            refreshCameras(),
            loadNwsAlerts(),
            loadNwsForecast(),
        ]);

        refreshBtn.classList.remove("is-loading");
        refreshBtn.disabled = false;
        countdownText.textContent = `Next refresh in ${countdown}s`;
    }

    function startAutoRefreshTimer() {
        if (countdownTimer) clearInterval(countdownTimer);
        countdownTimer = setInterval(() => {
            countdown -= 1;
            if (countdown <= 0) {
                refreshAll();
            } else {
                countdownText.textContent = `Next refresh in ${countdown}s`;
            }
        }, 1000);
    }

    refreshBtn.addEventListener("click", () => {
        refreshAll();
    });

    // Initial load
    refreshAll();
    startAutoRefreshTimer();
})();
