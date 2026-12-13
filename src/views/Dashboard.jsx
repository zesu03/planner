import { useState } from "react";
import {
  FALLBACK_VERSE,
  INTENTIONS,
} from "../lib/constants";
import { todayStr } from "../lib/dates";
import { isGoalDone } from "../lib/goals";
import { goldA, S } from "../lib/styles";
import GoalCard from "../components/GoalCard";
import EmptyState from "../components/EmptyState";
import Modal from "../components/Modal";
import NowCard from "../components/NowCard";
import ContinuityStrip from "../components/ContinuityStrip";
import { Icon } from "../components/icons";

// Dashboard / daily-loop view. Reads aggregate state from Planner; does not
// own any. The NowCard hero leads, then the continuity thread; the rest is
// supporting context (upcoming goals, AI preview, verse).
export default function Dashboard({
  goals,
  muhasaba,
  overallPct,
  prayerTimes,
  intentionIdx,
  verseOfDay,
  refreshVerse,
  lastActivityByGoal,
  setView,
  setMuhasabaDay,
  onSelectGoal,
  savedVerses,
  saveVerse,
  onRemoveSavedVerse,
  isVerseSaved,
  // Daily-loop props — see Planner.jsx for derivations.
  dayPhase,
  yDua,
  yMirrorTomorrow,
  todayDua,
  nextPrayer,
  prayerCity,
  firstTask,
  qazaOwedTotal,
  weekPrayerRate = 0,
  prayersTodaySummary,
  focusTodaySummary,
  muhasabaStateValue,
  startTaskTimer,
  togglePrayer,
  canMarkPrayer,
  prayerDoneToday,
  pomRunning,
  pomSeconds,
  runningTaskText,
  streak,
  todayActive,
  // Ramadan mode — forwarded to NowCard (status from lib/ramadan, or null).
  ramadan,
  fastDone,
  onToggleFast,
}) {
  // Saved-verses modal + transient "copied" pill state.
  const [versesOpen, setVersesOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState(null);

  // Clipboard write with a 1.6s "Copied!" indicator that auto-fades.
  // Falls back silently if the browser blocks the write (older Safari,
  // insecure context). Visible verseKey drives which copy button shows
  // feedback so the modal-list copies are distinguishable from the
  // main verse copy.
  function copyVerse(v) {
    if (!v) return;
    const text = [
      v.arabic,
      v.translation,
      v.url || `https://quran.com/${v.verseKey}`,
    ].filter(Boolean).join("\n\n");
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(
        () => {
          setCopiedKey(v.verseKey);
          setTimeout(() => setCopiedKey((k) => (k === v.verseKey ? null : k)), 1600);
        },
        () => { /* clipboard blocked — silent */ }
      );
    }
  }

  // First-run onboarding — visible until all three core features are set up.
  const onboardingDone = {
    prayer: !!prayerTimes,
    goal: goals.length > 0,
    muhasaba: Object.keys(muhasaba || {}).length > 0,
  };
  const showOnboarding = !(onboardingDone.prayer && onboardingDone.goal && onboardingDone.muhasaba);
  const today = todayStr();
  const aiReport = muhasaba[today]?.aiReport;
  const aiPreviewSrc = aiReport?.data?.summary || aiReport?.text || null;
  const aiPreview = aiPreviewSrc
    ? aiPreviewSrc.length > 160
      ? aiPreviewSrc.slice(0, 160).replace(/\s\S*$/, "") + "…"
      : aiPreviewSrc
    : null;

  const upcomingGoals = [...goals]
    .filter((g) => !isGoalDone(g))
    .sort((a, b) => new Date(a.due) - new Date(b.due))
    .slice(0, 4);
  // Collapse task-less goals into one quiet prompt instead of a stack of dead
  // 0% cards, so the goals with momentum lead.
  const needsTasks = upcomingGoals.filter((g) => (g.tasks || []).length === 0);
  const activeGoals = upcomingGoals.filter((g) => (g.tasks || []).length > 0);
  // The goal that owns the hero's suggested task — tagged "today's focus" so the
  // duplicate-CTA overlap reads as a cross-reference, not two Start buttons.
  const focusGoalId = firstTask?.goal?.id || null;
  // Right rail carries the thread beats, the AI mirror teaser, and — whenever
  // prayers are being tracked — a "this week" prayer-rate ring that balances the
  // rail against the goals column. Only when ALL are absent do goals go full width.
  const todayPrayedCount = prayersTodaySummary?.done?.length || 0;
  const railHasContent = !!(
    yDua || yMirrorTomorrow || qazaOwedTotal > 0 || (todayDua && todayDua.trim()) || aiPreview || prayerTimes
  );

  return (
    <div className="view-content">
      {/* Hero — the single time-aware focal point: what to do right now,
          glanceable prayer/focus progress, one primary action, and the
          istiqāmah streak. The niyyah line + goals/continuity bento follow. */}
      <NowCard
        dayPhase={dayPhase}
        prayerTimesSet={!!prayerTimes}
        prayerTimes={prayerTimes}
        nextPrayer={nextPrayer}
        canMarkPrayer={canMarkPrayer}
        prayerDoneToday={prayerDoneToday}
        prayerCity={prayerCity}
        prayersTodaySummary={prayersTodaySummary}
        focusTodaySummary={focusTodaySummary}
        firstTask={firstTask}
        muhasabaStateValue={muhasabaStateValue}
        streak={streak}
        todayActive={todayActive}
        pomRunning={pomRunning}
        pomSeconds={pomSeconds}
        runningTaskText={runningTaskText}
        onOpenPrayer={() => setView("prayer")}
        onOpenAddPrayer={() => setView("prayer")}
        onStartTask={(gId, tId) => startTaskTimer(gId, tId)}
        onTogglePrayer={togglePrayer}
        onOpenFocus={() => setView("pomodoro")}
        onOpenMuhasaba={() => { setMuhasabaDay(todayStr()); setView("muhasaba"); }}
        onOpenGoals={() => setView("add")}
        ramadan={ramadan}
        fastDone={fastDone}
        onToggleFast={onToggleFast}
      />

      {/* Niyyah — the rotating intention, surfaced right under the hero as a
          quiet centered line (it used to be buried at the very bottom of the
          verse card, where it was rarely seen). Sets the day's tone up front. */}
      {INTENTIONS[intentionIdx] && (
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "center", gap: 8, flexWrap: "wrap", textAlign: "center", maxWidth: 620, margin: "0 auto 18px" }}>
          <span style={{ fontSize: 11, letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--gold)", fontWeight: 600, flexShrink: 0 }}>Niyyah</span>
          <span style={{ fontSize: 13.5, color: "var(--text-secondary)", fontStyle: "italic", lineHeight: 1.5 }}>{INTENTIONS[intentionIdx]}</span>
        </div>
      )}

      {/* First-run onboarding — auto-dismisses when all three steps are done */}
      {showOnboarding && (() => {
        const steps = [
          { key: "prayer", icon: <Icon name="mosque" size={18} />, label: "Set your prayer times", hint: "Lets the dashboard surface the next prayer.", done: onboardingDone.prayer, go: () => setView("prayer") },
          { key: "goal", icon: <Icon name="sprout" size={18} />, label: "Plant your first goal", hint: "Start with a Deen goal you can return to daily.", done: onboardingDone.goal, go: () => setView("add") },
          { key: "muhasaba", icon: <Icon name="moon" size={18} />, label: "Try tonight's muhasaba", hint: "Hold yourself accountable — even one entry is a start.", done: onboardingDone.muhasaba, go: () => { setMuhasabaDay(todayStr()); setView("muhasaba"); } },
        ];
        const completed = steps.filter((s) => s.done).length;
        return (
          <div style={{ ...S.card, marginBottom: 18, borderColor: goldA(36) }}>
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", marginBottom: 12, gap: 10 }}>
              <div>
                <div style={{ fontSize: 11, color: "var(--gold)", fontWeight: 700, letterSpacing: "0.6px", textTransform: "uppercase", marginBottom: 3 }}>
                  Get started
                </div>
                <div style={{ fontSize: 15, fontWeight: 500, color: "var(--text-primary)" }}>
                  Three small steps to set the rhythm
                </div>
              </div>
              <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                {completed}/{steps.length}
              </div>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {steps.map((s) => (
                <div
                  key={s.key}
                  onClick={s.done ? undefined : s.go}
                  role={s.done ? undefined : "button"}
                  tabIndex={s.done ? -1 : 0}
                  onKeyDown={(e) => { if (!s.done && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); s.go(); } }}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 12,
                    padding: "10px 12px",
                    borderRadius: "var(--border-radius-md)",
                    background: s.done ? "color-mix(in srgb, var(--color-text-success) 8%, transparent)" : "var(--color-background-secondary)",
                    border: `0.5px solid ${s.done ? "color-mix(in srgb, var(--color-text-success) 32%, transparent)" : "var(--color-border-tertiary)"}`,
                    cursor: s.done ? "default" : "pointer",
                    opacity: s.done ? 0.7 : 1,
                  }}>
                  <span style={{
                    width: 28, height: 28, borderRadius: "50%",
                    display: "flex", alignItems: "center", justifyContent: "center",
                    background: s.done ? "color-mix(in srgb, var(--color-text-success) 22%, transparent)" : "var(--bg-card)",
                    color: s.done ? "var(--color-text-success)" : "var(--text-secondary)",
                    fontSize: 14, fontWeight: 600, flexShrink: 0,
                  }}>
                    {s.done ? "✓" : s.icon}
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{
                      fontSize: 14, fontWeight: 500,
                      color: s.done ? "var(--text-muted)" : "var(--text-primary)",
                      textDecoration: s.done ? "line-through" : "none",
                    }}>
                      {s.label}
                    </div>
                    {!s.done && (
                      <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 1 }}>{s.hint}</div>
                    )}
                  </div>
                  {!s.done && (
                    <span style={{ fontSize: 13, color: "var(--gold)", flexShrink: 0 }}>Open ›</span>
                  )}
                </div>
              ))}
            </div>
          </div>
        );
      })()}

      {/* Bento — goals (left) | continuity thread + mirror teaser (right rail).
          On desktop it's a 2-col grid (.dash-bento); the rail only appears when
          it has something to carry, otherwise goals take the full width. Mobile
          collapses to a single column. */}
      {(() => {
        const goalsCol = (
          <div>
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", marginBottom: 12 }}>
              <span className="serif" style={{ fontSize: 17, fontWeight: 600 }}>Upcoming goals</span>
              {goals.length > 0 && (
                <span style={{ fontSize: 13, color: "var(--text-muted)" }}>{overallPct}% overall</span>
              )}
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {activeGoals.map((g) => (
                <div key={g.id}>
                  {g.id === focusGoalId && (
                    <div style={{ fontSize: 11, color: "var(--gold)", fontWeight: 600, letterSpacing: "0.4px", textTransform: "uppercase", margin: "0 0 5px 2px" }}>
                      Today's focus ↑
                    </div>
                  )}
                  <GoalCard g={g} lastActivityDay={lastActivityByGoal[g.id]} onSelect={() => onSelectGoal(g.id)} />
                  {g.id === focusGoalId && firstTask?.task && (
                    <div style={{ fontSize: 12.5, color: "var(--text-secondary)", margin: "6px 2px 0", display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                      <span style={{ color: "var(--gold)", flexShrink: 0 }}>▸</span>
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>Next: {firstTask.task.text}</span>
                    </div>
                  )}
                </div>
              ))}
              {needsTasks.length > 0 && (
                <div
                  onClick={() => onSelectGoal(needsTasks[0].id)}
                  role="button"
                  tabIndex={0}
                  aria-label={`${needsTasks.length} goals need tasks — add tasks`}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelectGoal(needsTasks[0].id); } }}
                  className="tap-card"
                  style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: "12px 14px", border: `1px dashed ${goldA(30)}`, borderRadius: "var(--border-radius-md)", cursor: "pointer" }}>
                  <div style={{ fontSize: 13.5, color: "var(--text-secondary)", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    <b style={{ color: "var(--text-primary)" }}>{needsTasks.length} goal{needsTasks.length === 1 ? "" : "s"}</b> need tasks — {needsTasks.map((g) => g.title).join(", ")}
                  </div>
                  <span style={{ fontSize: 13, color: "var(--gold)", flexShrink: 0 }}>Add tasks ›</span>
                </div>
              )}
              {goals.length === 0 && (
                <EmptyState icon={<Icon name="sprout" size={30} />}
                  title="Plant your first niyyah"
                  hint="Start with a Deen goal — memorising a surah, daily Quran, regular dhikr. Small, consistent steps build the strongest habits." />
              )}
              {goals.length > 0 && upcomingGoals.length === 0 && (
                <EmptyState icon="✓"
                  title="All goals complete — alhamdulillah"
                  hint="Nothing pending. Plant a new niyyah, or rest in what you've finished."
                  padY={20} />
              )}
            </div>
          </div>
        );

        const rail = (
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            {/* Continuity thread — day-to-day spiritual beats. Renders nothing
                when there's nothing to carry. */}
            <ContinuityStrip
              yDua={yDua}
              yMirrorTomorrow={yMirrorTomorrow}
              qazaOwedTotal={qazaOwedTotal}
              todayDua={todayDua}
              onOpenYesterday={() => { setMuhasabaDay(yDua?.day || todayStr()); setView("muhasaba"); }}
              onOpenMirrorDay={(day) => { setMuhasabaDay(day); setView("muhasaba"); }}
              onOpenQaza={() => setView("stats")}
              onOpenMuhasaba={() => { setMuhasabaDay(todayStr()); setView("muhasaba"); }}
            />
            {/* This-week prayer-rate ring — a glanceable spiritual signal that
                also gives the rail weight so it balances the goals column. */}
            {prayerTimes && (
              <div
                onClick={() => setView("stats")}
                role="button"
                tabIndex={0}
                aria-label={`Prayers this week ${weekPrayerRate}% — open Mizan`}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setView("stats"); } }}
                className="tap-card"
                style={{ ...S.card, marginBottom: 0, cursor: "pointer", display: "flex", alignItems: "center", gap: 14 }}>
                <svg width="52" height="52" viewBox="0 0 36 36" style={{ flexShrink: 0, transform: "rotate(-90deg)" }}>
                  <circle cx="18" cy="18" r="15.5" fill="none" stroke="var(--color-background-secondary)" strokeWidth="3.5" />
                  <circle cx="18" cy="18" r="15.5" fill="none" stroke="var(--noor)" strokeWidth="3.5" strokeLinecap="round"
                    strokeDasharray="97.39" strokeDashoffset={97.39 * (1 - Math.min(100, weekPrayerRate) / 100)} />
                </svg>
                <div style={{ minWidth: 0 }}>
                  <div className="serif" style={{ fontSize: 20, fontWeight: 600, lineHeight: 1 }}>
                    {weekPrayerRate}%<span style={{ fontSize: 12, color: "var(--text-muted)", fontFamily: "inherit" }}> this week</span>
                  </div>
                  <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 4 }}>
                    Prayers logged · {todayPrayedCount} of 5 today
                  </div>
                </div>
              </div>
            )}
            {/* AI reflection teaser */}
            {aiPreview && (
              <div onClick={() => { setMuhasabaDay(today); setView("muhasaba"); }}
                role="button"
                tabIndex={0}
                aria-label="Open today's reflection in Muhasaba"
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setMuhasabaDay(today); setView("muhasaba"); } }}
                className="tap-card"
                style={{
                  ...S.card, marginBottom: 0, cursor: "pointer",
                  borderColor: "var(--color-border-secondary)",
                  transition: "transform 0.12s, border-color 0.15s, box-shadow 0.18s",
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.transform = "translateY(-1px)";
                  e.currentTarget.style.borderColor = "var(--gold)";
                  e.currentTarget.style.boxShadow = "var(--shadow-card)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.transform = "translateY(0)";
                  e.currentTarget.style.borderColor = "var(--color-border-secondary)";
                  e.currentTarget.style.boxShadow = "none";
                }}>
                <div style={{ fontSize: 11, color: "var(--gold)", fontWeight: 600, letterSpacing: "0.5px", textTransform: "uppercase", marginBottom: 6, display: "flex", alignItems: "center", gap: 6 }}>
                  <Icon name="mirror" size={13} /> The mirror · today's reflection
                </div>
                <div style={{ fontSize: 14, color: "var(--text-secondary)", fontStyle: "italic", lineHeight: 1.55 }}>
                  "{aiPreview}"
                </div>
                <div style={{ fontSize: 12, color: "var(--gold)", marginTop: 8 }}>
                  Read the full note in Muhasaba ›
                </div>
              </div>
            )}
          </div>
        );

        return (
          <div style={{ marginBottom: 24 }}>
            {railHasContent
              ? <div className="dash-bento">{goalsCol}{rail}</div>
              : goalsCol}
          </div>
        );
      })()}

      {/* verse — closing spiritual moment */}
      {verseOfDay && (() => {
        const saved = isVerseSaved ? isVerseSaved(verseOfDay.verseKey) : false;
        const savedCount = savedVerses?.length || 0;
        const copyAction = (
          <button
            onClick={() => copyVerse(verseOfDay)}
            aria-label="Copy verse to clipboard"
            title="Copy verse"
            style={{
              fontSize: 12, padding: "2px 10px", lineHeight: 1.4,
              background: "transparent",
              border: `0.5px solid ${goldA(35)}`,
              borderRadius: 99,
              color: "var(--gold)",
              cursor: "pointer",
              whiteSpace: "nowrap",
            }}>
            {copiedKey === verseOfDay.verseKey ? "✓ Copied" : "⧉ Copy"}
          </button>
        );
        const saveAction = saveVerse && (
          <button
            onClick={() => saveVerse(verseOfDay)}
            disabled={saved}
            aria-label={saved ? "Already saved" : "Save this verse"}
            title={saved ? "Already saved" : "Save this verse"}
            style={{
              fontSize: 12, padding: "2px 10px", lineHeight: 1.4,
              background: saved ? goldA(18) : "transparent",
              border: `0.5px solid ${goldA(35)}`,
              borderRadius: 99,
              color: saved ? "var(--text-secondary)" : "var(--gold)",
              cursor: saved ? "default" : "pointer",
              whiteSpace: "nowrap",
            }}>
            {saved ? "★ Saved" : "☆ Save"}
          </button>
        );
        return (
          <div style={{
            marginTop: 8, marginBottom: 8, padding: "18px 4px",
            borderTop: `0.5px dashed ${goldA(20)}`,
            textAlign: "center",
          }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, marginBottom: 10, flexWrap: "wrap" }}>
              <div style={{ fontSize: 11, color: "var(--gold)", fontWeight: 700, letterSpacing: "0.5px", textTransform: "uppercase" }}>
                Verse of the day
              </div>
              {refreshVerse && (
                <button
                  onClick={refreshVerse}
                  aria-label="Show another verse"
                  title="Show another verse"
                  style={{
                    fontSize: 12, padding: "2px 8px", lineHeight: 1.4,
                    background: "transparent",
                    border: `0.5px solid ${goldA(35)}`,
                    borderRadius: 99,
                    color: "var(--gold)",
                    cursor: "pointer",
                  }}>
                  ↻
                </button>
              )}
            </div>
            <div className="arabic" style={{ fontSize: 22, color: "var(--gold)", marginBottom: 10 }}>
              {verseOfDay.arabic || FALLBACK_VERSE.arabic}
            </div>
            <div style={{
              fontSize: 14, color: "var(--text-secondary)", lineHeight: 1.6,
              fontStyle: "italic", maxWidth: 540, margin: "0 auto",
            }}>
              "{(verseOfDay.translation || FALLBACK_VERSE.translation).replace(/<[^>]*>/g, "")}"
            </div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
              <a href={verseOfDay.url} target="_blank" rel="noreferrer"
                style={{ fontSize: 12, color: "var(--gold)", textDecoration: "none", fontWeight: 500 }}>
                Quran.com {verseOfDay.verseKey} ↗
              </a>
              {saveAction}
              {copyAction}
              {savedCount > 0 && (
                <button
                  onClick={() => setVersesOpen(true)}
                  aria-label={`Open saved verses (${savedCount})`}
                  style={{
                    fontSize: 12, padding: "2px 10px", lineHeight: 1.4,
                    background: "transparent",
                    border: `0.5px solid ${goldA(25)}`,
                    borderRadius: 99,
                    color: "var(--text-secondary)",
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                  }}>
                  <span style={{ display: "inline-flex", verticalAlign: "middle", marginRight: 4 }}><Icon name="verse" size={13} /></span>{savedCount} saved
                </button>
              )}
            </div>
          </div>
        );
      })()}

      {/* Saved verses modal — personal collection, newest first. Each row
          gets its own copy button + a remove control. */}
      {savedVerses && (
        <Modal
          open={versesOpen}
          onClose={() => setVersesOpen(false)}
          title={`Saved verses · ${savedVerses.length}`}
          maxWidth={620}
        >
          {savedVerses.length === 0 ? (
            <EmptyState
              icon={<Icon name="verse" size={28} />}
              title="No saved verses yet"
              hint="Tap ☆ Save on the verse of the day to start your collection."
              padY={20}
            />
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {/* Sort newest-first at render. savedVerses now persists via
                  arrayUnion (server-side append), so array order is no longer
                  guaranteed newest-first; savedAt (ISO) sorts chronologically. */}
              {savedVerses.slice().sort((a, b) => (b.savedAt || "").localeCompare(a.savedAt || "")).map((v) => (
                <div key={v.id} style={{
                  padding: "14px 14px",
                  background: "var(--color-background-secondary)",
                  borderRadius: "var(--border-radius-md)",
                  border: "0.5px solid var(--color-border-tertiary)",
                }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 8, gap: 8, flexWrap: "wrap" }}>
                    <a href={v.url} target="_blank" rel="noreferrer"
                      style={{ fontSize: 12, color: "var(--gold)", fontWeight: 600, textDecoration: "none", letterSpacing: "0.4px", textTransform: "uppercase" }}>
                      Quran.com {v.verseKey} ↗
                    </a>
                    <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                      saved {new Date(v.savedAt).toLocaleDateString([], { dateStyle: "short" })}
                    </span>
                  </div>
                  {v.arabic && (
                    <div className="arabic" style={{ fontSize: 19, color: "var(--gold)", marginBottom: 8 }}>
                      {v.arabic}
                    </div>
                  )}
                  {v.translation && (
                    <div style={{ fontSize: 14, color: "var(--text-primary)", lineHeight: 1.55, fontStyle: "italic", marginBottom: 10 }}>
                      "{v.translation}"
                    </div>
                  )}
                  <div style={{ display: "flex", justifyContent: "flex-end", gap: 6 }}>
                    <button
                      onClick={() => copyVerse(v)}
                      aria-label="Copy this verse"
                      style={{ fontSize: 12, padding: "4px 10px" }}>
                      {copiedKey === v.verseKey ? "✓ Copied" : "⧉ Copy"}
                    </button>
                    {onRemoveSavedVerse && (
                      <button
                        onClick={() => onRemoveSavedVerse(v)}
                        aria-label="Remove this saved verse"
                        style={{
                          fontSize: 12, padding: "4px 10px",
                          color: "var(--text-muted)",
                          border: "0.5px solid var(--color-border-tertiary)",
                        }}>
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}
