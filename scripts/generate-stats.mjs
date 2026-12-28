import fs from 'node:fs';
import path from 'node:path';

const USERNAME = process.env.GITHUB_USERNAME || 'shyamaS7shree';
const TOKEN = process.env.GITHUB_TOKEN || '';
const OUT_DIR = path.resolve(process.cwd(), 'assets');

const LANG_COLORS = {
  TypeScript: '#3178C6',
  JavaScript: '#F7DF1E',
  'C#': '#9B5DE5',
  HTML: '#E34F26',
  CSS: '#563D7C',
  SCSS: '#C6538C',
  Java: '#ED8B00',
  Python: '#3572A5',
  SQL: '#CC292B',
  PLSQL: '#DAD8D8',
  TSQL: '#CC292B',
  Shell: '#89E051',
  PowerShell: '#012456',
  Dockerfile: '#384D54',
  Go: '#00ADD8',
  C: '#555555',
  'C++': '#F34B7D',
  PHP: '#4F5D95',
  Vue: '#41B883',
  Svelte: '#FF3E00',
  JSON: '#A5B4FC',
  Markdown: '#8C96AD',
  Kotlin: '#A97BFF',
  Dart: '#00B4AB',
};

const FALLBACK_COLORS = ['#F97338', '#818CF8', '#FCD3A8', '#38BDF8', '#34D399', '#F472B6', '#C084FC', '#FB923C'];

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatNumber(n) {
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(n);
}

function computeRank({ commits, prs, issues, stars, followers, repos }) {
  // Lightweight percentile-inspired score matching classic readme-stats feel
  const score =
    commits * 1.2 +
    prs * 3.5 +
    issues * 2 +
    stars * 4 +
    followers * 3 +
    repos * 2;
  if (score >= 1200) return { label: 'S', pct: 0.96 };
  if (score >= 700) return { label: 'A+', pct: 0.88 };
  if (score >= 400) return { label: 'A', pct: 0.78 };
  if (score >= 220) return { label: 'A-', pct: 0.70 };
  if (score >= 120) return { label: 'B+', pct: 0.60 };
  if (score >= 60) return { label: 'B', pct: 0.50 };
  return { label: 'C+', pct: 0.38 };
}

async function fetchJson(url, headers = {}) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'shyamaS7shree-profile-stats',
      Accept: 'application/vnd.github+json',
      ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
      ...headers,
    },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}: ${await res.text()}`);
  }
  return res.json();
}

async function fetchViaGraphQL() {
  const query = `
    query($login: String!) {
      user(login: $login) {
        name
        followers { totalCount }
        repositories(first: 100, ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC) {
          totalCount
          nodes {
            name
            stargazerCount
            languages(first: 10, orderBy: {field: SIZE, direction: DESC}) {
              edges {
                size
                node { name color }
              }
            }
          }
        }
        pullRequests(first: 1) { totalCount }
        issues(first: 1) { totalCount }
        repositoriesContributedTo(first: 1, contributionTypes: [COMMIT, ISSUE, PULL_REQUEST, REPOSITORY]) {
          totalCount
        }
        contributionsCollection {
          totalCommitContributions
          restrictedContributionsCount
        }
      }
    }
  `;

  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      'User-Agent': 'shyamaS7shree-profile-stats',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${TOKEN}`,
    },
    body: JSON.stringify({ query, variables: { login: USERNAME } }),
  });

  if (!res.ok) {
    throw new Error(`GraphQL HTTP ${res.status}: ${await res.text()}`);
  }
  const payload = await res.json();
  if (payload.errors || !payload.data?.user) {
    throw new Error(`GraphQL errors: ${JSON.stringify(payload.errors)}`);
  }

  const u = payload.data.user;
  const repoNodes = u.repositories.nodes || [];
  let stars = 0;
  const langMap = new Map();
  const langColors = new Map();

  for (const repo of repoNodes) {
    stars += repo.stargazerCount || 0;
    for (const edge of repo.languages?.edges || []) {
      const name = edge.node?.name;
      if (!name) continue;
      langMap.set(name, (langMap.get(name) || 0) + (edge.size || 0));
      if (edge.node?.color) langColors.set(name, edge.node.color);
    }
  }

  const commits =
    (u.contributionsCollection?.totalCommitContributions || 0) +
    (u.contributionsCollection?.restrictedContributionsCount || 0);

  return {
    name: u.name || USERNAME,
    stars,
    commits,
    prs: u.pullRequests?.totalCount || 0,
    issues: u.issues?.totalCount || 0,
    repos: u.repositories?.totalCount || repoNodes.length,
    followers: u.followers?.totalCount || 0,
    contributedTo: u.repositoriesContributedTo?.totalCount || 0,
    langMap,
    langColors,
    sourceLabel: '12-month contributions',
  };
}

