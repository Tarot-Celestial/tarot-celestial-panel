function smsCredentials() {
  const service = process.env.TWILIO_REGISTRATION_VERIFY_SERVICE_SID?.trim();
  const account = process.env.TWILIO_ACCOUNT_SID?.trim();
  const token = process.env.TWILIO_AUTH_TOKEN?.trim();
  if (!service || !/^VA[0-9a-f]{32}$/i.test(service) || !account || !token) return null;
  return { service, authorization: "Basic " + Buffer.from(account + ":" + token).toString("base64") };
}

export function registrationSmsAvailable() {
  return smsCredentials() !== null;
}

async function postVerification(path: string, fields: Record<string, string>, timeout: number) {
  const config = smsCredentials();
  if (!config) throw new Error("REGISTRATION_SMS_UNAVAILABLE");
  return fetch("https://verify.twilio.com/v2/Services/" + config.service + "/Verifications" + path, {
    method: "POST",
    headers: { Authorization: config.authorization, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields),
    signal: AbortSignal.timeout(timeout),
    cache: "no-store",
  });
}

export async function sendRegistrationSms(phoneDigits: string, code: string, previousSid?: unknown): Promise<string> {
  // Verify can reuse a pending verification. Cancel it before sending a fresh app code.
  if (typeof previousSid === "string" && /^VE[0-9a-f]{32}$/i.test(previousSid)) {
    const canceled = await postVerification("/" + previousSid, { Status: "canceled" }, 3500);
    if (!canceled.ok && canceled.status !== 404) throw new Error("REGISTRATION_SMS_UNAVAILABLE");
  }
  const response = await postVerification("", { To: "+" + phoneDigits, Channel: "sms", Locale: "es", CustomCode: code }, 12_000);
  const result = await response.json().catch(() => null);
  if (!response.ok || result?.status !== "pending" || result?.channel !== "sms" || !/^VE[0-9a-f]{32}$/i.test(result.sid || "")) {
    throw new Error("REGISTRATION_SMS_UNAVAILABLE");
  }
  return result.sid;
}

export async function reportRegistrationSmsVerified(sid: unknown) {
  if (typeof sid !== "string" || !/^VE[0-9a-f]{32}$/i.test(sid)) return;
  try {
    const response = await postVerification("/" + sid, { Status: "approved" }, 3500);
    if (!response.ok && response.status !== 404) console.warn("REGISTRATION_SMS_FEEDBACK_UNAVAILABLE");
  } catch {
    console.warn("REGISTRATION_SMS_FEEDBACK_UNAVAILABLE");
  }
}
