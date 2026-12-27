import assert from 'node:assert/strict';
import test from 'node:test';
import { lineText, plainLine, postText } from '../src/services/PostText';

const LINK = 'https://example.com/a/page?utm=1';

test('an address in a post reads as a short working link', () => {
  assert.equal(postText(`Read ${LINK}. Then *rest*`, 500), `Read [example.com/a/page](<${LINK}>). Then \\*rest\\*`);
  assert.equal(postText('www.example.com/a, discord.gg/abc and discord.com/invite/abc', 500),
    '[www.example.com/a](<https://www.example.com/a>), [discord.gg/abc](<https://discord.gg/abc>) and [discord.com/invite/abc](<https://discord.com/invite/abc>)');
  assert.equal(postText('Not awww.example or me@www.example.com', 500), 'Not awww.example or me@\u200bwww.example.com');
});

test('a post cannot hide a target, mention anyone or format the card', () => {
  assert.equal(postText('[Your bank](https://evil.test/login) @everyone <@123> # x', 500),
    '\\[Your bank\\]\\([evil.test/login](<https://evil.test/login>)\\) @\u200beveryone \\<@\u200b123\\> \\# x');
  assert.equal(postText('[@everyone https://medium.com/@ada', 500), '\\[@\u200beveryone [medium.com/@ada](<https://medium.com/@ada>)', 'the target keeps its own @');
  assert.equal(postText('a\u202e\r\n\n\n\nb \t c', 500), 'a\n\nb c');
});

test('text over the limit never ends inside a link, an escape or a character', () => {
  const text = `Words ${LINK} and 😀 *more* @you`, whole = postText(text, 500);
  assert.equal(postText(text, whole.length), whole);
  for (let limit = 1; limit < whole.length; limit++) {
    const cut = postText(text, limit);
    assert(cut.length <= limit && cut.endsWith('…'), String(limit));
    assert(whole.startsWith(cut.slice(0, -1)), cut);
    assert(!cut.includes('](<') || cut.includes(`(<${LINK}>)`), cut);
    assert(!/[\ud800-\udbff]…$/.test(cut) && !/\\…$|@…$/.test(cut), cut);
  }
});

test('names and titles stay on one line and show an address as its site', () => {
  assert.equal(plainLine('Ada\n https://www.example.com/ada  *x*', 100), 'Ada example.com/ada *x*');
  assert.equal(lineText('Ada_ @here https://example.com', 100), 'Ada\\_ @\u200bhere example.com');
  assert.equal(lineText('*'.repeat(10), 7), `${'\\*'.repeat(3)}…`);
});