async function fetchViaREST() {
  const user = await fetchJson(`https://api.github.com/users/${USERNAME}`);
  const repos = await fetchJson(`https://api.github.com/users/${USERNAME}/repos?per_page=100&type=owner&sort=updated`);

  const ownRepos = repos.filter((r) => !r.fork);
  let stars = 0;
  const langMap = new Map();
  const langColors = new Map();

  for (const repo of ownRepos) {
    stars += repo.stargazers_count || 0;
    try {
      const langs = await fetchJson(repo.languages_url);
      for (const [name, bytes] of Object.entries(langs)) {
        langMap.set(name, (langMap.get(name) || 0) + Number(bytes || 0));
      }
    } catch {
      if (repo.language) {
        langMap.set(repo.language, (langMap.get(repo.language) || 0) + 1);
      }
    }
  }

  let prs = 0;
  let issues = 0;
  let commits = 0;

  try {
    const prRes = await fetchJson(`https://api.github.com/search/issues?q=author:${USERNAME}+type:pr&per_page=1`);
    prs = prRes.total_count || 0;
  } catch { /* ignore search limit */ }

  try {
    const issueRes = await fetchJson(`https://api.github.com/search/issues?q=author:${USERNAME}+type:issue&per_page=1`);
    issues = issueRes.total_count || 0;
  } catch { /* ignore search limit */ }

  try {
    const commitRes = await fetchJson(
      `https://api.github.com/search/commits?q=author:${USERNAME}&per_page=1`,
      { Accept: 'application/vnd.github.cloak-preview+json' }
    );
    commits = commitRes.total_count || 0;
  } catch { /* ignore search limit */ }

  return {
    name: user.name || USERNAME,
    stars,
    commits,
    prs,
    issues,
    repos: user.public_repos ?? ownRepos.length,
    followers: user.followers || 0,
    contributedTo: ownRepos.length,
    langMap,
    langColors,
    sourceLabel: 'public GitHub activity',
  };
}

