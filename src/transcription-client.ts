interface TranscriptionResponse {
  text: string;
  durationMs: number;
}

export async function requestTranscription(audio: Blob): Promise<TranscriptionResponse> {
  const response = await fetch("/api/transcriptions", {
    method: "POST",
    headers: { "Content-Type": "audio/wav" },
    body: audio,
  });
  const body: unknown = await response.json();
  if (response.ok && isTranscriptionResponse(body)) return body;
  if (isApiError(body)) throw new Error(body.error);
  throw new Error("语音识别失败，请稍后重试。");
}

function isTranscriptionResponse(value: unknown): value is TranscriptionResponse {
  return (
    typeof value === "object" &&
    value !== null &&
    "text" in value &&
    typeof value.text === "string" &&
    "durationMs" in value &&
    typeof value.durationMs === "number"
  );
}

function isApiError(value: unknown): value is { error: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    "error" in value &&
    typeof value.error === "string"
  );
}
