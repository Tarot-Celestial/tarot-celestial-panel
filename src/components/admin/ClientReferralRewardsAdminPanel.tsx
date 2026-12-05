"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Check, ChevronRight, Coins, Crown, Flame, Gift, Plus, RefreshCw, Save, Sparkles, Timer, Trash2 } from "lucide-react";
import { supabaseBrowser } from "@/lib/supabase-browser";
import { REFERRALS_CHANGED, referralRewardItems, referralRewardItemDescription, type ReferralReward, type ReferralRewardItem } from "@/lib/client-referrals";
import styles from "./ClientReferralRewardsAdminPanel.module.css";

type BenefitType = ReferralRewardItem["reward_type"];
type BenefitDraft = { key: number; reward_type: BenefitType; amount: string; roulette_level: string; rank_key: "oro" | "diamante"; rank_days: string };
type Draft = { title: string; referrals_required: string; items: BenefitDraft[]; enabled: boolean };
const labels = { free_minutes: "Minutos FREE", normal_minutes: "Minutos normales", coins: "Coins", oracle: "Tiradas de Oráculo", roulette: "Giros de ruleta", rank: "Rango temporal" };
const icons = { free_minutes: Timer, normal_minutes: Timer, coins: Coins, oracle: Sparkles, roulette: Gift, rank: Crown };
const types: BenefitType[] = ["free_minutes", "roulette", "oracle", "coins", "normal_minutes", "rank"];
const levels = ["1", "2", "3", "4", "5"];
const levelLabels = ["Nivel 1", "Nivel 2", "Nivel 3", "Especial · Nivel 4", "Diamante · Nivel 5"];
const maxima = { free_minutes: 10000, normal_minutes: 10000, coins: 1000000, roulette: 100, oracle: 100 };

function newBenefit(key: number, reward_type: BenefitType, roulette_level = "1"): BenefitDraft {
  return { key, reward_type, amount: "", roulette_level, rank_key: "oro", rank_days: "7" };
}
const fresh = (): Draft => ({ title: "", referrals_required: "3", items: [newBenefit(0, "coins")], enabled: false });
function toDraft(reward: ReferralReward): Draft {
  const items = referralRewardItems(reward).map((item, key): BenefitDraft => ({
    key, reward_type: item.reward_type, amount: String(item.amount), roulette_level: String(item.roulette_level ?? 1),
    rank_key: item.rank_key ?? "oro", rank_days: String(item.rank_days ?? 7),
  }));
  return { title: reward.title, referrals_required: String(reward.referrals_required), items, enabled: reward.enabled };
}
function toRewardItem(item: BenefitDraft): ReferralRewardItem {
  const rank = item.reward_type === "rank";
  return {
    reward_type: item.reward_type, amount: rank ? 1 : Number(item.amount),
    roulette_level: item.reward_type === "roulette" ? Number(item.roulette_level) : null,
    rank_key: rank ? item.rank_key : null, rank_days: rank ? Number(item.rank_days) : null,
  };
}
function availableLevels(items: BenefitDraft[]) {
  return levels.filter(level => !items.some(item => item.reward_type === "roulette" && item.roulette_level === level));
}
function nextBenefit(items: BenefitDraft[]) {
  const unused = types.find(type => !items.some(item => item.reward_type === type));
  const level = availableLevels(items)[0];
  const type = unused ?? (level ? "roulette" : null);
  return type ? newBenefit(Math.max(...items.map(item => item.key)) + 1, type, level) : null;
}
function previewText(item: BenefitDraft) {
  if (item.reward_type === "rank" ? !item.rank_days : !item.amount) return labels[item.reward_type];
  return referralRewardItemDescription(toRewardItem(item));
}

function BenefitEditor({ item, others, index, onChange, onRemove }: {
  item: BenefitDraft; others: BenefitDraft[]; index: number;
  onChange: (patch: Partial<BenefitDraft>) => void; onRemove: () => void;
}) {
  const Icon = icons[item.reward_type];
  const levelsLeft = availableLevels(others);
  const groupLabel = `Beneficio ${index + 1}`;
  return <div className={styles.benefit} role="group" aria-label={groupLabel}>
    <div className={styles.benefitHeading}>
      <span><Icon size={16} aria-hidden="true" />{groupLabel}</span>
      {others.length > 0 && <button type="button" className={styles.remove} aria-label={`Quitar beneficio ${index + 1}`} onClick={onRemove}><Trash2 size={15} aria-hidden="true" />Quitar</button>}
    </div>
    <div className={styles.formGrid}>
      <label>Tipo de beneficio
        <select value={item.reward_type} onChange={event => {
          const type = event.target.value as BenefitType;
          onChange(type === "roulette" ? { reward_type: type, roulette_level: levelsLeft[0] } : { reward_type: type });
        }}>
          {types.map(type => <option key={type} value={type} disabled={type === "roulette" ? !levelsLeft.length : others.some(other => other.reward_type === type)}>{labels[type]}</option>)}
        </select>
      </label>
      {item.reward_type === "rank" ? <>
        <label>Rango<select value={item.rank_key} onChange={event => onChange({ rank_key: event.target.value as BenefitDraft["rank_key"] })}><option value="oro">Oro</option><option value="diamante">Diamante</option></select></label>
        <label>Duración en días<input type="number" required min="1" max="365" step="1" value={item.rank_days} onChange={event => onChange({ rank_days: event.target.value })} /></label>
      </> : <>
        <label>Cantidad de {labels[item.reward_type].toLowerCase()}
          <input type="number" min="1" max={maxima[item.reward_type]} step="1" value={item.amount} onChange={event => onChange({ amount: event.target.value })} required />
        </label>
        {item.reward_type === "roulette" && <label>Tipo de ruleta<select value={item.roulette_level} onChange={event => onChange({ roulette_level: event.target.value })}>
          {levels.map((level, i) => <option key={level} value={level} disabled={!levelsLeft.includes(level)}>{levelLabels[i]}</option>)}
        </select></label>}
      </>}
    </div>
  </div>;
}