function buildStatsSvg(stats) {
  const rank = computeRank(stats);
  const firstName = (stats.name || USERNAME).split(/\s+/)[0];
  const radius = 38;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = (circumference * (1 - rank.pct)).toFixed(2);

  const rows = [
    {
      label: 'Total Stars Earned',
      value: formatNumber(stats.stars),
      icon: '<path d="M8 1.5l1.95 3.95 4.35.63-3.15 3.07.74 4.34L8 11.44l-3.89 2.05.74-4.34L1.7 6.08l4.35-.63L8 1.5z" stroke="#FFA574" stroke-width="1.35" stroke-linejoin="round" fill="none"/>',
    },
    {
      label: 'Total Commits',
      value: formatNumber(stats.commits),
      icon: '<circle cx="8" cy="8" r="3" stroke="#818CF8" stroke-width="1.4" fill="none"/><path d="M1.5 8H5M11 8h3.5" stroke="#818CF8" stroke-width="1.4" stroke-linecap="round"/>',
    },
    {
      label: 'Total PRs',
      value: formatNumber(stats.prs),
      icon: '<circle cx="4.5" cy="3.8" r="1.8" stroke="#818CF8" stroke-width="1.35" fill="none"/><circle cx="4.5" cy="12.2" r="1.8" stroke="#818CF8" stroke-width="1.35" fill="none"/><circle cx="11.5" cy="12.2" r="1.8" stroke="#818CF8" stroke-width="1.35" fill="none"/><path d="M4.5 5.6v4.8M7.5 3.8h2a2 2 0 0 1 2 2v4.6" stroke="#818CF8" stroke-width="1.35" stroke-linecap="round" fill="none"/>',
    },
    {
      label: 'Total Issues',
      value: formatNumber(stats.issues),
      icon: '<circle cx="8" cy="8" r="6" stroke="#818CF8" stroke-width="1.35" fill="none"/><circle cx="8" cy="8" r="1.5" fill="#FFA574"/>',
    },
    {
      label: 'Public Repositories',
      value: formatNumber(stats.repos),
      icon: '<path d="M3 2.8A1.8 1.8 0 0 1 4.8 1H13v12H4.8A1.8 1.8 0 0 0 3 14.8V2.8z" stroke="#818CF8" stroke-width="1.35" stroke-linejoin="round" fill="none"/><path d="M3 12.2A1.8 1.8 0 0 1 4.8 10.5H13" stroke="#818CF8" stroke-width="1.35" stroke-linecap="round"/>',
    },
  ];

  const rowsSvg = rows
    .map((row, idx) => {
      const y = 61 + idx * 25;
      return `
  <g transform="translate(26, ${y - 11})">
    ${row.icon}
  </g>
  <text x="50" y="${y}" font-family="Segoe UI, Inter, -apple-system, Arial, sans-serif" font-size="13" font-weight="500" fill="#C4CCE0">${escapeXml(row.label)}:</text>
  <text x="278" y="${y}" text-anchor="end" font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" font-size="13.5" font-weight="700" fill="#F4F6FB">${escapeXml(row.value)}</text>`;
    })
    .join('');

  return `<svg width="490" height="196" viewBox="0 0 490 196" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${escapeXml(firstName)}'s GitHub Stats">
  <defs>
    <linearGradient id="bgGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#131622"/>
      <stop offset="100%" stop-color="#0B0D14"/>
    </linearGradient>
    <linearGradient id="topBar" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#F97338"/>
      <stop offset="55%" stop-color="#FCD3A8"/>
      <stop offset="100%" stop-color="#6366F1"/>
    </linearGradient>
    <linearGradient id="ringGrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#F97338"/>
      <stop offset="100%" stop-color="#FCD3A8"/>
    </linearGradient>
  </defs>

  <rect x="0.6" y="0.6" width="488.8" height="194.8" rx="14" fill="url(#bgGrad)" stroke="#232838" stroke-width="1.2"/>
  <rect x="0" y="0" width="490" height="2.6" rx="1.3" fill="url(#topBar)"/>

  <text x="26" y="34" font-family="Segoe UI, Inter, -apple-system, Arial, sans-serif" font-size="16" font-weight="700" fill="#FFA574">${escapeXml(firstName)}&apos;s GitHub Stats</text>
  <line x1="26" y1="43" x2="290" y2="43" stroke="#1E2333" stroke-width="1"/>
${rowsSvg}

  <!-- Rank Ring -->
  <g transform="translate(388, 100)">
    <circle cx="0" cy="0" r="${radius}" fill="#111420" stroke="#1E2333" stroke-width="6.5"/>
    <circle cx="0" cy="0" r="${radius}" fill="none" stroke="url(#ringGrad)" stroke-width="6.5" stroke-linecap="round"
      stroke-dasharray="${circumference.toFixed(2)}" stroke-dashoffset="${dashOffset}" transform="rotate(-90)">
      <animate attributeName="stroke-dashoffset" from="${circumference.toFixed(2)}" to="${dashOffset}" dur="1s" fill="freeze"/>
    </circle>
    <text x="0" y="6" text-anchor="middle" font-family="Segoe UI, Inter, -apple-system, Arial, sans-serif" font-size="24" font-weight="800" fill="#F4F6FB">${escapeXml(rank.label)}</text>
    <text x="0" y="59" text-anchor="middle" font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" font-size="10" font-weight="600" fill="#8C96AD" letter-spacing="0.8">RANK · ${escapeXml(stats.followers)} FOLLOWERS</text>
  </g>

  <text x="26" y="182" font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" font-size="9.5" fill="#64708A">@${escapeXml(USERNAME)} · ${escapeXml(stats.sourceLabel)}</text>
</svg>
`;
}

