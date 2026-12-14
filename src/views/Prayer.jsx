import { useCallback, useEffect, useState } from "react";
import { PRAYERS, FARD_PRAYERS, PRAYER_COLORS, VOLUNTARY_PRAYERS, TARAWIH } from "../lib/constants";
import Modal from "../components/Modal";
import { hijriLabel, isTarawihNight, HIJRI_OFFSET_MIN, HIJRI_OFFSET_MAX } from "../lib/ramadan";
import { PrayerIcon, Icon } from "../components/icons";
import { localDateStr, addDaysToStr } from "../lib/dates";
import { currentPrayerWindow, prayerDisplayName, prayerWindowRemaining, fmtMinsLeft, WINDOW_ENDING_SOON_MINS } from "../lib/prayer";
import { CALC_METHODS, ASR_SCHOOLS } from "../lib/prayerConfig";
import { rewardPrayerMark } from "../lib/feedback";
import { toMinutes } from "../lib/jamaah";
import {
  currentPermission,
  isIosNeedsInstall,
  isNotificationsSupported,
  requestPermissionAndToken,
} from "../lib/notifications";
import { S, ON_PRAYER_COLOR, ink } from "../lib/styles";

// Hijri-offset choices for the moon-sighting adjustment.
const HIJRI_OFFSETS = Array.from(
  { length: HIJRI_OFFSET_MAX - HIJRI_OFFSET_MIN + 1 },
  (_, i) => HIJRI_OFFSET_MIN + i,
);
const hijriOffsetLabel = (n) =>
  n === 0 ? "Umm al-Qura (no change)" : `${n > 0 ? "+" : "−"}${Math.abs(n)} day${Math.abs(n) === 1 ? "" : "s"}`;

// Arabic name + time-of-day descriptor per prayer, for the row subtitles.
const PRAYER_META = {
  Fajr: { ar: "فجر", phase: "Dawn" },
  Sunrise: { ar: "شروق", phase: "Sunrise" },
  Dhuhr: { ar: "ظهر", phase: "Midday" },
  Asr: { ar: "عصر", phase: "Afternoon" },
  Maghrib: { ar: "مغرب", phase: "Sunset" },
  Isha: { ar: "عشاء", phase: "Night" },
  Tahajjud: { ar: "تهجد", phase: "Last third of the night" },
};

