import { describe, it, expect } from 'vitest';
import {
  adfToText,
  branchFor,
  buildJql,
  issues,
  linearFilter,
  parseRef,
  pickByName,
  prBody,
  prTitle,
  slugify,
  textToAdf,
} from '../src/main/integrations/issues.js';
import type { IntegrationCtx } from '../src/main/integrations/types.js';

const ctx = (
  creds: Record<string, Record<string, string>> = {},
  root: string | null = 'C:/repo',
): IntegrationCtx => ({
  root: root ?? undefined,
  creds: (id) => creds[id] ?? null,
});

describe('parseRef', () => {
  it('reads GitHub numbers, #N and URLs', () => {
    expect(parseRef('github', '42')).toBe('42');
    expect(parseRef('github', '#42')).toBe('42');
    expect(parseRef('github', 'https://github.com/o/r/issues/7')).toBe('7');
    expect(() => parseRef('github', 'abc')).toThrow(/no válido/);
    expect(() => parseRef('github', '--help')).toThrow();
  });
  it('reads Linear identifiers and URLs', () => {
    expect(parseRef('linear', 'eng-123')).toBe('ENG-123');
    expect(parseRef('linear', 'https://linear.app/acme/issue/ENG-9/fix-it')).toBe('ENG-9');
    expect(() => parseRef('linear', '42')).toThrow();
  });
  it('reads Jira keys and browse URLs', () => {
    expect(parseRef('jira', 'proj-12')).toBe('PROJ-12');
    expect(parseRef('jira', 'https://acme.atlassian.net/browse/AB_C-3')).toBe('AB_C-3');
    expect(() => parseRef('jira', 'PROJ')).toThrow();
  });
});

describe('slugify / branchFor', () => {
  it('slugs titles without accents and cuts on a dash', () => {
    expect(slugify('Arreglar el menú: ¡No abre!')).toBe('arreglar-el-menu-no-abre');
    const long = slugify('This is a very long issue title that goes on and on forever');
    expect(long.length).toBeLessThanOrEqual(40);
    expect(long.endsWith('-')).toBe(false);
    expect(long).toBe('this-is-a-very-long-issue-title-that');
  });
  it('names branches per provider', () => {
    expect(branchFor('github', '42', 'Crash on save')).toBe('issue-42-crash-on-save');
    expect(branchFor('github', '42', '')).toBe('issue-42');
    expect(branchFor('linear', 'ENG-1', 'Fix it')).toBe('eng-1-fix-it');
    expect(branchFor('linear', 'ENG-1', 'Fix it', 'ana/eng-1-fix-it')).toBe('ana/eng-1-fix-it');
    expect(branchFor('jira', 'PROJ-3', 'Login')).toBe('PROJ-3-login');
  });
});

describe('PR title and body', () => {
  it('closes GitHub issues once', () => {
    expect(prBody('github', '42', 'Did X')).toBe('Did X\n\nCloses #42');
    expect(prBody('github', '42', 'Fixes #42 by doing X')).toBe('Fixes #42 by doing X');
    expect(prBody('github', '42')).toBe('Closes #42');
  });
  it('links Linear and Jira', () => {
    expect(prBody('linear', 'ENG-1', 'Body', 'https://linear.app/a/issue/ENG-1')).toBe(
      'Body\n\nCloses ENG-1\nLinear: [ENG-1](https://linear.app/a/issue/ENG-1)',
    );
    expect(prBody('jira', 'PROJ-3', '', 'https://a.atlassian.net/browse/PROJ-3')).toBe(
      'Jira: [PROJ-3](https://a.atlassian.net/browse/PROJ-3)',
    );
    expect(prBody('jira', 'PROJ-3')).toBe('Jira: PROJ-3');
  });
  it('puts the Jira key in the title', () => {
    expect(prTitle('jira', 'PROJ-3', 'Fix login')).toBe('PROJ-3: Fix login');
    expect(prTitle('jira', 'PROJ-3', 'PROJ-3 Fix login')).toBe('PROJ-3 Fix login');
    expect(prTitle('github', '3', 'Fix login')).toBe('Fix login');
  });
});

describe('ADF', () => {
  it('renders a Jira description to text', () => {
    const doc = {
      type: 'doc',
      version: 1,
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Steps' }] },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Hi ' },
            { type: 'mention', attrs: { text: '@Ana' } },
            { type: 'hardBreak' },
            {
              type: 'text',
              text: 'see',
              marks: [{ type: 'link', attrs: { href: 'https://x.y' } }],
            },
            { type: 'text', text: ' and ' },
            { type: 'text', text: 'run()', marks: [{ type: 'code' }] },
          ],
        },
        {
          type: 'orderedList',
          content: [
            {
              type: 'listItem',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'open' }] }],
            },
            {
              type: 'listItem',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'click' }] }],
            },
          ],
        },
        { type: 'codeBlock', attrs: { language: 'js' }, content: [{ type: 'text', text: 'a()' }] },
      ],
    };
    expect(adfToText(doc)).toBe(
      '## Steps\n\nHi @Ana\nsee (https://x.y) and `run()`\n\n1. open\n2. click\n\n```js\na()\n```',
    );
    expect(adfToText(null)).toBe('');
    expect(adfToText('plain')).toBe('plain');
  });
  it('turns text into ADF paragraphs with line breaks', () => {
    const d = textToAdf('one\ntwo\n\nthree');
    expect(d.content).toEqual([
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'one' },
          { type: 'hardBreak' },
          { type: 'text', text: 'two' },
        ],
      },
      { type: 'paragraph', content: [{ type: 'text', text: 'three' }] },
    ]);
    expect(adfToText(d)).toBe('one\ntwo\n\nthree');
  });
});

