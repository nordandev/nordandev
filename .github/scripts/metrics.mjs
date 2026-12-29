// Made by Nordan
import { writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

const login = "nordandev";
const headers = { "User-Agent": "Nordan-profile" };
if (process.env.GITHUB_ACTIONS && process.env.GH_TOKEN) {
  headers.Authorization = `Bearer ${process.env.GH_TOKEN}`;
}

async function get(url, headers) {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(`${url} returned ${response.status}`);
  return response;
}

const api = path => get(`https://api.github.com/${path}`, headers);

async function count(path) {
  const response = await api(`${path}?per_page=1`);
  const last = response.headers.get("link")?.match(/[?&]page=(\d+)>; rel="last"/);
  return last ? Number(last[1]) : (await response.json()).length;
}

async function search(type, query) {
  const q = encodeURIComponent(`${query} is:public`);
  const sort = type === "commits" ? "&sort=author-date&order=asc" : "";
  for (const size of [5, 10, 15]) {
    const result = await (await api(`search/${type}?q=${q}&per_page=${size}${sort}`)).json();
    if (!result.incomplete_results) return result;
    await delay(2000);
  }
  throw new Error(`Incomplete search for ${query}`);
}

async function repositories() {
  const repos = [];
  for (let page = 1; ; page++) {
    const response = await api(`users/${login}/repos?type=owner&per_page=100&page=${page}`);
    repos.push(...(await response.json()).filter(repo => !repo.private));
    if (!response.headers.get("link")?.includes('rel="next"')) break;
  }
  return repos;
}

// Use the public calendar so the result matches what visitors see on GitHub.
async function calendar(year) {
  const range = year ? `?from=${year}-01-01&to=${year}-12-31` : "";
  const response = await get(`https://github.com/users/${login}/contributions${range}`, { "Accept-Language": "en" });
  const html = await response.text();
  const counts = new Map();
  for (const [, id, value] of html.matchAll(/<tool-tip [^>]*for="([^"]+)"[^>]*>\s*(No|[\d,]+) contributions? on /g)) {
    counts.set(id, value === "No" ? 0 : Number(value.replaceAll(",", "")));
  }
  const days = [];
  for (const [cell] of html.matchAll(/<td [^>]*data-date="[^"]+"[^>]*>/g)) {
    const date = cell.match(/data-date="([\d-]+)"/)[1];
    const value = counts.get(cell.match(/id="([^"]+)"/)[1]);
    const level = Number(cell.match(/data-level="([0-4])"/)[1]);
    days.push({ date, value, level });
  }
  days.sort((a, b) => a.date.localeCompare(b.date));
  const total = days.reduce((sum, day) => sum + day.value, 0);
  const reported = html.match(/([\d,]+)\s+contributions?\s+in (?:the last year|\d{4})/i)?.[1];
  if (days.length < 365 || days.length > 371 || total !== Number(reported?.replaceAll(",", ""))) {
    throw new Error("Incomplete GitHub calendar");
  }
  return days;
}

async function historySince(first) {
  const recent = await calendar();
  const history = [];
  // GitHub's rolling calendar can overlap the last full calendar year.
  const end = recent[0].date;
  for (let year = Number(first.slice(0, 4)); first < end && `${year}-01-01` < end; year++) {
    const past = await calendar(year);
    history.push(...past.filter(day => day.date < end));
  }
  const days = [...history, ...recent].filter(day => day.date >= first);
  const expected = (Date.parse(days.at(-1).date) - Date.parse(first)) / 86400000 + 1;
  if (days.length !== expected || days[0].date !== first) throw new Error("Missing calendar days");
  return days;
}

const commits = await search("commits", `author:${login}`);
const first = commits.items[0].commit.author.date.slice(0, 10);
const days = await historySince(first);
const total = days.reduce((sum, day) => sum + day.value, 0);
const user = await (await api(`users/${login}`)).json();
const avatar = await get(`https://avatars.githubusercontent.com/u/${user.id}?s=64`);
const photo = Buffer.from(await avatar.arrayBuffer()).toString("base64");
const repos = await repositories();
const stars = repos.reduce((sum, repo) => sum + repo.stargazers_count, 0);
const forks = repos.reduce((sum, repo) => sum + repo.forks_count, 0);
let releases = 0;
for (const repo of repos) releases += await count(`repos/${repo.full_name}/releases`);
const pulls = await search("issues", `author:${login} is:pr`);
const reviews = await search("issues", `reviewed-by:${login} is:pr`);
const issues = await search("issues", `author:${login} is:issue`);

let streak = 0, longest = 0, active = 0, peak = 0;
for (const day of days) {
  streak = day.value ? streak + 1 : 0;
  longest = Math.max(longest, streak);
  peak = Math.max(peak, day.value);
  if (day.value) active++;
}

const number = n => n.toLocaleString("en-US");
const date = value => new Date(value).toLocaleDateString("en-US", {
  year: "numeric", month: "short", day: "numeric", timeZone: "UTC",
});
const duration = n => `${n} ${n === 1 ? "day" : "days"}`;