function buildTopLangsSvg(stats) {
  const entries = [...stats.langMap.entries()]
    .filter(([, bytes]) => bytes > 0)
    .sort((a, b) => b[1] - a[1]);

  const top = entries.slice(0, 8);
  const totalBytes = top.reduce((acc, [, bytes]) => acc + bytes, 0) || 1;

  const barX = 26;
  const barY = 56;
  const barW = 438;
  const barH = 10;

  let cursor = barX;
  const segments = top
    .map(([name, bytes], idx) => {
      const pct = bytes / totalBytes;
      const w = idx === top.length - 1 ? Math.max(2, barX + barW - cursor) : Math.max(2, pct * barW);
      const color = LANG_COLORS[name] || stats.langColors.get(name) || FALLBACK_COLORS[idx % FALLBACK_COLORS.length];
      const seg = `<rect x="${cursor.toFixed(2)}" y="${barY}" width="${w.toFixed(2)}" height="${barH}" fill="${color}"/>`;
      cursor += w;
      return seg;
    })
    .join('\n      ');

  const legend = top
    .map(([name, bytes], idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = 26 + col * 224;
      const y = 90 + row * 23;
      const pct = ((bytes / totalBytes) * 100).toFixed(1);
      const color = LANG_COLORS[name] || stats.langColors.get(name) || FALLBACK_COLORS[idx % FALLBACK_COLORS.length];
      return `
  <g transform="translate(${x}, ${y})">
    <circle cx="5" cy="-4" r="4.5" fill="${color}"/>
    <text x="16" y="0" font-family="Segoe UI, Inter, -apple-system, Arial, sans-serif" font-size="12.5" font-weight="500" fill="#C4CCE0">${escapeXml(name)}</text>
    <text x="206" y="0" text-anchor="end" font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" font-size="12" font-weight="600" fill="#F4F6FB">${pct}%</text>
  </g>`;
    })
    .join('');

  return `<svg width="490" height="196" viewBox="0 0 490 196" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Most Used Languages">
  <defs>
    <linearGradient id="langBgGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#131622"/>
      <stop offset="100%" stop-color="#0B0D14"/>
    </linearGradient>
    <linearGradient id="langTopBar" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#6366F1"/>
      <stop offset="50%" stop-color="#C7D2FE"/>
      <stop offset="100%" stop-color="#F97338"/>
    </linearGradient>
    <linearGradient id="langShine" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0"/>
      <stop offset="50%" stop-color="#FFFFFF" stop-opacity="0.38"/>
      <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>
    </linearGradient>
    <clipPath id="langBarClip">
      <rect x="${barX}" y="${barY}" width="${barW}" height="${barH}" rx="5"/>
    </clipPath>
  </defs>

  <rect x="0.6" y="0.6" width="488.8" height="194.8" rx="14" fill="url(#langBgGrad)" stroke="#232838" stroke-width="1.2"/>
  <rect x="0" y="0" width="490" height="2.6" rx="1.3" fill="url(#langTopBar)"/>

  <text x="26" y="34" font-family="Segoe UI, Inter, -apple-system, Arial, sans-serif" font-size="16" font-weight="700" fill="#FFA574">Most Used Languages</text>
  <line x1="26" y1="43" x2="464" y2="43" stroke="#1E2333" stroke-width="1"/>

  <rect x="${barX}" y="${barY}" width="${barW}" height="${barH}" rx="5" fill="#1E2333"/>
  <g clip-path="url(#langBarClip)">
      ${segments}
      <rect x="-80" y="${barY}" width="80" height="${barH}" fill="url(#langShine)">
        <animate attributeName="x" values="-80;520" dur="3.6s" repeatCount="indefinite"/>
      </rect>
  </g>
${legend}

  <text x="26" y="182" font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" font-size="9.5" fill="#64708A">Across ${escapeXml(stats.repos)} public repositories (forks excluded)</text>
</svg>
`;
}

