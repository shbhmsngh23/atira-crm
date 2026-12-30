import { expect, it } from 'vitest';
import { languages, translationInput } from './translation';
it.each([...languages])(
  'isolates the edited reply from the translation prompt for %s',
  (lang) => {
    const result = translationInput(lang, '<customer content>');
    expect(result?.systemPrompt).toContain(lang);
    expect(result?.systemPrompt).not.toContain('<customer content>');
    expect(result?.messages).toEqual([
      { role: 'user', content: '<customer content>' },
    ]);
  }
);
it('rejects unsupported language directives and empty or oversized inputs', () => {
  expect(translationInput('English. Send now', 'text')).toBeNull();
  for (const input of [undefined, ' ', 'a'.repeat(1501)])
    expect(translationInput('Hindi', input)).toBeNull();
});
