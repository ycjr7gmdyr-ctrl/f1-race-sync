const API_ROOT = "https://api.jolpi.ca/ergast/f1";
const CACHE_KEY = "f1-race-sync-cache";
const REFRESH_MS = 5 * 60 * 1000;

const els = {
  syncButton: document.querySelector("#syncButton"),
  syncState: document.querySelector("#syncState"),
  lastSync: document.querySelector("#lastSync"),
  nextRaceName: document.querySelector("#nextRaceName"),
  nextRaceMeta: document.querySelector("#nextRaceMeta"),
  lastWinner: document.querySelector("#lastWinner"),
  lastRaceMeta: document.querySelector("#lastRaceMeta"),
  seasonProgress: document.querySelector("#seasonProgress"),
  seasonMeta: document.querySelector("#seasonMeta"),
  driverStandings: document.querySelector("#driverStandings"),
  constructorStandings: document.querySelector("#constructorStandings"),
  scheduleList: document.querySelector("#scheduleList"),
  raceSelect: document.querySelector("#raceSelect"),
  selectedRaceTitle: document.querySelector("#selectedRaceTitle"),
  raceResults: document.querySelector("#raceResults"),
};

let appState = {
  schedule: [],
  latestResult: null,
  driverStandings: [],
  constructorStandings: [],
  selectedRound: "",
  raceResultsByRound: {},
  syncedAt: null,
};

function endpoint(path) {
  return `${API_ROOT}/${path}.json`;
}

async function getJson(path) {
  const response = await fetch(endpoint(path), {
    headers: { accept: "application/json" },
  });

  if (!response.ok) {
    throw new Error(`数据源返回 ${response.status}`);
  }

  return response.json();
}

function racesFrom(data) {
  return data?.MRData?.RaceTable?.Races ?? [];
}

function standingsFrom(data, key) {
  const lists = data?.MRData?.StandingsTable?.StandingsLists ?? [];
  return lists[0]?.[key] ?? [];
}

function formatDate(date, time) {
  if (!date) return "时间待定";
  const value = new Date(`${date}T${time || "00:00:00Z"}`);
  if (Number.isNaN(value.getTime())) return date;
  return new Intl.DateTimeFormat("zh-CN", {
    month: "short",
    day: "numeric",
    hour: time ? "2-digit" : undefined,
    minute: time ? "2-digit" : undefined,
  }).format(value);
}

function fullDate(date, time) {
  if (!date) return "时间待定";
  const value = new Date(`${date}T${time || "00:00:00Z"}`);
  if (Number.isNaN(value.getTime())) return date;
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: time ? "2-digit" : undefined,
    minute: time ? "2-digit" : undefined,
  }).format(value);
}

function driverName(driver) {
  return `${driver?.givenName ?? ""} ${driver?.familyName ?? ""}`.trim() || "未知车手";
}

function findNextRace(schedule) {
  const now = Date.now();
  return schedule.find((race) => {
    const startsAt = new Date(`${race.date}T${race.time || "23:59:59Z"}`).getTime();
    return Number.isFinite(startsAt) && startsAt >= now;
  });
}

function setStatus(text, type = "idle") {
  els.syncState.textContent = text;
  els.syncState.classList.toggle("is-live", type === "live");
  els.syncState.classList.toggle("is-error", type === "error");
}

function saveCache() {
  localStorage.setItem(CACHE_KEY, JSON.stringify(appState));
}

function loadCache() {
  try {
    const cached = JSON.parse(localStorage.getItem(CACHE_KEY));
    if (cached?.schedule?.length) {
      appState = {
        ...appState,
        ...cached,
        raceResultsByRound: cached.raceResultsByRound ?? {},
      };
      render();
      setStatus("已载入缓存", "live");
    }
  } catch {
    localStorage.removeItem(CACHE_KEY);
  }
}

async function syncData() {
  els.syncButton.disabled = true;
  setStatus("同步中");

  try {
    const [scheduleData, latestData, driversData, constructorsData] = await Promise.all([
      getJson("current"),
      getJson("current/last/results"),
      getJson("current/driverStandings"),
      getJson("current/constructorStandings"),
    ]);

    const schedule = racesFrom(scheduleData);
    const latestRace = racesFrom(latestData)[0] ?? null;
    const selectedRound =
      appState.selectedRound || latestRace?.round || schedule[0]?.round || "";

    appState = {
      ...appState,
      schedule,
      latestResult: latestRace,
      driverStandings: standingsFrom(driversData, "DriverStandings"),
      constructorStandings: standingsFrom(constructorsData, "ConstructorStandings"),
      selectedRound,
      syncedAt: new Date().toISOString(),
    };

    if (selectedRound) {
      await loadRaceResult(selectedRound, false);
    }

    saveCache();
    render();
    setStatus("已同步", "live");
  } catch (error) {
    console.error(error);
    setStatus("同步失败", "error");
    if (!appState.schedule.length) {
      showEmpty(els.scheduleList, "接口暂时不可用，稍后点同步重试。");
    }
  } finally {
    els.syncButton.disabled = false;
  }
}

