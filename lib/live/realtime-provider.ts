import "server-only";

import { REALTIME_PREFERRED_MODEL } from "./realtime-pricing";

const CALLS_URL = "https://api.openai.com/v1/realtime/calls";
const CALL_ID = /^rtc_[A-Za-z0-9_-]+$/;

interface CallAdmission {
  // This must claim a new, durable reservation and arrange provider hangup
  // before the deadline. Repeated operations must return false.
  admit: () => Promise<boolean>;
  // Persist the provider ID against that reservation before exposing SDP.
  recordCall: (callId: string) => Promise<void>;
}

export async function hangUpRealtimeCall(
  callId: string,
  apiKey: string,
  fetcher = fetch
) {
  if (!CALL_ID.test(callId)) {
    throw new Error("Invalid Realtime call ID.");
  }
  const response = await fetcher(`${CALLS_URL}/${callId}/hangup`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    redirect: "error",
  });
  if (!response.ok) {
    throw new Error("Realtime hangup failed.");
  }
}

function isAudioOnlyOffer(offer: string): boolean {
  if (offer.length > 65_536 || /\r(?!\n)|\0/.test(offer)) {
    return false;
  }
  const lines = offer.split(/\r?\n/);
  const media = lines.filter((line) => /^\s*m=/i.test(line));
  return (
    lines[0] === "v=0" &&
    media.length === 1 &&
    /^m=audio [1-9]\d* UDP\/TLS\/RTP\/SAVPF \d+(?: \d+)*$/.test(media[0])
  );
}

export async function createRealtimeCall(
  offer: string,
  apiKey: string,
  admission: CallAdmission,
  fetcher = fetch
) {
  if (!apiKey || !isAudioOnlyOffer(offer)) {
    throw new Error("Invalid Realtime call request.");
  }
  if (!(await admission.admit())) {
    throw new Error("Realtime admission denied.");
  }
  const form = new FormData();
  form.set("sdp", offer);
  form.set(
    "session",
    JSON.stringify({
      type: "realtime",
      model: REALTIME_PREFERRED_MODEL,
      audio: {
        input: {
          turn_detection: {
            type: "server_vad",
            create_response: true,
            interrupt_response: true,
          },
        },
      },
    })
  );
  // Keep the hold on ambiguous failures until provider reconciliation.
  const response = await fetcher(CALLS_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
    redirect: "error",
  });
  if (!response.ok) {
    throw new Error("Realtime signaling failed.");
  }
  const callId = response.headers.get("location")?.split("/").pop();
  if (!callId || !CALL_ID.test(callId)) {
    throw new Error("Realtime provider omitted a valid call ID.");
  }
  try {
    await admission.recordCall(callId);
    const answer = await response.text();
    if (!answer.startsWith("v=0")) {
      throw new Error("Invalid Realtime answer.");
    }
    return answer;
  } catch (error) {
    await hangUpRealtimeCall(callId, apiKey, fetcher);
    throw error;
  }
}
