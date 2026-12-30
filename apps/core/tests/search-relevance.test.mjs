import test from 'node:test';
import assert from 'node:assert/strict';
import { queryTerms, relevanceScore } from '../src/browser/search.ts';

const offTopic = [
  { title: 'poki playhop lagged 無料ゲーム', url: 'https://detail.chiebukuro.yahoo.co.jp/qa/1', snippet: '子供向けゲームサイト' },
  { title: '为什么edge浏览器访问网站显示已拒绝连接', url: 'https://www.zhihu.com/question/580824800', snippet: 'Silverlight' },
  { title: 'Pokki Adware – Removal Guide', url: 'https://sensorstechforum.com/pokki-start-menu/', snippet: 'adware' },
];
const onTopic = [
  { title: 'Duluin Gajian | Duluin Group', url: 'https://duluin.com/duluin-gajian', snippet: 'Akses gaji lebih cepat' },
  { title: 'Duluin Gajian - Apps on Google Play', url: 'https://play.google.com/store/apps/details?id=com.duluin.duluin_gajian_app', snippet: 'earned wage access' },
  { title: 'Unrelated news', url: 'https://example.com/news', snippet: 'weather' },
];

test('queryTerms drops stopwords, site: operators and 1-char tokens', () => {
  assert.deepEqual(queryTerms('apa itu Duluin Gajian site:duluin.com'), ['duluin', 'gajian']);
  assert.deepEqual(queryTerms('how to use playwright in python'), ['use', 'playwright', 'python']);
});

test('relevanceScore flags the real "duluin gajian" off-topic Bing result set (2026-11-22)', () => {
  assert.equal(relevanceScore('duluin gajian', offTopic), 0);
});

test('relevanceScore accepts mostly on-topic results', () => {
  const score = relevanceScore('duluin gajian', onTopic);
  assert.ok(score >= 0.3, `score ${score}`);
});

test('relevanceScore edge cases', () => {
  assert.equal(relevanceScore('duluin', []), 0);
  assert.equal(relevanceScore('a', onTopic), 1);
});

// PLAN 12.12 live check: Bing served "Block Blast" pages for a Claude query; those share no term and must be dropped,
// while generic-but-on-topic results (PostgreSQL home page for a pg_stat query) are kept with a warning.
test('junk results that share no query term are distinguished from low-relevance results', async () => {
  const { sharesAnyTerm } = await import('../src/browser/search.ts');
  const junk = [{ title: 'Block Blast - Free Online Game', url: 'https://block-blast.gg/', snippet: 'Play now' }];
  const generic = [{ title: "PostgreSQL: The world's most advanced open source database", url: 'https://www.postgresql.org/', snippet: '' }];
  assert.equal(sharesAnyTerm('Anthropic Claude API prompt caching', junk), false);
  assert.equal(sharesAnyTerm('PostgreSQL pg_stat_user_tables relname', generic), true);
});

// 2026-12-31: without safe search an Indonesian query about the Jakarta minimum wage returned adult sites.
test('HTML engines are always asked for strict safe search and no market is forced', async () => {
  const { htmlSearchUrl } = await import('../src/browser/search.ts');
  assert.equal(htmlSearchUrl('bing', 'upah & UMP'), 'https://www.bing.com/search?q=upah%20%26%20UMP&form=QBLH&adlt=strict');
  assert.equal(htmlSearchUrl('duckduckgo', 'ump'), 'https://html.duckduckgo.com/html/?q=ump&kp=1');
});

test('parseWikipediaJson extracts clean titles, URLs, and decoded snippets', async () => {
  const { parseWikipediaJson } = await import('../src/browser/search.ts');
  const payload = JSON.stringify({
    query: {
      search: [
        { title: 'Software as a service', pageid: 2262333, snippet: '<span class="searchmatch">SaaS</span> &amp; &quot;cloud&quot; software&#039;s model' },
        { title: '', snippet: 'ignored' },
      ],
    },
  });
  const items = parseWikipediaJson(payload);
  assert.deepEqual(items, [
    {
      title: 'Software as a service',
      url: 'https://en.wikipedia.org/wiki/Software_as_a_service',
      snippet: 'SaaS & "cloud" software\'s model',
    },
  ]);
});

test('parseBraveJson, parseTavilyJson, and parseSearxngJson extract valid HTTP results', async () => {
  const { parseBraveJson, parseTavilyJson, parseSearxngJson } = await import('../src/browser/search.ts');
  assert.deepEqual(parseBraveJson(JSON.stringify({
    web: { results: [{ title: 'Brave Hit', url: 'https://example.com/b', description: 'desc' }, { title: 'Bad', url: 'ftp://x' }] },
  })), [{ title: 'Brave Hit', url: 'https://example.com/b', snippet: 'desc' }]);
  assert.deepEqual(parseTavilyJson(JSON.stringify({
    results: [{ title: 'Tavily Hit', url: 'https://example.com/t', content: 'body' }],
  })), [{ title: 'Tavily Hit', url: 'https://example.com/t', snippet: 'body' }]);
  assert.deepEqual(parseSearxngJson(JSON.stringify({
    results: [{ title: 'SearXNG Hit', url: 'https://example.com/s', content: 'info' }],
  })), [{ title: 'SearXNG Hit', url: 'https://example.com/s', snippet: 'info' }]);
});
