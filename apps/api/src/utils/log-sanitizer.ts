const SENSITIVE_QUERY_KEY =
  /^(?:x-amz-signature|x-amz-credential|x-amz-security-token|signature|token|access_token|refresh_token|api_key|apikey|password|secret|secret_access_key|authorization|key)$/i;

const REDACTED = "[REDACTED]";

export function sanitizeUrlForLogging(rawUrl: string): string {
  try {
    const isAbsolute = /^[a-z][a-z0-9+.-]*:\/\//i.test(rawUrl);
    const parsed = new URL(rawUrl, "http://localhost");

    for (const key of Array.from(parsed.searchParams.keys())) {
      if (SENSITIVE_QUERY_KEY.test(key)) {
        parsed.searchParams.set(key, REDACTED);
      }
    }

    const pathAndQuery = `${parsed.pathname}${parsed.search}`;
    return isAbsolute ? `${parsed.origin}${pathAndQuery}` : pathAndQuery;
  } catch {
    return rawUrl.replace(
      /([?&][^=&#]*(?:signature|credential|token|password|secret|api[_-]?key|key)[^=&#]*=)[^&#]*/gi,
      `$1${REDACTED}`,
    );
  }
}

export function sanitizeLogString(value: string): string {
  return value
    .replace(/\bpostgres(?:ql)?:\/\/[^\s"'`]+/gi, "postgresql://[REDACTED]")
    .replace(
      /([?&](?:x-amz-signature|x-amz-credential|x-amz-security-token|signature|token|access_token|refresh_token|api[_-]?key|password|secret|secret_access_key|key)=)[^&\s"'`]+/gi,
      `$1${REDACTED}`,
    )
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]")
    .replace(
      /\b(password|passwd|secret|secret[_-]?access[_-]?key|access[_-]?key[_-]?id)\s*[:=]\s*[^\s,;"'`]+/gi,
      `$1=${REDACTED}`,
    )
    .slice(0, 1000);
}