describe('filters', () => {
  it('builds JQL with quoting and a bound', () => {
    expect(
      buildJql({ state: 'open', assignee: 'me', labels: ['bug', 'a"b'], query: 'crash' }),
    ).toBe(
      'statusCategory != Done AND assignee = currentUser() AND labels in ("bug", "a\\"b") AND text ~ "crash" ORDER BY updated DESC',
    );
    expect(buildJql({ state: 'all' })).toBe('updated >= -90d ORDER BY updated DESC');
    expect(buildJql({ state: 'closed', project: 'PROJ' })).toBe(
      'project = "PROJ" AND statusCategory = Done ORDER BY updated DESC',
    );
  });
  it('builds the Linear filter', () => {
    expect(linearFilter({ state: 'open', assignee: 'me', labels: ['Bug'] })).toEqual({
      state: { type: { nin: ['completed', 'canceled'] } },
      assignee: { isMe: { eq: true } },
      labels: { some: { name: { in: ['Bug'] } } },
    });
    expect(linearFilter({ state: 'all' })).toEqual({});
  });
  it('picks states by name, exact first, ignoring accents', () => {
    const ts = [{ n: 'In Progress Review' }, { n: 'In Progress' }, { n: 'Terminado' }];
    expect(pickByName(ts, 'in progress', (t) => [t.n])?.n).toBe('In Progress');
    expect(pickByName(ts, 'términado', (t) => [t.n])?.n).toBe('Terminado');
    expect(pickByName(ts, 'review', (t) => [t.n])?.n).toBe('In Progress Review');
    expect(pickByName(ts, 'nope', (t) => [t.n])).toBeUndefined();
  });
});

describe('preview', () => {
  const jira = { jira: { site: 'a.atlassian.net', email: 'a@b.c', token: 't' } };
  it('reads run without asking', () => {
    expect(issues.preview('issue_list', {}, ctx())).toBeNull();
    expect(issues.preview('issue_read', { issue: '1' }, ctx())).toBeNull();
    expect(issues.readOnly).toEqual(['issue_list', 'issue_read']);
  });
  it('starting a branch is medium and needs a folder', () => {
    const p = issues.preview('issue_start', { issue: '#42' }, ctx());
    expect(p).toMatchObject({ risk: 'medium', allowKey: 'issues:start' });
    expect(issues.preview('issue_start', { issue: '42' }, ctx({}, null))).toHaveProperty('error');
    expect(issues.preview('issue_start', { issue: '42', branch: '-x' }, ctx())).toHaveProperty(
      'error',
    );
    expect(issues.preview('issue_start', { issue: '42', base: '--force' }, ctx())).toHaveProperty(
      'error',
    );
  });
  it('the PR is high risk with no allowKey', () => {
    const p = issues.preview(
      'issue_pr',
      { issue: 'PROJ-3', provider: 'jira', title: 'Fix' },
      ctx(jira),
    );
    expect(p).toMatchObject({ risk: 'high' });
    expect(p && 'allowKey' in p ? p.allowKey : undefined).toBeUndefined();
    expect(p && 'command' in p ? p.command : '').toContain('git push -u origin');
    expect(issues.preview('issue_pr', { issue: '1' }, ctx())).toHaveProperty('error');
  });
  it('linear/jira without keys, bad refs and bad providers are errors', () => {
    expect(
      issues.preview('issue_comment', { provider: 'linear', issue: 'ENG-1', body: 'hi' }, ctx()),
    ).toHaveProperty('error');
    expect(
      issues.preview('issue_comment', { provider: 'jira', issue: 'PROJ-1', body: 'hi' }, ctx(jira)),
    ).toMatchObject({
      risk: 'medium',
      allowKey: 'issues:comment:jira',
    });
    expect(
      issues.preview('issue_comment', { provider: 'jira', issue: 'PROJ-1' }, ctx(jira)),
    ).toHaveProperty('error');
    expect(issues.preview('issue_update', { issue: 'x', state: 'closed' }, ctx())).toHaveProperty(
      'error',
    );
    expect(
      issues.preview('issue_update', { provider: 'gitlab', issue: '1', state: 'closed' }, ctx()),
    ).toHaveProperty('error');
    expect(issues.preview('issue_update', { issue: '1', state: 'done' }, ctx())).toHaveProperty(
      'error',
    );
    expect(issues.preview('issue_update', { issue: '1', state: 'closed' }, ctx())).toMatchObject({
      risk: 'medium',
    });
  });
  it('the hint catches issue words', () => {
    const h = issues.group.hint!;
    for (const s of [
      'toma el issue #42',
      'mira el ticket',
      'en Linear',
      'JIRA PROJ-1',
      'arregla #12',
    ])
      expect(h.test(s)).toBe(true);
    expect(h.test('refactor the menu')).toBe(false);
  });
});
