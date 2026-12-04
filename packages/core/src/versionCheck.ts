export interface VersionCheckResult {
  ok: boolean;
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  releaseUrl: string | null;
  message: string;
}

export interface SimpleFetchResponse {
  ok: boolean;
  status?: number;
  json(): Promise<unknown>;
}

export type VersionFetcher = (url: string, init?: { headers?: Record<string, string> }) => Promise<SimpleFetchResponse>;

export interface VersionCheckOptions {
  currentVersion: string;
  repo?: string;
  demo?: boolean;
  fetcher?: VersionFetcher;
}

function parseSemver(raw: string): [number, number, number] {
  const cleaned = raw.trim().replace(/^v/i, '').split('-')[0];
  const parts = cleaned.split('.').map((n) => Number.parseInt(n, 10));
  return [
    Number.isFinite(parts[0]) ? parts[0] : 0,
    Number.isFinite(parts[1]) ? parts[1] : 0,
    Number.isFinite(parts[2]) ? parts[2] : 0,
  ];
}

export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

/**
 * Consent-only version check against GitHub Releases API.
 * Never downloads binaries automatically and performs zero network I/O in demo mode.
 */
export async function checkForMevoreUpdate(
  options: VersionCheckOptions
): Promise<VersionCheckResult> {
  const currentVersion = options.currentVersion.trim().replace(/^v/i, '');
  if (options.demo) {
    return {
      ok: true,
      currentVersion,
      latestVersion: currentVersion,
      updateAvailable: false,
      releaseUrl: null,
      message: `Demo mode: running v${currentVersion} (no network requests made).`,
    };
  }

  const repo = options.repo ?? 'mayorXBT/mevore';
  const url = `https://api.github.com/repos/${repo}/releases/latest`;
  const fetcher: VersionFetcher =
    options.fetcher ?? ((u, init) => fetch(u, init) as Promise<SimpleFetchResponse>);

  try {
    const res = await fetcher(url, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `Mevore/${currentVersion}`,
      },
    });
    if (!res.ok) {
      return {
        ok: false,
        currentVersion,
        latestVersion: null,
        updateAvailable: false,
        releaseUrl: null,
        message: `No published release found yet (HTTP ${res.status ?? 'error'}).`,
      };
    }

    const body = (await res.json()) as { tag_name?: unknown; html_url?: unknown } | null;
    const tag = typeof body?.tag_name === 'string' ? body.tag_name.trim() : '';
    const releaseUrl = typeof body?.html_url === 'string' ? body.html_url.trim() : null;
    if (!tag) {
      return {
        ok: false,
        currentVersion,
        latestVersion: null,
        updateAvailable: false,
        releaseUrl,
        message: 'Release response did not contain a valid version tag.',
      };
    }

    const latestVersion = tag.replace(/^v/i, '');
    const updateAvailable = compareSemver(latestVersion, currentVersion) > 0;
    return {
      ok: true,
      currentVersion,
      latestVersion,
      updateAvailable,
      releaseUrl,
      message: updateAvailable
        ? `Mevore v${latestVersion} is available (current: v${currentVersion}).`
        : `You are up to date (v${currentVersion}).`,
    };
  } catch (err) {
    return {
      ok: false,
      currentVersion,
      latestVersion: null,
      updateAvailable: false,
      releaseUrl: null,
      message: `Version check failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
