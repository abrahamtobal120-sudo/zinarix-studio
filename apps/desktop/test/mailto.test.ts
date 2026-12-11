import { describe, expect, it } from 'vitest';
import { offerMailDraft, onMailDraft, parseMailto } from '../src/renderer/components/mailto';

describe('mailto links', () => {
  it('reads recipients, cc, subject and body', () => {
    expect(
      parseMailto('mailto:ana@x.com,beto@y.com?cc=c%40z.com&subject=Hola%20mundo&body=L1%0AL2'),
    ).toEqual({
      to: 'ana@x.com, beto@y.com',
      cc: 'c@z.com',
      subject: 'Hola mundo',
      text: 'L1\nL2',
    });
  });

  it('handles a bare mailto, extra "to" and odd casing', () => {
    expect(parseMailto('MAILTO:')).toEqual({ to: '', subject: '', text: '' });
    expect(parseMailto('mailto:a@b.com?To=c@d.com&SUBJECT=x')).toEqual({
      to: 'a@b.com, c@d.com',
      subject: 'x',
      text: '',
    });
  });

  it('keeps a draft until the Mail panel listens', () => {
    offerMailDraft({ to: 'a@b.com', subject: 's', text: '' });
    const got: string[] = [];
    const off = onMailDraft((d) => got.push(d.to));
    offerMailDraft({ to: 'c@d.com', subject: '', text: '' });
    off();
    expect(got).toEqual(['a@b.com', 'c@d.com']);
  });
});