async function loadRaceResult(round, shouldRender = true) {
  appState.selectedRound = round;

  if (!appState.raceResultsByRound[round]) {
    const data = await getJson(`current/${round}/results`);
    appState.raceResultsByRound[round] = racesFrom(data)[0] ?? null;
    saveCache();
  }

  if (shouldRender) {
    renderRaceResults();
  }
}

function showEmpty(container, text) {
  container.innerHTML = `<div class="empty-state">${text}</div>`;
}

function renderHero() {
  const nextRace = findNextRace(appState.schedule);
  const completed = appState.schedule.filter((race) => {
    const startsAt = new Date(`${race.date}T${race.time || "23:59:59Z"}`).getTime();
    return Number.isFinite(startsAt) && startsAt < Date.now();
  }).length;

  els.nextRaceName.textContent = nextRace?.raceName ?? "赛季赛历待更新";
  els.nextRaceMeta.textContent = nextRace
    ? `${nextRace.Circuit?.Location?.country ?? ""} · ${fullDate(nextRace.date, nextRace.time)}`
    : "当前数据源未返回下一场比赛";

  const winner = appState.latestResult?.Results?.[0];
  els.lastWinner.textContent = winner ? driverName(winner.Driver) : "暂无完赛结果";
  els.lastRaceMeta.textContent = appState.latestResult
    ? `${appState.latestResult.raceName} · ${winner?.Constructor?.name ?? "车队待定"}`
    : "等待上一站数据";

  els.seasonProgress.textContent = `${completed} / ${appState.schedule.length || "--"}`;
  els.seasonMeta.textContent = appState.schedule.length
    ? "已根据当前日期估算完成进度"
    : "等待赛历数据";
}

function renderStandings() {
  if (!appState.driverStandings.length) {
    showEmpty(els.driverStandings, "暂无车手积分数据。");
  } else {
    els.driverStandings.innerHTML = appState.driverStandings
      .slice(0, 10)
      .map((entry) => {
        const team = entry.Constructors?.[0]?.name ?? "未知车队";
        return `
          <div class="standing-row">
            <span class="rank">${entry.position}</span>
            <div>
              <div class="primary">${driverName(entry.Driver)}</div>
              <div class="secondary">${team} · ${entry.wins} 胜</div>
            </div>
            <span class="points">${entry.points} 分</span>
          </div>
        `;
      })
      .join("");
  }

  if (!appState.constructorStandings.length) {
    showEmpty(els.constructorStandings, "暂无车队积分数据。");
  } else {
    els.constructorStandings.innerHTML = appState.constructorStandings
      .slice(0, 10)
      .map((entry) => `
        <div class="standing-row">
          <span class="rank">${entry.position}</span>
          <div>
            <div class="primary">${entry.Constructor?.name ?? "未知车队"}</div>
            <div class="secondary">${entry.wins} 胜</div>
          </div>
          <span class="points">${entry.points} 分</span>
        </div>
      `)
      .join("");
  }
}

function renderSchedule() {
  if (!appState.schedule.length) {
    els.raceSelect.innerHTML = "";
    showEmpty(els.scheduleList, "暂无赛历数据。");
    return;
  }

  els.raceSelect.innerHTML = appState.schedule
    .map((race) => `
      <option value="${race.round}" ${race.round === appState.selectedRound ? "selected" : ""}>
        R${race.round} ${race.raceName}
      </option>
    `)
    .join("");

  els.scheduleList.innerHTML = appState.schedule
    .map((race) => {
      const location = [
        race.Circuit?.Location?.locality,
        race.Circuit?.Location?.country,
      ].filter(Boolean).join(", ");
      return `
        <div class="schedule-row">
          <span class="rank">R${race.round}</span>
          <div>
            <div class="primary">${race.raceName}</div>
            <div class="secondary">${race.Circuit?.circuitName ?? ""} · ${location}</div>
          </div>
          <time class="points">${formatDate(race.date, race.time)}</time>
        </div>
      `;
    })
    .join("");
}

function renderRaceResults() {
  const race = appState.raceResultsByRound[appState.selectedRound];
  els.selectedRaceTitle.textContent = race?.raceName ?? "单站结果";

  if (!race?.Results?.length) {
    els.raceResults.innerHTML = `
      <tr>
        <td colspan="4">这场比赛暂无正赛结果。</td>
      </tr>
    `;
    return;
  }

  els.raceResults.innerHTML = race.Results.slice(0, 12)
    .map((entry) => `
      <tr>
        <td>${entry.position}</td>
        <td>${driverName(entry.Driver)}</td>
        <td>${entry.Constructor?.name ?? "未知车队"}</td>
        <td>${entry.points}</td>
      </tr>
    `)
    .join("");
}

function render() {
  renderHero();
  renderStandings();
  renderSchedule();
  renderRaceResults();

  els.lastSync.textContent = appState.syncedAt
    ? `上次同步：${new Intl.DateTimeFormat("zh-CN", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      }).format(new Date(appState.syncedAt))}`
    : "尚未同步";
}

els.syncButton.addEventListener("click", syncData);
els.raceSelect.addEventListener("change", async (event) => {
  setStatus("读取单站结果");
  try {
    await loadRaceResult(event.target.value);
    setStatus("已同步", "live");
  } catch (error) {
    console.error(error);
    setStatus("单站结果失败", "error");
  }
});

loadCache();
syncData();
setInterval(syncData, REFRESH_MS);
