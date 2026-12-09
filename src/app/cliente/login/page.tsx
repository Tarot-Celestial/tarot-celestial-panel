"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, ChevronDown, Eye, EyeOff, LoaderCircle, LockKeyhole, ShieldCheck, UserRoundPlus } from "lucide-react";
import ClientAuthShell from "@/components/cliente/ClientAuthShell";
import styles from "@/components/cliente/ClientAuthShell.module.css";
import { clientDestination, clientRecoveryHref } from "@/lib/client-entry";
import { supabaseClienteBrowser } from "@/lib/supabase-browser";
import {
  COUNTRY_OPTIONS,
  DEFAULT_COUNTRY_CODE,
  buildInternationalPhone,
  getCountryByCode,
  guessDefaultCountry,
  normalizeLocalPhone,
} from "@/lib/countries";
import { countryFlag, friendlyAuthError, localPhoneMaxLength, validateLocalPhone } from "@/lib/client-auth-ui";

const sb = supabaseClienteBrowser();
const RESEND_DELAY = 60_000;

type LoginMode = "password" | "setup";
type RegistrationChannel = "email" | "sms";
type RegistrationProfile = {
  name: string;
  email?: string;
  phone: string;
  country: string;
  channel: RegistrationChannel;
  source: string | null;
};
type RegistrationChallenge = {
  id: string;
  profile: RegistrationProfile;
  resendAt: number;
};

function getRedirectPath() {
  return clientDestination(window.location.search);
}

