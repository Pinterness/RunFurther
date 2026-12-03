export function staffResponseMetadata(response, startedAt, receivedAt = Date.now()) {
  const serverDate = response.headers.get('Date'), serverMs = serverDate ? Date.parse(serverDate) : NaN;
  const retryAfter = response.headers.get('Retry-After');
  const wait = retryAfter === null ? NaN : /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - (Number.isFinite(serverMs) ? serverMs : receivedAt);
  return { serverDate, clockOffsetMs: Number.isFinite(serverMs) ? serverMs - (startedAt + receivedAt) / 2 : null,
    retryAfter, retryAfterMs: Number.isFinite(wait) ? Math.max(0, wait) : null };
}
export function staffResponseError(response, result, metadata) {
  return Object.assign(new Error(result.message || 'Không thực hiện được yêu cầu.'), { status: response.status, code: result.code, details: result.details, ...metadata });
}
