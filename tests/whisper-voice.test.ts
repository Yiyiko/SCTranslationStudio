import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  normalizeWhisperTrackList,
  resolveAssetGatewayOrigin,
} from '../src/lib/data-service';

describe('whisper voice gateway integration', () => {
  it('resolves self-hosted asset gateway origin and skips legacy sc-viewer.top', () => {
    expect(resolveAssetGatewayOrigin(DEFAULT_SETTINGS)).toBe('https://assets.283-studio.org');
    expect(
      resolveAssetGatewayOrigin({
        ...DEFAULT_SETTINGS,
        performanceAssetBaseUrl: 'https://service.sc-viewer.top/custom',
        cardArtBaseUrl: 'https://assets.283-studio.org/assets',
      }),
    ).toBe('https://assets.283-studio.org');
  });

  it('normalizes relative track URLs and sorts whisper tracks naturally', () => {
    const tracks = normalizeWhisperTrackList(
      {
        ok: true,
        supportIdolId: '2040120190',
        count: 3,
        totalBytes: 3000,
        tracks: [
          {
            filename: '10.m4a',
            relPath: 'sounds/voice/whisper/2040120190/10.m4a',
            url: '/assets/sounds/voice/whisper/2040120190/10.m4a',
            size: 1000,
            contentType: 'audio/mp4',
            title: '',
          },
          {
            filename: '2.m4a',
            relPath: 'sounds/voice/whisper/2040120190/2.m4a',
            url: '/assets/sounds/voice/whisper/2040120190/2.m4a',
            size: 1000,
            contentType: 'audio/mp4',
            title: 'Track 2',
          },
          {
            filename: '1.m4a',
            relPath: 'sounds/voice/whisper/2040120190/1.m4a',
            url: 'https://assets.283-studio.org/assets/sounds/voice/whisper/2040120190/1.m4a',
            size: 1000,
            contentType: 'audio/mp4',
            title: 'Track 1',
          },
        ],
      },
      'https://assets.283-studio.org/',
    );

    expect(tracks.map((t) => t.filename)).toEqual(['1.m4a', '2.m4a', '10.m4a']);
    expect(tracks[1].url).toBe(
      'https://assets.283-studio.org/assets/sounds/voice/whisper/2040120190/2.m4a',
    );
    expect(tracks[2].title).toBe('10');
  });
});
