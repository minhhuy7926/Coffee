import { describe, expect, it } from 'vitest';
import {
  buildPayosActivationCode,
  buildSepayActivationCode,
  parseQuickActivationInput,
} from './quickActivation';

describe('quickActivation smart paste & 1-line activation codes (Mức 2)', () => {
  const sampleClient = '12345678-aaaa-bbbb-cccc-1234567890ab';
  const sampleApiKey = 'abcdef12-3456-7890-abcd-ef1234567890';
  const sampleChecksum = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

  it('encodes and parses 1-line BREWPOS-PAYOS-V1 activation code cleanly', () => {
    const code = buildPayosActivationCode({
      clientId: sampleClient,
      apiKey: sampleApiKey,
      checksumKey: sampleChecksum,
    });
    expect(code.startsWith('BREWPOS-PAYOS-V1.')).toBe(true);

    const parsed = parseQuickActivationInput(`  ${code}  `);
    expect(parsed.ok).toBe(true);
    if (parsed.ok && parsed.provider === 'PAYOS') {
      expect(parsed.clientId).toBe(sampleClient);
      expect(parsed.apiKey).toBe(sampleApiKey);
      expect(parsed.checksumKey).toBe(sampleChecksum);
      expect(parsed.hints.clientIdHint).toBe('••••90ab');
      expect(parsed.hints.apiKeyHint).toBe('••••7890');
      expect(parsed.hints.checksumKeyHint).toBe('••••cdef');
    }
  });

  it('parses labeled multiline text copied from my.payos.vn or Zalo', () => {
    const raw = `
      Client ID: ${sampleClient}
      API Key: ${sampleApiKey}
      Checksum Key: ${sampleChecksum}
    `;
    const parsed = parseQuickActivationInput(raw);
    expect(parsed.ok).toBe(true);
    if (parsed.ok && parsed.provider === 'PAYOS') {
      expect(parsed.clientId).toBe(sampleClient);
      expect(parsed.apiKey).toBe(sampleApiKey);
      expect(parsed.checksumKey).toBe(sampleChecksum);
    }
  });

  it('parses raw JSON and 3 bare lines in standard order', () => {
    const jsonParsed = parseQuickActivationInput(
      JSON.stringify({
        PAYOS_CLIENT_ID: sampleClient,
        PAYOS_API_KEY: sampleApiKey,
        PAYOS_CHECKSUM_KEY: sampleChecksum,
      }),
    );
    expect(jsonParsed.ok).toBe(true);

    const bareParsed = parseQuickActivationInput(`${sampleClient}\n${sampleApiKey}\n${sampleChecksum}`);
    expect(bareParsed.ok).toBe(true);
  });

  it('encodes and parses SePay activation code and rejects invalid inputs honestly', () => {
    const sepayCode = buildSepayActivationCode({
      apiToken: 'SEPAY_TOKEN_SAMPLE_1234567890',
      accountNumber: '668885555',
    });
    const parsed = parseQuickActivationInput(sepayCode);
    expect(parsed.ok).toBe(true);
    if (parsed.ok && parsed.provider === 'SEPAY') {
      expect(parsed.apiToken).toBe('SEPAY_TOKEN_SAMPLE_1234567890');
      expect(parsed.accountNumber).toBe('668885555');
    }

    expect(parseQuickActivationInput('not-a-valid-code').ok).toBe(false);
    expect(parseQuickActivationInput('BREWPOS-PAYOS-V1.corrupt!!!').ok).toBe(false);
  });
});
