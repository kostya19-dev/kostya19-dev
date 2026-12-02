import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { escape, languagesCard, render, statsCard, summarize, topLanguages } from '../scripts/cards.mjs';

function repository(stars, languages) {
  return {
    stargazerCount: stars,
    languages: { edges: languages.map(([name, size, color = '#123456']) => ({ size, node: { name, color } })) },
  };
}

const user = {
  login: 'someone',
  name: null,
  contributionsCollection: {
    totalCommitContributions: 1200,
    totalPullRequestContributions: 7,
    totalIssueContributions: 3,
    contributionCalendar: { totalContributions: 1638 },
  },
  repositories: {
    totalCount: 3,
    nodes: [
      repository(2, [['Go', 600], ['Shell', 50]]),
      repository(1, [['C', 300], ['Go', 400]]),
      repository(0, [['Jupyter <Notebook>', 25, null], ['Makefile', 10], ['TeX', 5], ['CSS', 1]]),
    ],
  },
};

test('summary sums stars across repositories', () => {
  assert.deepEqual(summarize(user), {
    contributions: 1638,
    commits: 1200,
    pullRequests: 7,
    issues: 3,
    stars: 3,
    repositories: 3,
  });
});

test('languages merge across repositories and keep the largest six', () => {
  const languages = topLanguages(user);
  assert.deepEqual(
    languages.map((language) => language.name),
    ['Go', 'C', 'Shell', 'Jupyter <Notebook>', 'Makefile', 'TeX'],
  );
  assert.equal(languages[0].size, 1000);
  const total = languages.reduce((sum, language) => sum + language.share, 0);
  assert.ok(Math.abs(total - 100) < 1e-9);
});

test('missing language colour falls back to grey', () => {
  const notebook = topLanguages(user).find((language) => language.name.startsWith('Jupyter'));
  assert.equal(notebook.color, '#8b949e');
});

test('user without code produces an empty language card', () => {
  const empty = { ...user, repositories: { totalCount: 0, nodes: [] } };
  assert.deepEqual(topLanguages(empty), []);
  assert.match(languagesCard([]), /<svg[^>]*height="78"/);
});

test('text is escaped for SVG', () => {
  assert.equal(escape('C++ & <x> "y"'), 'C++ &amp; &lt;x&gt; &quot;y&quot;');
  const svg = languagesCard(topLanguages(user));
  assert.ok(svg.includes('Jupyter &lt;Notebook&gt;'));
  assert.ok(!/&(?!amp;|lt;|gt;|quot;)/.test(svg));
});

test('cards show the numbers and stay balanced', () => {
  const stats = statsCard(summarize(user));
  assert.ok(stats.includes('1 638') || stats.includes('1 638'));
  for (const svg of [stats, languagesCard(topLanguages(user))]) {
    assert.equal((svg.match(/<svg/g) ?? []).length, 1);
    assert.equal((svg.match(/<text/g) ?? []).length, (svg.match(/<\/text>/g) ?? []).length);
    assert.ok(svg.trimEnd().endsWith('</svg>'));
  }
});

test('render writes both cards', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cards-'));
  try {
    await render(user, directory);
    const stats = await readFile(join(directory, 'stats.svg'), 'utf8');
    const languages = await readFile(join(directory, 'languages.svg'), 'utf8');
    assert.ok(stats.includes('Статистика GitHub'));
    assert.ok(languages.includes('Go 71.94%'));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('hidden languages are left out before shares are computed', () => {
  const languages = topLanguages(user, 6, ['go', ' SHELL']);
  assert.ok(languages.every((language) => !['Go', 'Shell'].includes(language.name)));
  assert.equal(languages[0].name, 'C');
  const total = languages.reduce((sum, language) => sum + language.share, 0);
  assert.ok(Math.abs(total - 100) < 1e-9);
});