const icons = {
  activity: "M1 9h3l3-7 3 12 2-5h3",
  repo: "M3 13V3q0-2 2-2h8v13h-2M3 13q0-2 2-2h8M3 13q0 2 2 2h1M6 4v4",
  calendar: "M2 3h12v11H2zM5 1v4m6-4v4M2 7h12",
  streak: "M8 1q5 4 5 9a5 5 0 0 1-10 0q0-3 2-5l1 3q3-3 2-7z",
};

function group(x, y, icon, title, rows = []) {
  return `<g transform="translate(${x} ${y})">
    <path d="${icons[icon]}" transform="translate(0 -14) scale(1.15)" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>
    <text class="heading" x="27">${title}</text>${rows.map(([label, value], i) =>
    `\n    <text y="${27 + 23 * i}">${label}<tspan x="247" text-anchor="end" class="value">${value}</tspan></text>`).join("")}
  </g>`;
}

function tile({ level, value }, i) {
  const week = Math.floor(i / 7);
  const row = i % 7;
  const x = 63 + 9 * (week - row);
  const y = 5 * (week + row);
  if (!value) return `<use href="#empty" x="${x}" y="${y}"/>`;
  const h = Math.round(32 * value / peak);
  return `<g class="l${level}" transform="translate(${x} ${y - h})"><path d="M-9 5V${5 + h}l9 5 9-5V5L0 0Z"/><path fill="#000" opacity=".18" d="M-9 5l9 5v${h}l-9-5Z"/><path fill="#000" opacity=".35" d="M9 5l-9 5v${h}l9-5Z"/></g>`;
}

const weeks = Math.ceil(days.length / 7);
const scale = Math.min(1.95, 552 / (9 * (weeks + 7)));
const top = 272 + 32 * scale;
const height = Math.ceil(top + 5 * (weeks + 7) * scale + 32);
const recent = days.slice(-14).map(({ level }, i) =>
  `<rect x="${328 + 18 * i}" y="27" width="14" height="14" rx="3" class="l${level}"/>`);
const svg = `<!-- Made by Nordan -->
<svg xmlns="http://www.w3.org/2000/svg" width="600" height="${height}" viewBox="0 0 600 ${height}" role="img" aria-labelledby="title description">
  <title id="title">Nordan on GitHub</title>
  <desc id="description">${number(total)} contributions on ${active} days since ${date(first)}. The longest streak was ${duration(longest)}.</desc>
  <style>
    svg { font: 16px "Segoe UI", Arial, sans-serif; color: #57606a; fill: currentColor }
    .heading { font-size: 18px; fill: #0969da }
    .name { font-size: 22px; font-weight: 600 }
    .value { fill: #1f2328; font-variant-numeric: tabular-nums }
    .l0 { fill: #eff2f5 } .l1 { fill: #aceebb } .l2 { fill: #4ac26b } .l3 { fill: #2da44e } .l4 { fill: #116329 }
    @media (prefers-color-scheme: dark) {
      svg { color: #9da7b3 } .heading { fill: #58a6ff } .value { fill: #e6edf3 }
      .l0 { fill: #212830 } .l1 { fill: #0e4429 } .l2 { fill: #006d32 } .l3 { fill: #26a641 } .l4 { fill: #39d353 }
    }
  </style>
  <defs>
    <path id="empty" class="l0" d="M0 0l9 5-9 5-9-5Z"/>
    <clipPath id="avatar"><circle cx="40" cy="33" r="16"/></clipPath>
  </defs>
  <image x="24" y="17" width="32" height="32" clip-path="url(#avatar)" href="data:image/png;base64,${photo}"/>
  <text x="66" y="41" class="heading name">Nordan</text>
  <text x="24" y="70">First public commit on ${date(first)}</text>
  <g><title>Last 14 days</title>${recent.join("")}</g>
  <text x="328" y="70">${number(total)} contributions over ${duration(days.length)}</text>
  ${group(24, 114, "activity", "Activity", [
    ["Commits", number(commits.total_count)], ["Pull requests opened", number(pulls.total_count)],
    ["Pull requests reviewed", number(reviews.total_count)], ["Issues opened", number(issues.total_count)],
  ])}
  ${group(328, 114, "repo", "Repositories", [
    ["Public repositories", number(repos.length)], ["Releases", number(releases)],
    ["Stars", number(stars)], ["Forks", number(forks)],
  ])}
  ${group(24, 251, "calendar", "Contribution calendar")}
  ${group(328, 251, "streak", "Daily activity", [
    ["Current streak", duration(streak)], ["Longest streak", duration(longest)],
    ["Active days", number(active)], ["Most in a day", number(peak)],
    ["Daily average", (total / days.length).toFixed(2)],
  ])}
  <g transform="translate(24 ${top}) scale(${scale})">${days.map(tile).join("\n    ")}</g>
  <text x="575" y="${height - 9}" text-anchor="end" font-size="13">Public GitHub data · ${date(days.at(-1).date)}</text>
</svg>
`;
await writeFile(new URL("../../assets/github-metrics.svg", import.meta.url), svg);
