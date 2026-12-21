export type AuthCallbackParams =
  | { kind: 'code'; code: string }
  | { kind: 'error'; error: string; description?: string }
  | { kind: 'missing' };

const decode = (value: string): string => {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '));
  } catch {
    // Malformed percent-encoding: keep the raw text rather than dropping the value.
    return value;
  }
};

const parseParams = (part: string): Map<string, string> => {
  const params = new Map<string, string>();
  for (const pair of part.split('&')) {
    if (!pair) continue;
    const index = pair.indexOf('=');
    const name = decode(index === -1 ? pair : pair.slice(0, index));
    const value = index === -1 ? '' : decode(pair.slice(index + 1));
    if (!params.has(name)) params.set(name, value);
  }
  return params;
};

/** Reads the PKCE `code` or OAuth error from query or fragment parameters. */
export function readAuthCallbackParams(
  params: Readonly<Record<string, string | undefined>>,
): AuthCallbackParams {
  const error = params.error?.trim();
  if (error) {
    const description = params.error_description?.trim();
    return description ? { kind: 'error', error, description } : { kind: 'error', error };
  }
  const code = params.code?.trim();
  return code ? { kind: 'code', code } : { kind: 'missing' };
}

/** Parses an OAuth redirect URL such as `vroam://auth/callback?code=…`. */
export function parseAuthCallbackUrl(url: string): AuthCallbackParams {
  const hashIndex = url.indexOf('#');
  const beforeHash = hashIndex === -1 ? url : url.slice(0, hashIndex);
  const fragment = hashIndex === -1 ? '' : url.slice(hashIndex + 1);
  const queryIndex = beforeHash.indexOf('?');
  const query = queryIndex === -1 ? '' : beforeHash.slice(queryIndex + 1);

  const merged = parseParams(fragment);
  for (const [name, value] of parseParams(query)) merged.set(name, value);
  return readAuthCallbackParams(Object.fromEntries(merged));
}