async function headers() {
  const token = (await supabaseBrowser().auth.getSession()).data.session?.access_token;
  if (!token) throw new Error("Tu sesión ha caducado. Vuelve a iniciar sesión.");
  return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
}

export default function ClientReferralRewardsAdminPanel() {
  const [rewards, setRewards] = useState<ReferralReward[]>([]);
  const [selected, setSelected] = useState<ReferralReward | null>(null);
  const [draft, setDraft] = useState<Draft>(fresh);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const request = useRef<AbortController | null>(null);
  const writing = useRef(false);
  const operation = useRef<string | null>(null);
  const mounted = useRef(true);

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; request.current?.abort(); }; }, []);
  const load = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController(); request.current = controller; setLoading(true);
    try {
      const response = await fetch("/api/admin/referral-rewards", { headers: await headers(), cache: "no-store", signal: controller.signal });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || "No se pudieron cargar los premios.");
      if (!controller.signal.aborted && mounted.current) { setRewards(result.rewards || []); setError(""); }
      return result.rewards as ReferralReward[];
    } catch (cause) {
      if (!controller.signal.aborted && mounted.current) setError(cause instanceof Error ? cause.message : "No se pudieron cargar los premios.");
      return null;
    } finally { if (mounted.current && request.current === controller) setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  function choose(reward: ReferralReward | null) {
    setSelected(reward); setDraft(reward ? toDraft(reward) : fresh()); setMessage(""); operation.current = null;
  }
  function change<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft(previous => ({ ...previous, [key]: value })); operation.current = null; setMessage("");
  }
  function changeItems(update: (items: BenefitDraft[]) => BenefitDraft[]) {
    setDraft(previous => ({ ...previous, items: update(previous.items) }));
    operation.current = null; setMessage("");
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (writing.current || loading || stale && !uncertain) return;
    writing.current = true; setBusy(true); setError(""); setMessage("");
    operation.current ||= crypto.randomUUID();
    let ambiguous = true;
    try {
      const rewardItems = draft.items.map(toRewardItem);
      const reward = { ...(selected ? { id: selected.id } : {}), title: draft.title.trim(), referrals_required: Number(draft.referrals_required), ...rewardItems[0], reward_items: rewardItems, enabled: draft.enabled };
      const response = await fetch("/api/admin/referral-rewards", { method: "POST", headers: await headers(), body: JSON.stringify({ action: "save", operation_id: operation.current, reward, expected_version: selected?.version ?? null }) });
      const result = await response.json();
      ambiguous = response.status >= 500;
      if (!response.ok || !result.ok) throw new Error(result.error || "No se pudo guardar el premio.");
      setUncertain(false);
      const current = await load();
      if (!mounted.current) return;
      const saved = result.reward || current?.find(item => item.id === (selected?.id || result.id));
      choose(saved || null);
      setMessage("Premio guardado. Los cambios ya están disponibles en el panel del cliente.");
      window.dispatchEvent(new Event(REFERRALS_CHANGED));
    } catch (cause) {
      if (mounted.current) { setUncertain(ambiguous); setError(ambiguous ? "No se ha confirmado el guardado. Usa «Reintentar guardado» con estos mismos datos para comprobarlo sin crear otro premio." : cause instanceof Error ? cause.message : "No se pudo guardar el premio."); }
    } finally { writing.current = false; if (mounted.current) setBusy(false); }
  }

  const nextItem = nextBenefit(draft.items);
  const PreviewIcon = draft.items.length === 1 ? icons[draft.items[0].reward_type] : Gift;
  const stale = !!selected && !!rewards.find(item => item.id === selected.id && item.version !== selected.version);
  return <section className={styles.root}>
    <header className={styles.hero}>
      <div><span className={styles.eyebrow}>RANGOS DE CLIENTES · REFERIDOS</span><h1>Convierte cada recomendación en un premio.</h1><p>Elige cuántos referidos necesita el cliente y qué beneficios recibirá juntos al canjearlos.</p></div>
      <span className={styles.heroIcon} aria-hidden="true"><Flame size={45} /></span>
    </header>
    <div className={styles.toolbar}><p>Cada referido cuenta al superar 10 € en compras confirmadas. Al reclamar un premio se utilizan los referidos que indica.</p><button className={styles.secondary} type="button" disabled={loading || busy} onClick={() => void load()}><RefreshCw size={16} aria-hidden="true" />{loading ? "Actualizando…" : "Actualizar"}</button></div>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {message && <p className={styles.success} role="status"><Check size={17} aria-hidden="true" />{message}</p>}
    <div className={styles.workspace}>
      <section className={styles.card} aria-labelledby="referral-reward-list-title">
        <div className={styles.heading}><div><span className={styles.eyebrow}>TU ESCALERA DE PREMIOS</span><h2 id="referral-reward-list-title">Premios configurados</h2></div><button type="button" className={styles.secondary} disabled={busy || uncertain} onClick={() => choose(null)}><Plus size={16} aria-hidden="true" />Nuevo</button></div>
        <div className={styles.rewardList}>
          {loading && !rewards.length ? <p className={styles.empty}>Consultando premios…</p> : !rewards.length ? <div className={styles.empty}><Gift size={35} aria-hidden="true" /><h3>Tu primer premio empieza aquí</h3><p>Configura una recompensa y actívala cuando esté lista.</p></div> : [...rewards].sort((a, b) => a.referrals_required - b.referrals_required).map(reward => <button type="button" className={styles.rewardRow} key={reward.id} aria-pressed={selected?.id === reward.id} disabled={busy || uncertain} onClick={() => choose(reward)}>
            <span className={styles.threshold}>X{reward.referrals_required}</span>
            <span className={styles.rewardCopy}><strong>{reward.title}</strong>
              {referralRewardItems(reward).map(item => <span key={`${item.reward_type}-${item.roulette_level ?? ""}`}>{referralRewardItemDescription(item)}</span>)}
              <small data-enabled={reward.enabled}>{reward.enabled ? "Activo" : "Desactivado"}</small>
            </span><ChevronRight size={18} aria-hidden="true" />
          </button>)}
        </div>
      </section>
      <section className={styles.card} aria-labelledby="referral-reward-editor-title">
        <div className={styles.heading}><div><span className={styles.eyebrow}>{selected ? "EDITAR PREMIO" : "CREAR PREMIO"}</span><h2 id="referral-reward-editor-title">{selected?.title || "Una nueva recompensa"}</h2></div><Gift size={24} aria-hidden="true" /></div>
        {stale && <div className={styles.error} role="alert">Este premio cambió en otra sesión. Selecciónalo de nuevo en la lista para cargar la versión actual.</div>}
        <form onSubmit={save} className={styles.form}>
          <fieldset disabled={busy || loading || stale || uncertain}>
            <div className={styles.formGrid}><label className={styles.rewardTitle}>Nombre del premio<input value={draft.title} onChange={event => change("title", event.target.value)} maxLength={100} required placeholder="Ej. Un momento para ti" /></label>
              <label>Referidos necesarios<input type="number" min="1" max="1000" step="1" required value={draft.referrals_required} onChange={event => change("referrals_required", event.target.value)} /></label>
              <button type="button" className={styles.add} disabled={!nextItem} onClick={() => changeItems(items => {
                const next = nextBenefit(items);
                return next ? [...items, next] : items;
              })}><Plus size={17} aria-hidden="true" />Añadir beneficio</button>
            </div>
            <section className={styles.benefits} aria-labelledby="referral-benefits-title">
              <h3 id="referral-benefits-title">Beneficios del premio</h3>
              {draft.items.map((item, index) => <BenefitEditor key={item.key} item={item} index={index}
                others={draft.items.filter(other => other.key !== item.key)}
                onChange={patch => changeItems(items => items.map(other => other.key === item.key ? { ...other, ...patch } : other))}
                onRemove={() => changeItems(items => items.length > 1 ? items.filter(other => other.key !== item.key) : items)}
              />)}
            </section>
            <label className={styles.toggle}><input type="checkbox" checked={draft.enabled} onChange={event => change("enabled", event.target.checked)} /><span><strong>Premio activo</strong><small>El cliente podrá verlo y reclamarlo cuando cumpla los requisitos.</small></span></label>
          </fieldset>
          <div className={styles.preview}><span className={styles.previewIcon}><PreviewIcon size={27} aria-hidden="true" /></span><div><small>VISTA PREVIA · X{draft.referrals_required || "—"}</small><strong>{draft.title.trim() || "Nombre de tu premio"}</strong>
            <ul>{draft.items.map(item => <li key={item.key}>{previewText(item)}</li>)}</ul>
          </div></div>
          <button type="submit" className={styles.primary} disabled={busy || loading || stale && !uncertain}><Save size={17} aria-hidden="true" />{busy ? "Guardando…" : uncertain ? "Reintentar guardado" : "Guardar premio"}</button>
        </form>
      </section>
    </div>
  </section>;
}
