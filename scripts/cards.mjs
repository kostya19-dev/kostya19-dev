import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const query = `
query ($login: String!, $privacy: RepositoryPrivacy) {
  user(login: $login) {
    login
    name
    contributionsCollection {
      totalCommitContributions
      totalPullRequestContributions
      totalIssueContributions
      contributionCalendar { totalContributions }
    }
    repositories(ownerAffiliations: OWNER, isFork: false, privacy: $privacy, first: 100) {
      totalCount
      nodes {
        stargazerCount
        languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
          edges { size node { name color } }
        }
      }
    }
  }
}`;

const theme = {
  background: '#0d1117',
  border: '#30363d',
  title: '#e6edf3',
  text: '#8b949e',
  value: '#e6edf3',
  fallback: '#8b949e',
  font: "'Segoe UI', Ubuntu, 'Helvetica Neue', sans-serif",
};

export async function fetchUser(login, token, includePrivate = false) {
  const response = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      authorization: `bearer ${token}`,
      'content-type': 'application/json',
      'user-agent': 'profile-cards',
    },
    body: JSON.stringify({ query, variables: { login, privacy: includePrivate ? null : 'PUBLIC' } }),
  });
  if (!response.ok) {
    throw new Error(`GitHub API ответил HTTP ${response.status}`);
  }
  const body = await response.json();
  if (body.errors) {
    throw new Error(body.errors.map((error) => error.message).join('; '));
  }
  return body.data.user;
}

export function summarize(user) {
  const activity = user.contributionsCollection;
  return {
    contributions: activity.contributionCalendar.totalContributions,
    commits: activity.totalCommitContributions,
    pullRequests: activity.totalPullRequestContributions,
    issues: activity.totalIssueContributions,
    stars: user.repositories.nodes.reduce((sum, repository) => sum + repository.stargazerCount, 0),
    repositories: user.repositories.totalCount,
  };
}

export function topLanguages(user, limit = 6, hidden = []) {
  const skip = new Set(hidden.map((name) => name.trim().toLowerCase()));
  const totals = new Map();
  for (const repository of user.repositories.nodes) {
    for (const { size, node } of repository.languages.edges) {
      if (skip.has(node.name.toLowerCase())) {
        continue;
      }
      const entry = totals.get(node.name) ?? { name: node.name, color: node.color ?? theme.fallback, size: 0 };
      entry.size += size;
      totals.set(node.name, entry);
    }
  }
  const sorted = [...totals.values()].sort((a, b) => b.size - a.size || a.name.localeCompare(b.name));
  const top = sorted.slice(0, limit);
  const total = top.reduce((sum, language) => sum + language.size, 0);
  return top.map((language) => ({ ...language, share: total ? (language.size / total) * 100 : 0 }));
}

export function escape(text) {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function frame(width, height, title, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img">
  <title>${escape(title)}</title>
  <rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="6" fill="${theme.background}" stroke="${theme.border}"/>
  <text x="24" y="36" fill="${theme.title}" font-family="${theme.font}" font-size="18" font-weight="600">${escape(title)}</text>
${body}
</svg>
`;
}

export function statsCard(summary) {
  const rows = [
    ['Contributions (last year)', summary.contributions],
    ['Commits', summary.commits],
    ['Pull requests', summary.pullRequests],
    ['Issues', summary.issues],
    ['Stars', summary.stars],
    ['Repositories', summary.repositories],
  ];
  const lines = rows.map(([label, value], index) => {
    const y = 68 + index * 22;
    return `  <text x="24" y="${y}" fill="${theme.text}" font-family="${theme.font}" font-size="14">${escape(label)}</text>
  <text x="296" y="${y}" fill="${theme.value}" font-family="${theme.font}" font-size="14" font-weight="600" text-anchor="end">${escape(value.toLocaleString('en-US'))}</text>`;
  });
  return frame(320, 68 + rows.length * 22, 'GitHub Stats', lines.join('\n'));
}

export function languagesCard(languages) {
  const barWidth = 272;
  let offset = 0;
  const segments = languages.map((language) => {
    const width = (language.share / 100) * barWidth;
    const segment = `    <rect x="${(24 + offset).toFixed(2)}" y="52" width="${width.toFixed(2)}" height="8" fill="${escape(language.color)}"/>`;
    offset += width;
    return segment;
  });
  const legend = languages.map((language, index) => {
    const x = 24 + (index % 2) * 140;
    const y = 86 + Math.floor(index / 2) * 22;
    return `  <circle cx="${x + 5}" cy="${y - 4}" r="5" fill="${escape(language.color)}"/>
  <text x="${x + 16}" y="${y}" fill="${theme.text}" font-family="${theme.font}" font-size="13">${escape(language.name)} ${language.share.toFixed(2)}%</text>`;
  });
  const rows = Math.ceil(languages.length / 2);
  const body = `  <clipPath id="bar"><rect x="24" y="52" width="${barWidth}" height="8" rx="4"/></clipPath>
  <g clip-path="url(#bar)">
${segments.join('\n')}
  </g>
${legend.join('\n')}`;
  return frame(320, 78 + rows * 22, 'Most Used Languages', body);
}

export async function render(user, directory, hidden = []) {
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, 'stats.svg'), statsCard(summarize(user)));
  await writeFile(join(directory, 'languages.svg'), languagesCard(topLanguages(user, 6, hidden)));
}

async function main([login, directory = 'dist', input]) {
  if (!login) {
    throw new Error('Использование: node scripts/cards.mjs ЛОГИН [ПАПКА] [ГОТОВЫЙ_JSON]');
  }
  let user;
  if (input) {
    user = JSON.parse(await readFile(input, 'utf8'));
  } else {
    if (!process.env.GITHUB_TOKEN) {
      throw new Error('Нужна переменная окружения GITHUB_TOKEN');
    }
    user = await fetchUser(login, process.env.GITHUB_TOKEN, process.env.INCLUDE_PRIVATE === '1');
  }
  if (!user) {
    throw new Error(`Пользователь ${login} не найден`);
  }
  const hidden = (process.env.HIDE_LANGUAGES ?? '').split(',');
  await render(user, directory, hidden);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`Ошибка: ${error.message}`);
    process.exit(1);
  });
}