// Prayer tab — the daily worship screen. A serene single column: a calm
// next-prayer hero, the five fard prayers as aligned rows, then the 7-day
// tracker (retro-logging, Tahajjud included) and one "Prayer settings" row
// (reminders, calculation, jamāʿah behind a dialog). Qaza make-up management
// lives in the Mizan tab now, so this stays focused on today.
export default function Prayer({
  prayerTimes,
  prayerLog,
  prayerLoading,
  prayerRestoring,
  // Restoring the saved location failed with no cached times to fall back on
  // (e.g. first open of the day while offline). Offer a retry; logging stays
  // available through the 7-day tracker.
  restoreFailed,
  retryRestore,
  prayerError,
  editingCity,
  setEditingCity,
  cityInput,
  countryInput,
  nextPrayer,
  setCityInput,
  setCountryInput,
  fetchPrayers,
  fetchByGeo,
  prayerMethod,
  prayerSchool,
  setPrayerCalc,
  jamaahTimes,
  setJamaahTime,
  togglePrayerLog,
  togglePrayerLogOnDay,
  prayerDoneToday,
  canMarkPrayer,
  canMarkPrayerOnDay,
  prayerStreak,
  // Ramadan mode: today's status (lib/ramadan ramadanStatus, or null) and the
  // user's Hijri moon-sighting offset + its setter (settings.hijriOffset).
  ramadan = null,
  hijriOffset = 0,
  setHijriOffset,
  notifications,
  updateNotifications,
  // Opens the full-screen tasbih counter (Planner owns it).
  onOpenTasbih,
}) {
  // Re-render every 30s so the window countdown and the "now" badge stay live
  // while the tab sits open.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(id);
  }, []);

  // The currently-active prayer window. Null between windows (e.g. between
  // Sunrise and Dhuhr), so the "now" badge doesn't cling to Fajr after its
  // window has closed.
  const currentPrayerName = currentPrayerWindow(prayerTimes, now);

  // "Change city" mode is lifted to Planner (so the page-header location line
  // can toggle it) and passed in as editingCity/setEditingCity. Show the city
  // form when there are no times yet, or the user chose to change location —
  // but NOT while the saved location is still being restored on load (that
  // flashes the empty form at a returning user; show the placeholder instead).
  const showRestoreFailed = !!restoreFailed && !prayerTimes && !prayerRestoring && !editingCity;
  const showCityForm = (!prayerTimes && !prayerRestoring && !showRestoreFailed) || editingCity;
  const showRestoring = prayerRestoring && !prayerTimes && !editingCity;

  // Reward the moment a prayer is *newly* marked (not on unmark): a soft
  // chime + haptic + a brief burst on the row. `burstKey` drives the
  // animation; it auto-clears so the row settles back.
  const [burstKey, setBurstKey] = useState(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Stable: Modal's focus effect depends on onClose, and this view re-renders
  // every 30s (and on each settings write) — a fresh function would yank focus
  // back to the dialog's first control mid-edit.
  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  const methodName = CALC_METHODS.find((m) => m.id === prayerMethod)?.name;
  const schoolLabel = ASR_SCHOOLS.find((s) => s.id === prayerSchool)?.label;
  const jamaahCount = FARD_PRAYERS.filter((p) => jamaahTimes?.[p]).length;
  const settingsSummary = [
    notifications?.prayer?.enabled === true ? "Reminders on" : "Reminders off",
    schoolLabel ? `${schoolLabel} Asr` : null,
    jamaahCount ? `${jamaahCount} jamāʿah time${jamaahCount === 1 ? "" : "s"}` : null,
    hijriOffset ? `Hijri ${hijriOffset > 0 ? "+" : "−"}${Math.abs(hijriOffset)}` : null,
    methodName,
  ].filter(Boolean).join(" · ");

  // Ramadan: from the eve of 1 Ramadan to the last day, the 7-day tracker gains
  // a Tarawih row (off on Eid and the rest of the year).
  const tarawihSeason = !!ramadan && ramadan.kind !== "eid";
  function markPrayer(p) {
    const wasDone = prayerDoneToday ? prayerDoneToday(p) : false;
    togglePrayerLog(p);
    if (!wasDone) {
      rewardPrayerMark();
      setBurstKey(p);
      setTimeout(() => setBurstKey((k) => (k === p ? null : k)), 650);
    }
  }

  return (
    <div className="view-content">
      {showRestoring && (
        <div style={{ ...S.card, marginBottom: 16, display: "flex", alignItems: "center", gap: 12 }} aria-live="polite">
          <span className="spinner" aria-hidden="true" style={{
            width: 18, height: 18, borderRadius: "50%", flexShrink: 0,
            border: "2px solid var(--color-border-tertiary)", borderTopColor: "var(--gold)",
            animation: "spin 0.8s linear infinite",
          }} />
          <div>
            <div style={{ fontSize: 15, fontWeight: 500 }}>Restoring your location…</div>
            <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>Fetching today&apos;s prayer times.</div>
          </div>
        </div>
      )}
      {showRestoreFailed && (
        <>
          <div role="alert" style={{ ...S.card, marginBottom: 16, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", borderColor: "var(--color-border-warning)" }}>
            <div style={{ flex: "1 1 220px", minWidth: 0 }}>
              <div style={{ fontSize: 15, fontWeight: 500 }}>Couldn&apos;t load today&apos;s prayer times</div>
              <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>
                Check your connection. You can still log prayers in the tracker below.
              </div>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              {/* Retrying flips prayerRestoring, which swaps this card for the
                  "Restoring…" spinner above until it resolves. */}
              <button onClick={retryRestore} className="btn-primary" style={{ padding: "8px 16px" }}>Retry</button>
              <button onClick={() => setEditingCity(true)} style={{ fontSize: 14 }}>Change location</button>
            </div>
          </div>
          <SevenDayTracker prayerLog={prayerLog} togglePrayerLogOnDay={togglePrayerLogOnDay} canMarkPrayerOnDay={canMarkPrayerOnDay}
            prayerTimes={prayerTimes} tarawihSeason={tarawihSeason} hijriOffset={hijriOffset} />
        </>
      )}
      {showCityForm && (
        <div style={{ ...S.card, marginBottom: 16 }}>
          <div style={{ fontSize: 16, fontWeight: 500, marginBottom: 14 }}>
            {prayerTimes ? "Change location" : "Set your location"}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 10 }}>
            <div>
              <label style={{ fontSize: 14, color: "var(--text-secondary)", display: "block", marginBottom: 4 }}>City</label>
              <input value={cityInput} onChange={(e) => setCityInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && fetchPrayers(cityInput, countryInput)}
                placeholder="e.g. London"
                style={{ width: "100%", boxSizing: "border-box", fontSize: 15 }} />
            </div>
            <div>
              <label style={{ fontSize: 14, color: "var(--text-secondary)", display: "block", marginBottom: 4 }}>Country</label>
              <input value={countryInput} onChange={(e) => setCountryInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && fetchPrayers(cityInput, countryInput)}
                placeholder="e.g. UK"
                style={{ width: "100%", boxSizing: "border-box", fontSize: 15 }} />
            </div>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button onClick={() => fetchPrayers(cityInput, countryInput)}
              disabled={prayerLoading || !cityInput.trim() || !countryInput.trim()}
              className="btn-primary"
              style={{ flex: 1, minWidth: 140, padding: "9px 14px" }}>
              {prayerLoading ? "Loading..." : "Get prayer times"}
            </button>
            <button onClick={fetchByGeo} disabled={prayerLoading} style={{ fontSize: 15 }}>
              Use my location
            </button>
            {/* Cancel only makes sense once the user has prayer times to
                return to — otherwise there's nothing to cancel back to. */}
            {prayerTimes && (
              <button onClick={() => setEditingCity(false)} style={{ fontSize: 15 }}>
                Cancel
              </button>
            )}
          </div>
          {prayerError && (
            <div role="alert" aria-live="polite" style={{ fontSize: 14, color: "var(--color-text-danger)", marginTop: 8 }}>{prayerError}</div>
          )}
        </div>
      )}

      {prayerTimes && !editingCity && (
        <div className="prayer-arc">
          {/* ARC CENTREPIECE + next-prayer hero, both on a dark "sky" card.
              The card is always dark, so text/marks here use fixed light
              colours — theme vars would invert to dark-on-dark in light mode. */}
          <div className="day-arc-card">
            <DayArc prayerTimes={prayerTimes} prayerDoneToday={prayerDoneToday} />
            {/* Tasbih sits in the card's bottom-right corner (level with Mark
                prayed, clear of the arc's labels) so it adds no height, and it's
                there before and after a prayer is marked. Fixed light colours:
                the card is always dark. */}
            {onOpenTasbih && (
              <button type="button" onClick={onOpenTasbih} aria-haspopup="dialog"
                style={{
                  position: "absolute", bottom: 26, right: 14, display: "inline-flex", alignItems: "center", gap: 6,
                  minHeight: 0, padding: "6px 12px", borderRadius: 99, fontSize: 13, fontWeight: 600, fontFamily: "inherit",
                  color: "#f1efe4", background: "rgba(241,239,228,0.08)", border: "1px solid rgba(241,239,228,0.24)",
                  boxShadow: "none", cursor: "pointer",
                }}>
                <Icon name="dhikr" size={14} /> Tasbih
              </button>
            )}
            {nextPrayer && (() => {
              const due = !!nextPrayer.due;
              const accent = PRAYER_COLORS[nextPrayer.name] || "#e0c06a";
              // Text on the always-dark sky card: lift toward its light ink so the
              // darker swatches (Fajr) still clear 4.5:1. Theme-aware ink() would
              // go dark-on-dark here in light mode.
              const accentOnSky = `color-mix(in srgb, ${accent} 82%, #f1efe4)`;
              const eyebrow = due ? "Due now · not prayed" : nextPrayer.tomorrow ? "Tomorrow's first prayer" : "Next prayer";
              const left = due ? prayerWindowRemaining(prayerTimes, nextPrayer.name, now) : null;
              const ending = left != null && left <= WINDOW_ENDING_SOON_MINS;
              return (
                <div className="day-arc-next">
                  <div style={{ fontSize: 12, fontWeight: 600, letterSpacing: "0.13em", textTransform: "uppercase", color: accentOnSky }}>{eyebrow}</div>
                  <div className="serif" style={{ fontSize: 30, fontWeight: 600, marginTop: 4, lineHeight: 1.15, color: "#f1efe4" }}>
                    {prayerDisplayName(nextPrayer.name, localDateStr())}
                    <span className="arabic" style={{ fontSize: 22, color: accentOnSky, marginLeft: 8, fontWeight: 400 }}>{PRAYER_META[nextPrayer.name]?.ar}</span>
                  </div>
                  <div style={{ fontSize: 15, color: "#c7c3b0", marginTop: 2, fontVariantNumeric: "tabular-nums" }}>{nextPrayer.time}</div>
                  {left != null && (
                    // Fixed light colours: this card is always dark.
                    <div style={{ fontSize: 13, marginTop: 6, fontWeight: ending ? 600 : 400, color: ending ? "#f0b45e" : "#a8a289" }}>
                      {ending ? "Ending soon · " : ""}window ends in {fmtMinsLeft(left)}
                    </div>
                  )}
                  {due && (
                    <button onClick={() => markPrayer(nextPrayer.name)} className="pop-in"
                      style={{ marginTop: 14, border: "none", borderRadius: 99, padding: "10px 26px", fontSize: 14, fontWeight: 600, color: ON_PRAYER_COLOR, background: accent, cursor: "pointer" }}>
                      Mark prayed
                    </button>
                  )}
                </div>
              );
            })()}
          </div>

          {/* THE FIVE FARD PRAYERS as compact boxes in a line. Whole box taps
              to mark/unmark; times aren't shown here — they're on the arc. */}
          <div className="pboxes">
            {PRAYERS.filter((p) => p !== "Sunrise" && prayerTimes[p]).map((p) => {
              const color = PRAYER_COLORS[p];
              const done = prayerDoneToday(p);
              const isCurrent = p === currentPrayerName && !done;
              const canMark = canMarkPrayer ? canMarkPrayer(p) : true;
              const disabled = !done && !canMark;
              return (
                <button key={p} type="button"
                  onClick={() => !disabled && markPrayer(p)}
                  aria-disabled={disabled || undefined}
                  aria-pressed={done}
                  aria-label={disabled
                    ? `${p} — upcoming, starts ${prayerTimes[p]}`
                    : done ? `${p} prayed, tap to unmark` : `Mark ${p} prayed`}
                  title={disabled ? `${p} time hasn't started yet (${prayerTimes[p]})` : done ? `${p} prayed — tap to unmark` : `Mark ${p} prayed`}
                  className={`pbox ${done ? "done" : "pending"}${isCurrent ? " now" : ""}${burstKey === p ? " mark-burst" : ""}`}
                  style={{ "--c": color, "--ink": ink(color), opacity: disabled ? 0.5 : 1, cursor: disabled ? "default" : "pointer" }}>
                  {isCurrent && <span className="pbox-now">now</span>}
                  <span className="pbox-top" />
                  <span className="pbox-ic"><PrayerIcon name={p} size={20} /></span>
                  <div className="pbox-nm serif">
                    {prayerDisplayName(p, localDateStr())}
                    <span className="arabic">{PRAYER_META[p]?.ar}</span>
                  </div>
                  <div className="pbox-status">{done ? "✓ Prayed" : disabled ? "Upcoming" : "Tap to log"}</div>
                </button>
              );
            })}
          </div>

          {/* 7-day tracker — retro-log a prayer you did but forgot to mark.
              Toggling a settled day adjusts qaza (handled in Planner). */}
          <SevenDayTracker prayerLog={prayerLog} togglePrayerLogOnDay={togglePrayerLogOnDay} canMarkPrayerOnDay={canMarkPrayerOnDay}
            prayerTimes={prayerTimes} tarawihSeason={tarawihSeason} hijriOffset={hijriOffset} />

          {/* Prayer settings — reminders, calculation and jamāʿah times. Set
              once and rarely touched, so they sit behind ONE summary row that
              opens a dialog, instead of three cards on the daily screen. */}
          <button type="button" onClick={() => setSettingsOpen(true)} aria-haspopup="dialog"
            style={{
              ...S.card, marginBottom: 14, width: "100%", minHeight: 0,
              display: "flex", alignItems: "center", gap: 12,
              textAlign: "left", cursor: "pointer", color: "var(--text-primary)",
            }}>
            <span style={{ display: "flex", color: "var(--text-secondary)", flexShrink: 0 }}><Icon name="settings" size={18} /></span>
            <span style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0, flex: 1 }}>
              <span className="serif" style={{ fontSize: 16, fontWeight: 600 }}>Prayer settings</span>
              <span style={{ fontSize: 12, color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {settingsSummary}
              </span>
            </span>
            <span aria-hidden style={{ fontSize: 20, color: "var(--text-muted)", lineHeight: 1 }}>›</span>
          </button>

          <Modal open={settingsOpen} onClose={closeSettings} title="Prayer settings" maxWidth={600}>
            <RemindersPanel
              notifications={notifications}
              updateNotifications={updateNotifications}
              bare
            />

            {/* Calculation method + Asr madhab + Hijri offset. Method sets the
                Fajr/Isha angle convention; Asr school picks the shadow-length
                rule (Ḥanafī = later Asr). Changing either re-fetches in place. */}
            {setPrayerCalc && (
              <SettingsSection title="Calculation">
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                  <div>
                    <label htmlFor="calc-method" style={{ fontSize: 14, color: "var(--text-secondary)", display: "block", marginBottom: 4 }}>Calculation method</label>
                    <select id="calc-method" value={prayerMethod}
                      onChange={(e) => setPrayerCalc(Number(e.target.value), prayerSchool)}
                      style={{ width: "100%", boxSizing: "border-box", fontSize: 15 }}>
                      {CALC_METHODS.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="calc-school" style={{ fontSize: 14, color: "var(--text-secondary)", display: "block", marginBottom: 4 }}>Asr (madhab)</label>
                    <select id="calc-school" value={prayerSchool}
                      onChange={(e) => setPrayerCalc(prayerMethod, Number(e.target.value))}
                      style={{ width: "100%", boxSizing: "border-box", fontSize: 15 }}>
                      {ASR_SCHOOLS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                    </select>
                  </div>
                  {/* Hijri date offset — local moon sighting can start a month a
                      day or two off the Umm al-Qura calendar. Drives the header
                      date and when Ramadan mode switches on and off. */}
                  {setHijriOffset && (
                    <div style={{ gridColumn: "1 / -1" }}>
                      <label htmlFor="hijri-offset" style={{ fontSize: 14, color: "var(--text-secondary)", display: "block", marginBottom: 4 }}>Hijri date (moon sighting)</label>
                      <select id="hijri-offset" value={hijriOffset}
                        onChange={(e) => setHijriOffset(Number(e.target.value))}
                        style={{ width: "100%", boxSizing: "border-box", fontSize: 15 }}>
                        {HIJRI_OFFSETS.map((n) => <option key={n} value={n}>{hijriOffsetLabel(n)}</option>)}
                      </select>
                      {hijriLabel(localDateStr(), hijriOffset) && (
                        <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 4 }}>
                          Today is {hijriLabel(localDateStr(), hijriOffset)}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </SettingsSection>
            )}

            {/* Jamāʿah (congregation) times — optional. When set, they override
                the Aladhan start time as what the focus timer counts down to
                (the mosque's jamāʿah is later than the window start). */}
            {setJamaahTime && (
              <SettingsSection title="Jamāʿah times" hint="Optional. Your mosque's congregation times — while a focus session runs, the timer nudges you as jamāʿah approaches, using these instead of the prayer's start time.">
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {["Fajr", "Dhuhr", "Asr", "Maghrib", "Isha"].map((p) => {
                  const color = PRAYER_COLORS[p];
                  const start = typeof prayerTimes?.[p] === "string" ? prayerTimes[p].replace(/\s*\(.+?\)\s*$/, "").trim() : null;
                  const val = jamaahTimes?.[p] || "";
                  const isSet = !!val;
                  const jm = isSet ? toMinutes(val) : null;
                  const sm = start ? toMinutes(start) : null;
                  const offset = jm != null && sm != null ? jm - sm : null;
                  return (
                    <div key={p} style={{
                      display: "flex", alignItems: "center", gap: 10,
                      padding: "10px 12px",
                      borderRadius: "var(--border-radius-md)",
                      background: isSet ? `color-mix(in srgb, ${color} 9%, var(--bg-card))` : "var(--color-background-secondary)",
                      border: `0.5px solid ${isSet ? `color-mix(in srgb, ${color} 45%, transparent)` : "var(--color-border-tertiary)"}`,
                      transition: "background 0.2s, border-color 0.2s",
                    }}>
                      <span style={{
                        width: 32, height: 32, borderRadius: 9, flexShrink: 0,
                        display: "flex", alignItems: "center", justifyContent: "center",
                        background: `color-mix(in srgb, ${color} 16%, transparent)`, color: ink(color),
                      }}><PrayerIcon name={p} size={16} /></span>
                      <div style={{ flex: "1 1 0", minWidth: 0 }}>
                        <div style={{ fontSize: 15, fontWeight: 500, color: "var(--text-primary)" }}>{p}</div>
                        <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 1 }}>
                          {start ? `Starts ${start}` : "Start time —"}
                          {offset != null && offset > 0 && (
                            <span style={{ color: ink(color) }}> · jamāʿah +{offset} min</span>
                          )}
                        </div>
                      </div>
                      <input type="time" value={val}
                        onChange={(e) => setJamaahTime(p, e.target.value)}
                        aria-label={`${p} jamāʿah time`}
                        style={{
                          width: 120, flexShrink: 0, fontSize: 15,
                          padding: "7px 10px", textAlign: "center",
                          color: isSet ? "var(--text-primary)" : "var(--text-muted)",
                          borderColor: isSet ? `color-mix(in srgb, ${color} 50%, transparent)` : undefined,
                          background: isSet ? `color-mix(in srgb, ${color} 6%, var(--input-bg))` : undefined,
                        }} />
                      <div style={{ width: 30, flexShrink: 0, display: "flex", justifyContent: "center" }}>
                        {isSet && (
                          <button type="button" onClick={() => setJamaahTime(p, "")}
                            aria-label={`Clear ${p} jamāʿah time`} title="Clear"
                            style={{
                              width: 30, height: 30, padding: 0,
                              display: "flex", alignItems: "center", justifyContent: "center",
                              borderRadius: 8, background: "transparent",
                              border: "0.5px solid var(--color-border-tertiary)",
                              color: "var(--text-muted)", cursor: "pointer",
                            }}>
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
                </div>
              </SettingsSection>
            )}
          </Modal>
        </div>
      )}
    </div>
  );
}

// 7-day grid for retro-logging: the five fard, then — below a hairline — the
// night nafl (Tahajjud all year, Tarawih in Ramadan). Nafl never touch qaza
// (togglePrayerLogOnDay only syncs QAZA_PRAYERS) and fill in their own colour
// so they read as distinct from the obligations. Needs no prayer times (past
// days are always markable; canMarkPrayerOnDay doesn't block when timings are
// missing), so it also renders when today's times couldn't be loaded —
// logging must never depend on the Aladhan fetch. No fixed min-width: 7 cells
// + name + % fit a 320px phone without a sideways scroll.
function SevenDayTracker({ prayerLog, togglePrayerLogOnDay, canMarkPrayerOnDay, prayerTimes, tarawihSeason = false, hijriOffset = 0 }) {
  const today = localDateStr();
  const days = Array.from({ length: 7 }, (_, i) => addDaysToStr(today, i - 6));
  const th = { textAlign: "center", color: "var(--text-secondary)", fontWeight: 400, paddingBottom: 8 };
  const clean = (s) => (typeof s === "string" ? s.replace(/\s*\(.+?\)\s*$/, "").trim() : null);
  const nafl = tarawihSeason ? [TARAWIH, ...VOLUNTARY_PRAYERS] : VOLUNTARY_PRAYERS;
  const naflHint = {
    Tahajjud: clean(prayerTimes?.Lastthird) ? `after ${clean(prayerTimes.Lastthird)}` : "last third",
    [TARAWIH]: clean(prayerTimes?.Isha) ? `after ${clean(prayerTimes.Isha)}` : "after Isha",
  };

  const renderRow = (p, isFard) => {
    const logged = prayerLog?.[p] || [];
    // Tarawih is only prayed on Ramadan nights (eve of 1 Ramadan through the
    // eve of the last day); other nights get an inert placeholder.
    const eligible = (d) => p !== TARAWIH || isTarawihNight(d, hijriOffset);
    const eligibleDays = days.filter(eligible);
    const doneCount = eligibleDays.filter((d) => logged.includes(d)).length;
    const fill = isFard ? "var(--gold)" : PRAYER_COLORS[p];
    const tick = isFard ? "var(--on-accent)" : ON_PRAYER_COLOR;
    return (
      <tr key={p}>
        <td style={{ paddingRight: 6, paddingBottom: 6, whiteSpace: "nowrap", lineHeight: 1.2 }}>
          <div style={{ color: isFard ? "var(--text-primary)" : ink(PRAYER_COLORS[p]) }}>{p}</div>
          {!isFard && naflHint[p] && (
            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>{naflHint[p]}</div>
          )}
        </td>
        {days.map((d) => {
          const done = logged.includes(d);
          const isToday = d === today;
          if (!done && !eligible(d)) {
            return (
              <td key={d} style={{ textAlign: "center", paddingBottom: 6 }}>
                <span title={`No ${p.toLowerCase()} on ${d}`} aria-hidden
                  style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 26, height: 26, margin: "0 auto", color: "var(--text-muted)" }}>·</span>
              </td>
            );
          }
          // Today's cell for a prayer whose window hasn't opened is not yet
          // markable (Tahajjud/Tarawih gate on Isha) — disable instead of no-op.
          const markable = done || !canMarkPrayerOnDay || canMarkPrayerOnDay(p, d);
          const title = !markable
            ? `${p} hasn't started yet on ${d}`
            : done
              ? `Marked ${p} on ${d} — tap to unmark`
              : `Mark ${p} as prayed on ${d}`;
          return (
            <td key={d} style={{ textAlign: "center", paddingBottom: 6 }}>
              <button
                onClick={() => markable && togglePrayerLogOnDay && togglePrayerLogOnDay(p, d)}
                aria-disabled={!markable || undefined}
                aria-label={title}
                title={title}
                style={{
                  width: 26, height: 26, minHeight: 0, padding: 0, margin: "0 auto",
                  borderRadius: 5,
                  background: done ? fill : "var(--color-background-secondary)",
                  border: `0.5px solid ${done ? fill : isToday ? "var(--color-border-secondary)" : "var(--color-border-tertiary)"}`,
                  display: "flex", alignItems: "center", justifyContent: "center",
                  fontSize: 12,
                  color: done ? tick : "var(--text-muted)",
                  opacity: markable ? 1 : 0.4,
                  cursor: markable ? "pointer" : "default",
                }}>
                {done ? "✓" : ""}
              </button>
            </td>
          );
        })}
        <td style={{
          textAlign: "center", paddingLeft: 6, fontWeight: 500,
          color: eligibleDays.length && doneCount === eligibleDays.length ? "var(--gold)" : doneCount >= 4 ? "var(--color-text-success)" : "var(--text-secondary)",
        }}>
          {eligibleDays.length ? `${Math.round((doneCount / eligibleDays.length) * 100)}%` : "—"}
        </td>
      </tr>
    );
  };

  return (
    <div style={{ ...S.card, marginBottom: 14 }}>
      <div style={{ fontSize: 15, fontWeight: 500, marginBottom: 4 }}>7-day tracker</div>
      <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 12 }}>
        Tap any cell to mark / unmark — useful when you prayed but forgot to log it.
      </div>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
        <thead>
          <tr>
            <th style={{ ...th, textAlign: "left", paddingRight: 6 }}>Prayer</th>
            {days.map((d) => <th key={d} style={th}>{Number(d.slice(8))}</th>)}
            <th style={{ ...th, paddingLeft: 6 }}>%</th>
          </tr>
        </thead>
        <tbody>
          {FARD_PRAYERS.map((p) => renderRow(p, true))}
          <tr aria-hidden>
            <td colSpan={days.length + 2} style={{ padding: "2px 0 8px" }}>
              <div style={{ borderTop: "0.5px solid var(--color-border-tertiary)" }} />
            </td>
          </tr>
          {nafl.map((p) => renderRow(p, false))}
        </tbody>
      </table>
    </div>
  );
}

// A titled block inside the Prayer settings dialog, divided from the one above.
function SettingsSection({ title, hint, children }) {
  return (
    <section style={{ marginTop: 16, paddingTop: 16, borderTop: "0.5px solid var(--color-border-tertiary)" }}>
      <h3 style={{ fontSize: 15, fontWeight: 500, margin: "0 0 4px", color: "var(--text-primary)" }}>{title}</h3>
      {hint && <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 10, lineHeight: 1.5 }}>{hint}</div>}
      {!hint && <div style={{ height: 8 }} />}
      {children}
    </section>
  );
}

// The day drawn as the sun's path: an elliptical dome from Fajr (dawn) to
// Isha (night). Each prayer sits along it by its real time; a gold trail +
// marker show how far through the day we are. Pure visualization — the boxes
// below own the mark actions. Rendered on the always-dark "sky" card, so
// colours here are fixed literals (theme vars would invert in light mode).
function DayArc({ prayerTimes, prayerDoneToday }) {
  const CX = 410, CY = 250, RX = 340, RY = 150;
  const GOLD = "#e0c06a", MUTED = "#a8a289", LINE = "rgba(210,180,99,0.18)";
  const toMin = (s) => {
    const m = /^(\d{1,2}):(\d{2})/.exec(String(s || ""));
    return m ? (+m[1]) * 60 + (+m[2]) : null;
  };
  const clamp01 = (n) => Math.max(0, Math.min(1, n));
  // Time → horizontal position (linear), height from the dome equation. Using
  // x-linear (not equal-angle) keeps equal time gaps equal in width, so the
  // evening prayers no longer bunch up near the right horizon.
  const xOf = (f) => CX - RX + f * 2 * RX;
  const yOf = (x) => CY - RY * Math.sqrt(Math.max(0, 1 - ((x - CX) / RX) ** 2));
  const pt = (f) => { const x = xOf(f); return [x, yOf(x)]; };
  const d2 = ([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`;

  const nodes = PRAYERS.filter((p) => prayerTimes[p]);
  const fajr = toMin(prayerTimes.Fajr);
  const isha = toMin(prayerTimes.Isha);
  const span = fajr != null && isha != null && isha > fajr ? isha - fajr : null;
  // Position by true time within the Fajr→Isha span; even spacing as a
  // fallback if a time can't be parsed.
  const fracOf = (p, i) => {
    const t = toMin(prayerTimes[p]);
    if (span && t != null) return clamp01((t - fajr) / span);
    return nodes.length > 1 ? i / (nodes.length - 1) : 0;
  };

  const now = new Date();
  const nowF = span ? clamp01((now.getHours() * 60 + now.getMinutes() - fajr) / span) : 0;
  const [nx, ny] = pt(nowF);

  return (
    <svg viewBox="0 0 820 300" preserveAspectRatio="xMidYMid meet" role="img"
      aria-label="Today's prayers along the arc of the day.">
      <line x1="46" y1={CY} x2="774" y2={CY} stroke={LINE} strokeWidth="1" strokeDasharray="3 5" />
      <path d={`M ${d2(pt(0))} A ${RX} ${RY} 0 0 1 ${d2(pt(1))}`} fill="none" stroke={LINE} strokeWidth="2" />
      <path d={`M ${d2(pt(0))} A ${RX} ${RY} 0 0 1 ${d2(pt(nowF))}`} fill="none" stroke={GOLD} strokeWidth="2.5" opacity="0.85" />
      {nodes.map((p, i) => {
        const f = fracOf(p, i);
        const [x, y] = pt(f);
        const color = PRAYER_COLORS[p];
        const info = p === "Sunrise";
        const done = !info && prayerDoneToday(p);
        // End nodes (Fajr / Isha) sit at the baseline where the arc rises
        // steeply beside them and the now-marker is largest, so a centred
        // label crowds the line/marker. Push those up-and-outward (anchored
        // away from the curve); middle nodes centre straight above.
        const first = i === 0;
        const last = i === nodes.length - 1;
        const anchor = first ? "end" : last ? "start" : "middle";
        const lx = first ? x - 16 : last ? x + 16 : x;
        const nameY = first || last ? y - 24 : y - 38;
        const timeY = first || last ? y - 10 : y - 24;
        return (
          <g key={p}>
            {info ? (
              <circle cx={x} cy={y} r="4" fill={MUTED} />
            ) : done ? (
              <>
                <circle cx={x} cy={y} r="7" fill={color} />
                <text x={x} y={y + 3.5} textAnchor="middle" fontSize="9" fill="#10160f">✓</text>
              </>
            ) : (
              <circle cx={x} cy={y} r="7" fill="rgba(0,0,0,0.32)" stroke={color} strokeWidth="2" />
            )}
            <text x={lx} y={nameY} textAnchor={anchor} fontSize={info ? 10 : 12} fontWeight="600" fill={info ? MUTED : color}>{prayerDisplayName(p, localDateStr())}</text>
            <text x={lx} y={timeY} textAnchor={anchor} fontSize="10" fill={MUTED}>{prayerTimes[p]}</text>
          </g>
        );
      })}
      {/* now marker — a glowing gold disc; its position reads the time of day */}
      <line x1={nx} y1={ny} x2={nx} y2={CY} stroke={GOLD} strokeWidth="1" opacity="0.35" />
      <circle cx={nx} cy={ny} r="16" fill={GOLD} opacity="0.16" />
      <circle cx={nx} cy={ny} r="7" fill={GOLD} stroke="#141a2e" strokeWidth="2" />
    </svg>
  );
}

// Reminders panel — a single toggle that turns prayer-time push
// notifications on or off for all five fard prayers at once. Per-prayer
// granularity stays in the data model (notifications.prayer.perPrayer
// defaults to all true on enable) so the server logic doesn't have to
// change if we surface finer controls later.
// `bare` drops the card chrome, for use inside the settings dialog.
function RemindersPanel({ notifications, updateNotifications, bare = false }) {
  const enabled = notifications?.prayer?.enabled === true;
  // Diagnostics so a silently-broken setup is legible: how many devices have a
  // live FCM token, and when the server last actually sent a push (max of the
  // per-prayer lastSentAt ISO stamps — ISO sorts chronologically).
  const tokenCount = Array.isArray(notifications?.fcmTokens) ? notifications.fcmTokens.length : 0;
  const lastSentIso = Object.values(notifications?.lastSentAt || {}).filter(Boolean).sort().pop() || null;
  const [supported, setSupported] = useState(null);
  const [permission, setPermission] = useState("default");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const needsIosInstall = isIosNeedsInstall();

  useEffect(() => {
    isNotificationsSupported().then(setSupported);
    setPermission(currentPermission());
  }, []);

  // Disabled states: platform can't deliver, user blocked permission, or
  // we're still in flight from a prior tap.
  const blocked = needsIosInstall || supported === false || permission === "denied";
  const disabledHint = needsIosInstall
    ? "On iPhone: Share → Add to Home Screen, then open from the icon."
    : supported === false
      ? "This browser doesn't support push notifications."
      : permission === "denied"
        ? "Notifications are blocked. Re-enable in your browser's site settings, then refresh."
        : "";

  async function toggle() {
    if (blocked || busy) return;
    setError("");
    if (enabled) {
      // Functional updater (not a stale spread of `notifications`) so a
      // concurrent write still in the debounce window — e.g. usePrayer's
      // prayerTimes mirror — isn't clobbered.
      updateNotifications((prev) => ({
        ...prev,
        prayer: { ...(prev?.prayer || {}), enabled: false },
      }));
      return;
    }
    setBusy(true);
    try {
      const { token, timezone } = await requestPermissionAndToken();
      updateNotifications((prev) => {
        const existingTokens = Array.isArray(prev?.fcmTokens) ? prev.fcmTokens : [];
        const existingPerPrayer = prev?.prayer?.perPrayer || {};
        const nextPerPrayer = { Fajr: true, Dhuhr: true, Asr: true, Maghrib: true, Isha: true, ...existingPerPrayer };
        return {
          ...prev,
          prayer: { enabled: true, perPrayer: nextPerPrayer },
          fcmTokens: existingTokens.includes(token) ? existingTokens : [...existingTokens, token],
          timezone,
        };
      });
      setPermission("granted");
    } catch (e) {
      setError(e?.message || "Couldn't enable reminders.");
    }
    setBusy(false);
  }

  // Per-prayer opt-out. A prayer counts as ON unless explicitly false (the
  // server skips only perPrayer[p] === false), so a fresh setup with all-true
  // is unchanged. Functional updater preserves `enabled` + concurrent writes.
  const perPrayer = notifications?.prayer?.perPrayer || {};
  const isPrayerOn = (p) => perPrayer[p] !== false;
  function togglePerPrayer(p) {
    updateNotifications((prev) => {
      const prayer = prev?.prayer || {};
      const nextPer = { ...(prayer.perPrayer || {}) };
      nextPer[p] = !(nextPer[p] !== false); // flip, defaulting on
      return { ...prev, prayer: { ...prayer, perPrayer: nextPer } };
    });
  }

  // Local display test — asks the active SW to show a notification right now.
  // Verifies THIS device's permission + service-worker display path (the piece
  // that was failing with "no active Service Worker"); it does NOT exercise the
  // server/FCM round-trip, so it's honestly labelled below.
  async function sendTest() {
    setError("");
    try {
      const reg = await navigator.serviceWorker?.ready;
      if (!reg) throw new Error("No active service worker on this device yet — reload and retry.");
      await reg.showNotification("Test reminder ✓", {
        body: "If you can see this, notifications display correctly on this device.",
        icon: "/icon.svg",
        badge: "/icon.svg",
        tag: "prayer-test",
        renotify: true,
      });
    } catch (e) {
      setError(e?.message || "Couldn't show a test notification.");
    }
  }

  // Switch visuals: a 44×24 track with a 20×20 knob that slides on toggle.
  // Color is gold when on, neutral when off, dimmed when blocked. All
  // inline so we don't have to add CSS rules just for one control.
  const trackBase = {
    position: "relative",
    width: 44,
    height: 24,
    borderRadius: 99,
    border: "0.5px solid var(--color-border-secondary)",
    transition: "background 0.18s ease, border-color 0.18s ease",
    flexShrink: 0,
  };
  const track = enabled
    ? { ...trackBase, background: "var(--gold)", borderColor: "var(--gold)" }
    : { ...trackBase, background: "var(--color-background-secondary)" };
  const knob = {
    position: "absolute",
    top: 1,
    left: enabled ? 22 : 1,
    width: 20,
    height: 20,
    borderRadius: "50%",
    background: "#fff",
    transition: "left 0.18s ease",
    boxShadow: "0 1px 2px rgba(0,0,0,0.25)",
  };

  return (
    <div style={bare ? undefined : { ...S.card, marginTop: 0 }}>
      <button onClick={toggle} disabled={blocked || busy}
        aria-pressed={enabled}
        aria-label={enabled ? "Turn off prayer reminders" : "Turn on prayer reminders"}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 14,
          width: "100%",
          padding: 0,
          background: "transparent",
          border: "none",
          textAlign: "left",
          cursor: blocked || busy ? "not-allowed" : "pointer",
          opacity: blocked ? 0.55 : 1,
        }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 15, fontWeight: 500 }}>Prayer reminders</div>
          <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>
            {busy ? "Asking permission…" : "Push notification at the start of each prayer."}
          </div>
        </div>
        <div style={track}><div style={knob} /></div>
      </button>

      {blocked && disabledHint && (
        <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 10, lineHeight: 1.5 }}>
          {disabledHint}
        </div>
      )}
      {error && (
        <div role="alert" aria-live="polite" style={{ fontSize: 13, color: "var(--color-text-danger)", marginTop: 10 }}>{error}</div>
      )}

      {/* Per-prayer control — turn individual prayers on/off (all on by
          default). Lets someone keep e.g. only Fajr while muting the rest. */}
      {enabled && (
        <div style={{ marginTop: 12, paddingTop: 12, borderTop: "0.5px solid var(--color-border-tertiary)" }}>
          <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 8 }}>Which prayers</div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {["Fajr", "Dhuhr", "Asr", "Maghrib", "Isha"].map((p) => {
              const on = isPrayerOn(p);
              const color = PRAYER_COLORS[p];
              return (
                <button key={p} type="button" onClick={() => togglePerPrayer(p)}
                  aria-pressed={on}
                  aria-label={`${p} reminder ${on ? "on — tap to mute" : "off — tap to enable"}`}
                  style={{
                    display: "inline-flex", alignItems: "center", gap: 5,
                    fontSize: 13, fontWeight: 500, padding: "6px 12px", borderRadius: 99, cursor: "pointer",
                    background: on ? `color-mix(in srgb, ${color} 14%, var(--bg-card))` : "var(--color-background-secondary)",
                    border: `0.5px solid ${on ? `color-mix(in srgb, ${color} 45%, transparent)` : "var(--color-border-tertiary)"}`,
                    color: on ? "var(--text-primary)" : "var(--text-muted)",
                    transition: "background 0.15s, border-color 0.15s, color 0.15s",
                  }}>
                  {on && <Icon name="check" size={13} style={{ color: ink(color) }} />}
                  {p}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Diagnostics — visible once reminders are on, so a silent failure
          (token never registered / server never sent) is legible without
          waiting for a real prayer to (not) fire. */}
      {enabled && (
        <div style={{ marginTop: 12, paddingTop: 12, borderTop: "0.5px solid var(--color-border-tertiary)" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
            <div style={{ fontSize: 12, color: "var(--text-muted)", lineHeight: 1.7 }}>
              <div>
                {tokenCount > 0 ? (
                  <><span style={{ color: "var(--color-text-success)" }}>✓</span> {tokenCount} device{tokenCount === 1 ? "" : "s"} registered</>
                ) : (
                  <><span style={{ color: "var(--color-text-warning)" }}>⚠</span> No device registered — toggle off, then on</>
                )}
              </div>
              <div>
                {lastSentIso
                  ? `Last reminder sent ${new Date(lastSentIso).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}`
                  : "No reminder sent yet"}
              </div>
            </div>
            <button type="button" onClick={sendTest}
              style={{ fontSize: 12, padding: "6px 12px", whiteSpace: "nowrap" }}>
              Send a test
            </button>
          </div>
          <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 8, fontStyle: "italic", lineHeight: 1.5 }}>
            “Send a test” shows a notification on this device only — it checks permission + display, not the server delivery.
          </div>
        </div>
      )}
    </div>
  );
}
