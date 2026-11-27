import { describe, expect, it, vi } from 'vitest';

import { GeminiSttProvider } from './gemini-stt-provider';

describe('GeminiSttProvider', () => {
  it('Gemini returns structured {text, language} JSON and parses it', async () => {
    const generateContent = vi.fn().mockResolvedValue({
      text: '{"text":"مرحبا يا دكتور","language":"ar"}',
    });
    const provider = new GeminiSttProvider({
      apiKey: 'test-key',
      model: 'gemini-2.5-flash',
      client: { models: { generateContent } },
    });

    const result = await provider.transcribe({
      audio: Buffer.from('audio'),
      mimeType: 'audio/webm',
      language: 'ar',
      vocabulary: [],
    });

    expect(result).toEqual({
      text: 'مرحبا يا دكتور',
      language: 'ar',
    });

    const request = generateContent.mock.calls[0]?.[0] as {
      contents: Array<{ parts: Array<{ text?: string }> }>;
    };
    expect(request.contents[0]?.parts[0]?.text).toContain('Return strict JSON');
    expect(request.contents[0]?.parts[0]?.text).toContain('"text"');
    expect(request.contents[0]?.parts[0]?.text).toContain('"language"');
    expect(request.contents[0]?.parts[0]?.text).toContain('Primary language hint is "ar"');
  });

  it('always includes an explicit language hint, defaulting to ar for unknown values', async () => {
    const generateContent = vi.fn().mockResolvedValue({
      text: '{"text":"hello","language":"en"}',
    });
    const provider = new GeminiSttProvider({
      apiKey: 'test-key',
      model: 'gemini-2.5-flash',
      client: { models: { generateContent } },
    });

    await provider.transcribe({
      audio: Buffer.from('audio'),
      mimeType: 'audio/webm',
      language: 'en',
      vocabulary: [],
    });

    const request = generateContent.mock.calls[0]?.[0] as {
      contents: Array<{ parts: Array<{ text?: string }> }>;
    };
    expect(request.contents[0]?.parts[0]?.text).toContain('Primary language hint is "en"');
  });
});