export default function ClienteLoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<LoginMode>("password");
  const [countryCode, setCountryCode] = useState(DEFAULT_COUNTRY_CODE);
  const [phoneInput, setPhoneInput] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [registrationChannel, setRegistrationChannel] = useState<RegistrationChannel>("sms");
  const [smsAvailable, setSmsAvailable] = useState<boolean | null>(null);
  const [challenge, setChallenge] = useState<RegistrationChallenge | null>(null);
  const [verificationCode, setVerificationCode] = useState("");
  const [createPassword, setCreatePassword] = useState("");
  const [resendSeconds, setResendSeconds] = useState(0);
  const [pending, setPending] = useState<"login" | "start" | "resend" | "complete" | null>(null);
  const [phoneError, setPhoneError] = useState("");
  const [msg, setMsg] = useState("");
  const [notice, setNotice] = useState("");
  const codeInput = useRef<HTMLInputElement>(null);

  const country = getCountryByCode(countryCode);
  const phoneDigits = buildInternationalPhone(country, phoneInput).replace(/\D/g, "");
  const channel = smsAvailable && registrationChannel === "sms" ? "sms" : "email";
  const loading = pending !== null;
  const registering = mode === "setup";
  const confirming = registering && challenge !== null;
  const challengeId = challenge?.id;
  const resendAt = challenge?.resendAt;

  useEffect(() => {
    setCountryCode(guessDefaultCountry().code);
    if (new URLSearchParams(window.location.search).get("source") === "instagram") setMode("setup");
    void sb.auth.getSession().then(({ data }) => {
      if (data.session?.user) router.replace(getRedirectPath());
    });
  }, [router]);

  useEffect(() => {
    if (mode !== "setup") return;
    const request = new AbortController();
    const deadline = setTimeout(() => {
      request.abort();
      setSmsAvailable(false);
    }, 5000);
    void fetch("/api/cliente/auth/register/start", { cache: "no-store", signal: request.signal })
      .then(async response => response.ok && (await response.json()).sms_available === true)
      .then(available => { if (!request.signal.aborted) setSmsAvailable(available); })
      .catch(() => { if (!request.signal.aborted) setSmsAvailable(false); })
      .finally(() => clearTimeout(deadline));
    return () => { clearTimeout(deadline); request.abort(); };
  }, [mode]);

  useEffect(() => {
    if (confirming && challengeId) codeInput.current?.focus();
  }, [confirming, challengeId]);

  useEffect(() => {
    if (!resendAt) return;
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((resendAt - Date.now()) / 1000));
      setResendSeconds(remaining);
      if (remaining === 0) clearInterval(timer);
    };
    const timer = setInterval(tick, 1000);
    tick();
    return () => clearInterval(timer);
  }, [resendAt]);

  function clearChallenge() {
    setChallenge(null);
    setVerificationCode("");
    setCreatePassword("");
    setMsg("");
    setNotice("");
  }

  function updateMode(nextMode: LoginMode) {
    if (loading || nextMode === mode) return;
    clearChallenge();
    setPhoneError("");
    setPassword("");
    setMode(nextMode);
  }

  function navigateTabs(event: KeyboardEvent<HTMLDivElement>) {
    if (loading || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const nextMode = event.key === "Home" ? "password"
      : event.key === "End" ? "setup"
      : mode === "password" ? "setup" : "password";
    updateMode(nextMode);
    event.currentTarget.querySelector<HTMLButtonElement>("#access-tab-" + nextMode)?.focus();
  }

  function validatePhone() {
    const error = validateLocalPhone(country, phoneInput);
    setPhoneError(error);
    return !error;
  }

  async function loginWithPassword() {
    if (!validatePhone()) return;
    if (!password.trim()) {
      setMsg("Escribe tu contraseña para continuar.");
      return;
    }

    try {
      setPending("login");
      setMsg("");
      const response = await fetch("/api/cliente/auth/password/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: phoneDigits, password }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.ok || !result.access_token || !result.refresh_token) {
        throw new Error(result?.error || "INVALID_LOGIN_CREDENTIALS");
      }
      const { error } = await sb.auth.setSession({ access_token: result.access_token, refresh_token: result.refresh_token });
      if (error) throw error;
      router.replace(getRedirectPath());
    } catch (error) {
      setMsg(friendlyAuthError(error, "No hemos podido iniciar sesión. Revisa tus datos."));
    } finally {
      setPending(null);
    }
  }

  async function requestCode(profile: RegistrationProfile, resend = false) {
    try {
      setPending(resend ? "resend" : "start");
      setMsg("");
      setNotice("");
      const response = await fetch("/api/cliente/auth/register/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(profile),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.ok || typeof result.challenge_id !== "string" || !result.challenge_id) {
        throw new Error(result?.error || "REGISTRATION_UNAVAILABLE");
      }
      setVerificationCode("");
      setResendSeconds(RESEND_DELAY / 1000);
      setChallenge({ id: result.challenge_id, profile, resendAt: Date.now() + RESEND_DELAY });
      if (resend) setNotice("Te enviamos un código nuevo.");
    } catch (error) {
      setMsg(friendlyAuthError(error, "No hemos podido enviar el código. Inténtalo de nuevo."));
    } finally {
      setPending(null);
    }
  }

  function startRegistration() {
    if (smsAvailable === null || !validatePhone()) return;
    if (name.trim().length < 2) {
      setMsg("Escribe tu nombre.");
      return;
    }
    const contactEmail = email.trim();
    if (channel === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) {
      setMsg("Escribe un correo válido.");
      return;
    }
    void requestCode({
      name: name.trim(), phone: phoneDigits, country: countryCode, channel,
      email: channel === "email" ? contactEmail : undefined,
      source: new URLSearchParams(window.location.search).get("source"),
    });
  }

  async function confirmRegistration(id: string) {
    if (!/^\d{6}$/.test(verificationCode)) {
      setMsg("Escribe el código de seis dígitos.");
      return;
    }
    if (createPassword.length < 8) {
      setMsg("La contraseña debe tener al menos 8 caracteres.");
      return;
    }
    try {
      setPending("complete");
      setMsg("");
      setNotice("");
      const response = await fetch("/api/cliente/auth/register/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          challenge_id: id, code: verificationCode,
          password: createPassword, password_confirm: createPassword,
        }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.ok || !result.alias_email) {
        throw new Error(result?.error || "REGISTRATION_UNAVAILABLE");
      }
      const { error } = await sb.auth.signInWithPassword({ email: String(result.alias_email), password: createPassword });
      if (error) {
        clearChallenge();
        setMode("password");
        setNotice("Tu cuenta ya está creada. Entra con tu teléfono y la contraseña que acabas de elegir.");
        return;
      }
      router.replace(getRedirectPath());
    } catch (error) {
      setMsg(friendlyAuthError(error, "No hemos podido completar el registro. Inténtalo de nuevo."));
    } finally {
      setPending(null);
    }
  }

  function submitCurrentMode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    if (mode === "password") void loginWithPassword();
    else if (challenge) void confirmRegistration(challenge.id);
    else startRegistration();
  }

  const title = confirming ? "Confirma tu acceso" : registering ? "Crea tu cuenta" : "Entra a tu panel";
  const submitLabel = confirming ? "Confirmar y entrar" : registering ? "Enviar código" : "Entrar a mi panel";

  return (
    <ClientAuthShell title="Tarot Celestial" compact>
      <div className={styles.tabs} role="tablist" aria-label="Acceso al panel" onKeyDown={navigateTabs}>
        <button id="access-tab-password" type="button" role="tab" aria-controls="client-access-panel"
          aria-selected={!registering} tabIndex={registering ? -1 : 0}
          className={registering ? styles.tab : styles.tab + " " + styles.tabActive} onClick={() => updateMode("password")}>
          <LockKeyhole size={18} aria-hidden="true" /> Entrar
        </button>
        <button id="access-tab-setup" type="button" role="tab" aria-controls="client-access-panel"
          aria-selected={registering} tabIndex={registering ? 0 : -1}
          className={registering ? styles.tab + " " + styles.tabActive : styles.tab} onClick={() => updateMode("setup")}>
          <UserRoundPlus size={19} aria-hidden="true" /> Crear cuenta
        </button>
      </div>
      <div id="client-access-panel" role="tabpanel" aria-labelledby={"access-tab-" + mode}>
        <form className={styles.form} aria-labelledby="access-heading" onSubmit={submitCurrentMode} noValidate>
          <div className={styles.accessHeading}>
            {registering && <div className={styles.accessProgress}>
              <span>Paso {confirming ? 2 : 1} de 2</span>
              <div aria-hidden="true" data-complete={confirming}><span /><span /></div>
            </div>}
            <h2 id="access-heading">{title}</h2>
            {confirming && <p id="register-code-help">
              {challenge.profile.channel === "sms"
                ? "SMS al " + getCountryByCode(challenge.profile.country).dialCode + " ••• ••• " + challenge.profile.phone.slice(-4)
                : "Correo a " + challenge.profile.email}
            </p>}
          </div>

          {registering && !confirming && <div className={styles.field}>
            <label className={styles.label} htmlFor="register-name">Nombre</label>
            <div className={styles.inputShell}>
              <input id="register-name" className={styles.input} autoComplete="given-name" value={name} maxLength={80}
                onChange={event => { setName(event.target.value); setMsg(""); }} disabled={loading} />
            </div>
          </div>}

          {!confirming && <div className={styles.field}>
            <label className={styles.label} htmlFor="client-phone">Teléfono</label>
            <div className={styles.phoneShell + (phoneError ? " " + styles.invalid : "")}>
              <div className={styles.dialPicker}>
                <span aria-hidden="true">{countryFlag(country.code)}</span>
                <span aria-hidden="true">{country.dialCode}</span>
                <ChevronDown size={16} aria-hidden="true" />
                <select id="client-country" aria-label="País y prefijo" value={countryCode} disabled={loading}
                  onChange={event => { setCountryCode(event.target.value); setPhoneInput(""); setPhoneError(""); setMsg(""); }}>
                  {COUNTRY_OPTIONS.map(option => <option key={option.code} value={option.code}>{option.label} · {option.dialCode}</option>)}
                </select>
              </div>
              <input id="client-phone" className={styles.input} type="tel" inputMode="tel" autoComplete="tel-national"
                placeholder={country.hint || "Tu número"} value={phoneInput} maxLength={localPhoneMaxLength(country)}
                onChange={event => {
                  setPhoneInput(normalizeLocalPhone(event.target.value).slice(0, localPhoneMaxLength(country)));
                  setPhoneError("");
                  setMsg("");
                }}
                onBlur={() => { if (phoneInput) validatePhone(); }}
                aria-invalid={Boolean(phoneError)} aria-describedby={phoneError ? "client-phone-error" : undefined} disabled={loading} />
            </div>
            {phoneError && <span id="client-phone-error" className={styles.errorText} role="alert">{phoneError}</span>}
          </div>}

          {mode === "password" && <PasswordField key="login" id="client-password" label="Contraseña" value={password}
            onChange={value => { setPassword(value); setMsg(""); }} loading={loading} />}

          {registering && !confirming && smsAvailable !== null && <>
            {smsAvailable && <fieldset className={styles.registrationChannels} disabled={loading}>
              <legend className={styles.label}>Recibir código por</legend>
              <div>
                <label><input type="radio" name="registration-channel" value="sms" checked={channel === "sms"}
                  onChange={() => { setRegistrationChannel("sms"); setMsg(""); }} /> SMS</label>
                <label><input type="radio" name="registration-channel" value="email" checked={channel === "email"}
                  onChange={() => { setRegistrationChannel("email"); setMsg(""); }} /> Correo electrónico</label>
              </div>
            </fieldset>}
            {channel === "email" && <div className={styles.field}>
              <label className={styles.label} htmlFor="register-email">Correo electrónico</label>
              <div className={styles.inputShell}>
                <input id="register-email" className={styles.input} type="email" autoComplete="email" value={email} maxLength={254}
                  onChange={event => { setEmail(event.target.value); setMsg(""); }} disabled={loading} />
              </div>
            </div>}
          </>}

          {confirming && <>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="register-code">Código de 6 dígitos</label>
              <div className={styles.inputShell}>
                <input ref={codeInput} id="register-code" className={styles.input + " " + styles.accessCode}
                  inputMode="numeric" autoComplete="one-time-code" aria-describedby="register-code-help" placeholder="000 000"
                  value={verificationCode} onChange={event => { setVerificationCode(event.target.value.replace(/\D/g, "").slice(0, 6)); setMsg(""); }}
                  readOnly={loading} />
              </div>
              <div className={styles.codeActions}>
                <button type="button" className={styles.linkButton} onClick={clearChallenge} disabled={loading}>
                  {challenge.profile.channel === "sms" ? "Cambiar número" : "Cambiar datos"}
                </button>
                <button type="button" className={styles.linkButton} disabled={loading || resendSeconds > 0}
                  onClick={() => void requestCode(challenge.profile, true)}>
                  {pending === "resend" ? "Reenviando…" : resendSeconds > 0 ? "Reenviar en " + resendSeconds + " s" : "Reenviar código"}
                </button>
              </div>
            </div>
            <PasswordField key="registration" id="client-new-password" label="Crea tu contraseña" value={createPassword}
              onChange={value => { setCreatePassword(value); setMsg(""); }} loading={loading} registration />
          </>}

          {msg && <div className={styles.message} role="alert"><AlertCircle size={17} aria-hidden="true" /><span>{msg}</span></div>}
          {notice && <p className={styles.accessNotice} role="status">{notice}</p>}
          <button type="submit" className={styles.primaryButton} disabled={loading || (registering && !confirming && smsAvailable === null)}>
            {loading ? <LoaderCircle className={styles.spinner} size={18} aria-hidden="true" /> :
              mode === "password" ? <ShieldCheck size={19} aria-hidden="true" /> : null}
            {pending === "start" ? "Enviando código…" : pending === "login" || pending === "complete" ? "Comprobando…" : submitLabel}
          </button>
          {!confirming && <button type="button" className={styles.linkButton} disabled={loading}
            onClick={() => router.push(clientRecoveryHref(window.location.search))}>
            Recuperar o activar mi acceso
          </button>}
        </form>
      </div>
    </ClientAuthShell>
  );
}
function PasswordField({ id, label, value, onChange, loading, registration = false }: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  loading: boolean;
  registration?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={id}>{label}</label>
      <div className={styles.inputShell}>
        {!registration && <LockKeyhole className={styles.fieldIcon} size={16} aria-hidden="true" />}
        <input id={id} className={styles.input} type={visible ? "text" : "password"}
          autoComplete={registration ? "new-password" : "current-password"}
          placeholder={registration ? "Mínimo 8 caracteres" : "Tu contraseña"}
          minLength={registration ? 8 : undefined} maxLength={registration ? 128 : undefined}
          value={value} onChange={event => onChange(event.target.value)} disabled={loading} />
        <button type="button" className={styles.iconButton} onClick={() => setVisible(current => !current)}
          aria-label={visible ? "Ocultar contraseña" : "Mostrar contraseña"} disabled={loading}>
          {visible ? <EyeOff size={19} aria-hidden="true" /> : <Eye size={19} aria-hidden="true" />}
        </button>
      </div>
    </div>
  );
}
