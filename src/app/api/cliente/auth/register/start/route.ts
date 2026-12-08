import { NextResponse } from "next/server";
import { RegistrationError, startRegistration } from "@/lib/server/cliente-registration";
import { registrationSmsAvailable } from "@/lib/server/cliente-registration-sms";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET() {
  return NextResponse.json({ sms_available: registrationSmsAvailable() }, { headers: { "Cache-Control": "no-store" } });
}
export async function POST(req: Request) {
  try {
    if (Number(req.headers.get("content-length") || 0) > 8000) return NextResponse.json({ ok: false, error: "DATOS_INCOMPLETOS" }, { status: 413 });
    return NextResponse.json(await startRegistration(await req.json(), req), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof RegistrationError ? error.message : "REGISTRATION_UNAVAILABLE" }, { status: error instanceof RegistrationError ? error.status : 503, headers: { "Cache-Control": "no-store" } });
  }
}