function updateFileIfChanged(filePath, nextContent) {
  const prevContent = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : null;
  if (prevContent === nextContent) return false;
  fs.writeFileSync(filePath, nextContent, 'utf8');
  return true;
}

function syncStaticSvgsAndCacheBust(repoCount, changedFiles) {
  // 1. Update hero-banner.svg public repo pill
  const heroPath = path.join(OUT_DIR, 'hero-banner.svg');
  if (fs.existsSync(heroPath)) {
    const prev = fs.readFileSync(heroPath, 'utf8');
    const next = prev.replace(
      /(<text[^>]*>)\d+\+?\s+Public Repos(<\/text>)/,
      `$1${repoCount} Public Repos$2`
    );
    if (updateFileIfChanged(heroPath, next)) {
      changedFiles.add('hero-banner.svg');
    }
  }

  // 2. Update impact-metrics.svg public repo card
  const impactPath = path.join(OUT_DIR, 'impact-metrics.svg');
  if (fs.existsSync(impactPath)) {
    const prev = fs.readFileSync(impactPath, 'utf8');
    const next = prev.replace(
      /(<text[^>]*>)\d+\+?(<tspan[^>]*>\s*repos<\/tspan><\/text>)/,
      `$1${repoCount}$2`
    );
    if (updateFileIfChanged(impactPath, next)) {
      changedFiles.add('impact-metrics.svg');
    }
  }

  // 3. Bump ?v=N cache-buster in README.md only for SVGs that actually changed
  if (changedFiles.size > 0) {
    const readmePath = path.resolve(process.cwd(), 'README.md');
    if (fs.existsSync(readmePath)) {
      let readme = fs.readFileSync(readmePath, 'utf8');
      const original = readme;
      for (const fileName of changedFiles) {
        const escaped = fileName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp(`(\\./assets/${escaped})(?:\\?v=(\\d+))?`, 'g');
        readme = readme.replace(re, (_, base, ver) => {
          const nextVer = ver ? Number(ver) + 1 : 2;
          return `${base}?v=${nextVer}`;
        });
      }
      if (readme !== original) {
        fs.writeFileSync(readmePath, readme, 'utf8');
      }
    }
  }
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  let stats;
  if (TOKEN) {
    try {
      stats = await fetchViaGraphQL();
      console.log('Fetched stats via GitHub GraphQL API.');
    } catch (err) {
      console.warn('GraphQL failed, falling back to REST:', err.message);
      stats = await fetchViaREST();
    }
  } else {
    stats = await fetchViaREST();
    console.log('Fetched stats via GitHub REST API.');
  }

  const statsSvg = buildStatsSvg(stats);
  const topLangsSvg = buildTopLangsSvg(stats);

  const changedFiles = new Set();
  if (updateFileIfChanged(path.join(OUT_DIR, 'github-stats.svg'), statsSvg)) {
    changedFiles.add('github-stats.svg');
  }
  if (updateFileIfChanged(path.join(OUT_DIR, 'top-langs.svg'), topLangsSvg)) {
    changedFiles.add('top-langs.svg');
  }

  syncStaticSvgsAndCacheBust(stats.repos, changedFiles);

  console.log('Changed SVG files:', [...changedFiles]);
  console.log({
    stars: stats.stars,
    commits: stats.commits,
    prs: stats.prs,
    issues: stats.issues,
    repos: stats.repos,
    followers: stats.followers,
    topLanguages: [...stats.langMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k]) => k),
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
