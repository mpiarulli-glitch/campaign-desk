/** Failed requests return a normal error response so every form exits its busy state. */
export async function postReview(
  url: string,
  init: RequestInit,
): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
  } catch {
    return Response.json(
      {
        error:
          "Couldn't confirm the request. Check your connection and retry. Unsent feedback is kept in your draft.",
      },
      { status: 503 },
    );
  }
}
