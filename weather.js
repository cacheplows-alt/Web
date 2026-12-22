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
    // 1. USU QANR Live Highcharts API (with local JSON fallback)
    // =========================================================================
    const USU_CHART_API = "https://campusweather1.uwrl.usu.edu/Charts/Get-HC-main.php";
    const COMPASS = [
        "N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE",
        "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW",
    ];
    const hcInstances = {};

    function degToCompass(deg) {
        if (deg == null || Number.isNaN(Number(deg))) return "--";
        return COMPASS[Math.round(Number(deg) / 22.5) % 16];
    }

    function calcRelativeHumidity(tempF, dewF) {
        if (tempF == null || dewF == null) return null;
        const tC = ((Number(tempF) - 32) * 5) / 9;
        const dC = ((Number(dewF) - 32) * 5) / 9;
        const a = 17.625;
        const b = 243.04;
        const rh = 100 * Math.exp((a * dC) / (b + dC) - (a * tC) / (b + tC));
        return Math.max(0, Math.min(100, Math.round(rh)));
    }

    function getLatestPoint(chartJson, nameSubstring) {
        if (!chartJson || !Array.isArray(chartJson.series)) return null;
        const needle = nameSubstring.toLowerCase();
        const series = chartJson.series.find((s) =>
            String(s.name || "").toLowerCase().includes(needle)
        );
        if (!series || !Array.isArray(series.data)) return null;
        for (let i = series.data.length - 1; i >= 0; i -= 1) {
            const pt = series.data[i];
            if (Array.isArray(pt) && pt.length >= 2 && pt[1] != null) {
                return { ts: pt[0], value: Number(pt[1]), name: series.name };
            }
        }
        return null;
    }

    function renderUsuHighchart(containerId, chartJson, fallbackTitle) {
        const container = document.getElementById(containerId);
        if (!container) return;
        if (typeof Highcharts === "undefined") {
            container.innerHTML = `<div class="loading-box">Highcharts library failed to load.</div>`;
            return;
        }

        Highcharts.setOptions({ time: { useUTC: false } });

        // Clone and apply high-contrast dark mode theme on top of USU's direct chart config
        const darkOpts = {
            chart: {
                ...(chartJson.chart || {}),
                renderTo: containerId,
                backgroundColor: "transparent",
                zoomType: "x",
                style: { fontFamily: "Inter, system-ui, sans-serif" },
            },
            title: { text: fallbackTitle || chartJson.title?.text || "", style: { color: "#e2e8f0", fontSize: "13px", fontWeight: "600" } },
            credits: { enabled: false },
            xAxis: {
                ...(chartJson.xAxis || {}),
                type: "datetime",
                gridLineColor: "rgba(148,163,184,0.12)",
                lineColor: "rgba(148,163,184,0.28)",
                tickColor: "rgba(148,163,184,0.28)",
                labels: { style: { color: "#94a3b8", fontSize: "11px" } },
            },
            yAxis: (Array.isArray(chartJson.yAxis) ? chartJson.yAxis : [chartJson.yAxis || {}]).map((ax) => ({
                ...ax,
                gridLineColor: "rgba(148,163,184,0.14)",
                labels: { ...(ax.labels || {}), style: { color: "#94a3b8", fontSize: "11px" } },
                title: { ...(ax.title || {}), style: { color: "#94a3b8", fontSize: "11px" } },
            })),
            legend: {
                ...(chartJson.legend || {}),
                itemStyle: { color: "#cbd5e1", fontSize: "11px", fontWeight: "600" },
                itemHoverStyle: { color: "#38bdf8" },
                itemHiddenStyle: { color: "#475569" },
            },
            tooltip: {
                ...(chartJson.tooltip || {}),
                shared: true,
                useHTML: true,
                backgroundColor: "rgba(15, 23, 42, 0.95)",
                borderColor: "rgba(56, 189, 248, 0.45)",
                style: { color: "#f8fafc", fontSize: "12px" },
                xDateFormat: "%a, %b %e %l:%M %p",
                valueDecimals: 1,
            },
            plotOptions: {
                ...(chartJson.plotOptions || {}),
                series: {
                    ...(chartJson.plotOptions?.series || {}),
                    lineWidth: 2,
                    marker: { enabled: false },
                },
            },
            series: (chartJson.series || []).map((s) => {
                const isZero = String(s.name || "").toLowerCase() === "zero";
                if (isZero) {
                    return {
                        ...s,
                        color: "#7dd3fc",
                        dashStyle: "Dash",
                        lineWidth: 1.5,
                        enableMouseTracking: false,
                    };
                }
                return s;
            }),
        };

        if (hcInstances[containerId]) {
            hcInstances[containerId].destroy();
        }
        hcInstances[containerId] = new Highcharts.Chart(darkOpts);
    }

    async function fetchUsuChart(chartId) {
        const url = withCacheBuster(`${USU_CHART_API}?chart=${chartId}&units=US`);
        const resp = await fetch(url, { cache: "no-store" });
        if (!resp.ok) throw new Error(`USU chart ${chartId} HTTP ${resp.status}`);
        return resp.json();
    }

    function applyKpis({ airTemp, dewPoint, surfaceTemp, humidity, windSpeed, windDir, updatedTs, isPlaceholder }) {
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
        const airLatestEl = document.getElementById("air-chart-latest");
        const surfLatestEl = document.getElementById("surface-chart-latest");

        updatedEl.textContent = updatedTs ? `Updated: ${formatTimestamp(updatedTs)}` : "Live";
        placeholderBadge.hidden = !isPlaceholder;

        airTempEl.textContent = airTemp != null ? Number(airTemp).toFixed(1) : "--";
        if (airLatestEl) {
            airLatestEl.textContent = airTemp != null ? `${Number(airTemp).toFixed(1)}°F` : "--";
            airLatestEl.style.color = "#38bdf8";
        }
        dewPointEl.textContent = dewPoint != null ? `Dew point: ${Number(dewPoint).toFixed(1)}°F` : "Dew point: --";

        surfaceTempEl.textContent = surfaceTemp != null ? Number(surfaceTemp).toFixed(1) : "--";
        if (surfLatestEl) {
            surfLatestEl.textContent = surfaceTemp != null ? `${Number(surfaceTemp).toFixed(1)}°F` : "--";
            surfLatestEl.style.color = "#facc15";
        }
        if (surfaceTemp != null && Number(surfaceTemp) <= 32) {
            surfaceCard.classList.add("is-freezing");
            roadRiskEl.textContent =
                Number(surfaceTemp) <= 28 ? "High ice / refreeze risk" : "Near freezing — watch bridges";
        } else {
            surfaceCard.classList.remove("is-freezing");
            roadRiskEl.textContent = surfaceTemp != null ? "Above freezing" : "Surface feed pending";
        }

        humidityEl.textContent = humidity != null ? humidity : "--";
        windSpeedEl.textContent = windSpeed != null ? Number(windSpeed).toFixed(1) : "--";
        windDirEl.textContent = windDir || "--";
        windGustEl.textContent = "Live USU campus station";
    }

    async function loadUsuWeather() {
        try {
            const [airRes, surfRes, dpRes, wdRes] = await Promise.allSettled([
                fetchUsuChart(61),
                fetchUsuChart(121),
                fetchUsuChart(49),
                fetchUsuChart(136),
            ]);

            const airChart = airRes.status === "fulfilled" ? airRes.value : null;
            const surfChart = surfRes.status === "fulfilled" ? surfRes.value : null;
            const dpChart = dpRes.status === "fulfilled" ? dpRes.value : null;
            const wdChart = wdRes.status === "fulfilled" ? wdRes.value : null;

            if (!airChart && !surfChart) {
                throw new Error("Both live USU chart endpoints failed");
            }

            if (airChart) renderUsuHighchart("air-temp-chart", airChart, "USU Air Temperature (All Stations)");
            if (surfChart) renderUsuHighchart("surface-temp-chart", surfChart, "USU Surface & Air Temperature");

            const airPt = getLatestPoint(airChart, "campus") || getLatestPoint(surfChart, "air temperature");
            const irWestPt = getLatestPoint(surfChart, "ir west");
            const irEastPt = getLatestPoint(surfChart, "ir east");
            const windSpeedPt = getLatestPoint(surfChart, "wind speed");
            const dpTempPt = getLatestPoint(dpChart, "temperature");
            const dewPt = getLatestPoint(dpChart, "dewpoint");
            const wdPt = getLatestPoint(wdChart, "campus");

            const surfVals = [irWestPt?.value, irEastPt?.value].filter((v) => v != null);
            const surfaceAvg = surfVals.length > 0 ? surfVals.reduce((a, b) => a + b, 0) / surfVals.length : null;
            const airTemp = airPt?.value ?? dpTempPt?.value ?? null;
            const dewPoint = dewPt?.value ?? null;
            const humidity = calcRelativeHumidity(airTemp, dewPoint);
            const latestTsMs = Math.max(airPt?.ts || 0, irWestPt?.ts || 0, irEastPt?.ts || 0);

            applyKpis({
                airTemp,
                dewPoint,
                surfaceTemp: surfaceAvg,
                humidity,
                windSpeed: windSpeedPt?.value ?? null,
                windDir: wdPt ? degToCompass(wdPt.value) : "--",
                updatedTs: latestTsMs ? new Date(latestTsMs).toISOString() : null,
                isPlaceholder: false,
            });
        } catch (liveErr) {
            console.warn("Live USU chart API unavailable, falling back to local JSON:", liveErr);
            try {
                const resp = await fetch(withCacheBuster(CONFIG.usuJsonPath), { cache: "no-store" });
                if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
                const data = await resp.json();
                applyKpis({
                    airTemp: data.air_temp_f,
                    dewPoint: data.dew_point_f,
                    surfaceTemp: data.surface_temp_f,
                    humidity: data.relative_humidity_pct,
                    windSpeed: data.wind_speed_mph,
                    windDir: data.wind_direction,
                    updatedTs: data.last_updated,
                    isPlaceholder: Boolean(data.is_placeholder),
                });
            } catch (jsonErr) {
                console.error("Failed to load fallback USU weather JSON:", jsonErr);
                document.getElementById("usu-updated").textContent = "Data unavailable";
            }
        }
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
