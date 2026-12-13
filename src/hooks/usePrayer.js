// Prayer-times hook. Owns prayerTimes, prayerCity, the form inputs the user
// types into ("city" / "country"), loading & error flags, and the Hijri date
// string that comes back from Aladhan. Persists the chosen city to user
// settings so a returning session auto-fetches without a prompt.
//
// Aladhan calls pass the user's chosen calculation method + Asr madhab
// (settings.prayerMethod / settings.prayerSchool, defaulting to ISNA + Hanafi
// Asr — see lib/prayerConfig). Three entry points:
//   - fetchPrayersFromSettings: silent restore on first load
//   - fetchPrayers(city, country): user-initiated by city input
//   - fetchByGeo: user-initiated, uses navigator.geolocation
//
// The settings-restore guard fires once per page load via a ref; it doesn't
// react to subsequent settings re-emits from the debounced Firestore save.
//
// Timings are for ONE calendar day at the location (`timesMeta` = the date
// Aladhan says they're for + the location's IANA zone). A rollover check
// re-fetches when that day has passed, so an app left open overnight doesn't
// keep yesterday's times (which drift ~1 min/day and jump an hour at DST).
// The last fetch is cached in localStorage so a return visit renders
// instantly and works offline.

import { useCallback, useEffect, useRef, useState } from "react";
import { dateInTimeZone, TIMEZONE } from "../lib/dates";
import { prayerTimesMirrorFresh, aladhanYmd, prayerLocKey } from "../lib/prayer";
import { methodSchoolParam, normalizeMethod, normalizeSchool, DEFAULT_METHOD, DEFAULT_SCHOOL } from "../lib/prayerConfig";

const ALADHAN_BASE = "https://api.aladhan.com/v1";
const TIMES_CACHE_KEY = "aakhirah_prayer_times_v1";
const ROLLOVER_CHECK_MS = 60_000;
// After a failed rollover refresh (offline), wait this long before retrying.
const ROLLOVER_RETRY_MS = 5 * 60_000;

function readTimesCache() {
  try { return JSON.parse(localStorage.getItem(TIMES_CACHE_KEY) || "null"); } catch { return null; }
}
function writeTimesCache(value) {
  try { localStorage.setItem(TIMES_CACHE_KEY, JSON.stringify(value)); } catch { /* storage unavailable */ }
}

// The saved location from settings. Coordinates win over city, matching the
// order the restore has always used.
function locFromSettings(s) {
  if (s?.prayerLat != null && s?.prayerLng != null) return { kind: "coords", lat: s.prayerLat, lng: s.prayerLng };
  if (s?.prayerCity && s?.prayerCountry) return { kind: "city", city: s.prayerCity, country: s.prayerCountry };
  return null;
}

// OpenStreetMap Nominatim reverse-geocoding endpoint. Free, no API key,
// rate-limited to ~1 req/sec per their usage policy — fine for our scale
// (one call per "Use my location" tap). Browser fetch can't set a custom
// User-Agent, so attribution goes via the Referer header that the browser
// attaches automatically. See https://operations.osmfoundation.org/policies/nominatim/
const NOMINATIM_BASE = "https://nominatim.openstreetmap.org/reverse";

// Resolve lat/lng → { city, country } via Nominatim. Returns null on any
// failure (network, timeout, no city in the response) so the caller can
// fall back to its existing timezone-derived label. Picks the first
// available admin level from city → town → village → suburb, since
// Nominatim only fills the one that matches the coordinate's specificity.
async function reverseGeocode(lat, lng) {
  try {
    // zoom=10 trims response to roughly "city" level; jsonv2 returns a
    // structured `address` object instead of a flat string.
    const url = `${NOMINATIM_BASE}?format=jsonv2&lat=${lat}&lon=${lng}&zoom=10&accept-language=en`;
    const res = await fetch(url, { headers: { "Accept": "application/json" } });
    if (!res.ok) return null;
    const data = await res.json();
    const a = data.address || {};
    const city = a.city || a.town || a.village || a.municipality || a.suburb || a.county || null;
    const country = a.country || null;
    if (!city) return null;
    return { city, country };
  } catch {
    return null;
  }
}

// Aladhan sometimes appends " (TZ)" to time strings (e.g. "05:23 (PKT)").
// The cron endpoint compares against bare HH:MM, so strip the suffix on
// the client before persisting.
function bareTime(t) {
  return typeof t === "string" ? t.replace(/\s*\(.+?\)\s*$/, "").trim() : t;
}

export function usePrayer({ settingsFromDb, userSettings, updateSettings, notifications, updateNotifications }) {
  const [prayerTimes, setPrayerTimes] = useState(null);
  const [prayerCity, setPrayerCity] = useState("");
  const [cityInput, setCityInput] = useState("");
  const [countryInput, setCountryInput] = useState("");
  const [prayerLoading, setPrayerLoading] = useState(false);
  // Distinct from prayerLoading: true only while the one-shot restore-from-
  // settings fetch is in flight on load. Lets the view show a "restoring…"
  // placeholder instead of flashing the empty "Set your location" form to a
  // returning user before their saved location resolves.
  const [prayerRestoring, setPrayerRestoring] = useState(false);
  // The saved location couldn't be restored and there were no cached times to
  // fall back on. Unlike prayerError this doesn't auto-clear — the view keeps a
  // Retry offer up until a fetch succeeds.
  const [restoreFailed, setRestoreFailed] = useState(false);
  const [prayerError, setPrayerError] = useState("");
  const [hijriDate, setHijriDate] = useState("");
  // { date: "YYYY-MM-DD", tz } — the location-local day the timings are for.
  const [timesMeta, setTimesMeta] = useState(null);
  const settingsAppliedRef = useRef(false);
  // Monotonic token so a slower earlier fetch (e.g. a city lookup the user
  // then abandons by tapping "use my location") can't overwrite the newer
  // result. Each fetch path bumps it and ignores its own response if stale.
  const fetchSeqRef = useRef(0);

  // Calculation method + Asr madhab, read from settings. Kept in a ref so the
  // fetch callbacks read the freshest values at call time WITHOUT rebuilding
  // (and re-triggering the restore effect) on every settings re-emit, and so
  // setPrayerCalc's re-fetch uses the new value synchronously — no wait for the
  // debounced settings write to round-trip.
  const prayerMethod = normalizeMethod(userSettings?.prayerMethod ?? DEFAULT_METHOD);
  const prayerSchool = normalizeSchool(userSettings?.prayerSchool ?? DEFAULT_SCHOOL);
  const calcRef = useRef({ method: prayerMethod, school: prayerSchool });
  useEffect(() => { calcRef.current = { method: prayerMethod, school: prayerSchool }; }, [prayerMethod, prayerSchool]);
  const calcParam = () => methodSchoolParam(calcRef.current.method, calcRef.current.school);

  // Last successfully-fetched location, so changing the method/madhab can
  // re-fetch the SAME place (city vs coords) rather than guessing.
  const lastLocRef = useRef(null);

  // Commit a successful Aladhan response: the timings, the location-local day
  // they're for, the location (for re-fetching on rollover / method change),
  // and the offline cache.
  const applyTimings = useCallback((data, label, loc) => {
    const d = data.data;
    const tz = d.meta?.timezone || TIMEZONE;
    const date = aladhanYmd(d.date?.gregorian?.date) || dateInTimeZone(tz);
    const h = d.date?.hijri;
    const hijri = h ? `${h.day} ${h.month.en} ${h.year} AH` : "";
    setPrayerTimes(d.timings);
    setPrayerCity(label);
    setTimesMeta({ date, tz });
    if (hijri) setHijriDate(hijri);
    setRestoreFailed(false);
    lastLocRef.current = loc;
    writeTimesCache({ key: prayerLocKey(loc), calc: calcParam(), date, tz, timings: d.timings, label, hijri });
  }, []);

  // Silent restore (and rollover refresh). Resolves true on success. Failures
  // set a soft error rather than failing silently — see restoreFailed.
  const fetchPrayersFromSettings = useCallback(async (city, country) => {
    const mySeq = ++fetchSeqRef.current;
    try {
      const ts = Math.floor(Date.now() / 1000);
      const res = await fetch(`${ALADHAN_BASE}/timingsByCity/${ts}?city=${encodeURIComponent(city)}&country=${encodeURIComponent(country)}&${calcParam()}`);
      const data = await res.json();
      if (mySeq !== fetchSeqRef.current) return false;   // superseded by a newer fetch
      if (data.code === 200) {
        applyTimings(data, `${city}, ${country}`, { kind: "city", city, country });
        return true;
      }
      setPrayerError("Couldn't restore your saved location — enter your city to continue.");
    } catch {
      if (mySeq === fetchSeqRef.current) {
        setPrayerError("Couldn't reach the prayer-time service — check your connection and try again.");
      }
    }
    return false;
  }, [applyTimings]);

  // User-initiated city fetch. Persists the choice on success so it
  // restores next session. Clears any stored lat/lng so the next restore
  // uses the city/country path rather than stale coordinates.
  const fetchPrayers = useCallback(async (city, country) => {
    const safeCity = city.trim();
    const safeCountry = country.trim();
    if (!safeCity || !safeCountry) return;
    const mySeq = ++fetchSeqRef.current;
    setPrayerLoading(true); setPrayerError("");
    try {
      const ts = Math.floor(Date.now() / 1000);
      const res = await fetch(`${ALADHAN_BASE}/timingsByCity/${ts}?city=${encodeURIComponent(safeCity)}&country=${encodeURIComponent(safeCountry)}&${calcParam()}`);
      const data = await res.json();
      if (mySeq !== fetchSeqRef.current) return;   // superseded by a newer fetch
      if (data.code === 200) {
        applyTimings(data, `${safeCity}, ${safeCountry}`, { kind: "city", city: safeCity, country: safeCountry });
        updateSettings((prev) => ({
          ...prev,
          prayerCity: safeCity,
          prayerCountry: safeCountry,
          prayerLat: null,
          prayerLng: null,
        }));
      } else {
        setPrayerError("City not found. Try again.");
      }
    } catch {
      if (mySeq !== fetchSeqRef.current) return;
      setPrayerError("Could not fetch. Check connection.");
    }
    if (mySeq === fetchSeqRef.current) setPrayerLoading(false);
  }, [updateSettings, applyTimings]);

  // Coordinate-based fetch. Two callers:
  //   • fetchByGeo (user-initiated) — persists lat/lng so reload restores.
  //   • restore effect (silent) — uses stored lat/lng, doesn't re-persist.
  //
  // Two HTTP calls run in parallel:
  //   • Aladhan /timings — prayer times for the coordinate.
  //   • Nominatim /reverse — real city name (Pune, not "Kolkata").
  //
  // If Nominatim succeeds, the label is e.g. "Pune, India". If it fails
  // or returns no city, we fall back to the Aladhan timezone-derived
  // label ("Kolkata · your location") so the user still sees something
  // meaningful. prayerCity/prayerCountry in settings are NOT touched on
  // the geo path — they hold the user's last *typed* values for form
  // restore. The active-location signal remains the presence of
  // prayerLat/prayerLng.
  const fetchByCoords = useCallback(async (lat, lng, { silent = false, persist = true } = {}) => {
    const mySeq = ++fetchSeqRef.current;
    if (!silent) { setPrayerLoading(true); setPrayerError(""); }
    try {
      const ts = Math.floor(Date.now() / 1000);
      const [prayerRes, geo] = await Promise.all([
        fetch(`${ALADHAN_BASE}/timings/${ts}?latitude=${lat}&longitude=${lng}&${calcParam()}`),
        reverseGeocode(lat, lng),
      ]);
      const data = await prayerRes.json();
      if (mySeq !== fetchSeqRef.current) return false;   // superseded by a newer fetch
      if (data.code === 200) {
        let label;
        if (geo?.city) {
          label = geo.country ? `${geo.city}, ${geo.country}` : geo.city;
        } else {
          const tz = data.data.meta?.timezone || "";
          // "Asia/Karachi" → "Karachi"; underscores ("New_York") become spaces.
          const tzCity = tz.split("/").pop().replace(/_/g, " ").trim();
          label = tzCity ? `${tzCity} · your location` : "Your location";
        }
        applyTimings(data, label, { kind: "coords", lat, lng });
        if (persist) {
          updateSettings((prev) => ({ ...prev, prayerLat: lat, prayerLng: lng }));
        }
        if (!silent) setPrayerLoading(false);
        return true;
      } else {
        // Surface even on the silent restore path (see fetchPrayersFromSettings)
        // so a failed restore explains itself instead of dumping the user on
        // the empty location form.
        setPrayerError(silent
          ? "Couldn't restore your saved location — enter your city to continue."
          : "Could not get times for your location.");
      }
    } catch {
      if (mySeq !== fetchSeqRef.current) return false;
      setPrayerError(silent
        ? "Couldn't reach the prayer-time service — check your connection and try again."
        : "Failed to fetch.");
    }
    if (!silent && mySeq === fetchSeqRef.current) setPrayerLoading(false);
    return false;
  }, [updateSettings, applyTimings]);

  // Geolocation prompt + fetch. Thin wrapper around fetchByCoords that
  // gathers the position from the browser. Returns a promise that resolves
  // once the full chain (permission → coords → Aladhan → state set) is
  // done, so callers can drive a "Asking…" state through the whole flow.
  // Rejects with a user-displayable message on permission denial or
  // missing geolocation API.
  const fetchByGeo = useCallback(() => {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        setPrayerError("Geolocation not supported.");
        reject(new Error("Geolocation not supported."));
        return;
      }
      setPrayerLoading(true); setPrayerError("");
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          try {
            await fetchByCoords(pos.coords.latitude, pos.coords.longitude);
            resolve();
          } catch (e) { reject(e); }
        },
        (err) => {
          // Covers permission denial AND the 15s timeout below — without the
          // timeout option a device that never answers leaves the UI stuck
          // on "Asking…" forever. err.code: 1=denied, 2=unavailable, 3=timeout.
          const msg = err?.code === 1
            ? "Location permission denied."
            : err?.code === 3
              ? "Location timed out. Try again or enter a city."
              : "Couldn't get your location. Try entering a city.";
          setPrayerError(msg);
          setPrayerLoading(false);
          reject(new Error(msg));
        },
        { timeout: 15000, maximumAge: 0 }
      );
    });
  }, [fetchByCoords]);

  // Change the calculation method / Asr madhab. Persist it, sync calcRef
  // synchronously (so the immediate re-fetch uses the NEW value, not the stale
  // debounced setting round-trip), and re-fetch the SAME location so the arc
  // updates in place. No-op re-fetch if no location has resolved yet — the
  // first city/geo fetch will pick up the new setting from the ref.
  const setPrayerCalc = useCallback((method, school) => {
    const m = normalizeMethod(method);
    const s = normalizeSchool(school);
    calcRef.current = { method: m, school: s };
    updateSettings((prev) => ({ ...prev, prayerMethod: m, prayerSchool: s }));
    const loc = lastLocRef.current;
    if (loc?.kind === "city") fetchPrayers(loc.city, loc.country);
    else if (loc?.kind === "coords") fetchByCoords(loc.lat, loc.lng, { persist: false });
  }, [updateSettings, fetchPrayers, fetchByCoords]);

  // One-shot restore from persisted settings. `settingsFromDb` is the raw
  // object from useUserData (may be null on first render). Three guards:
  //   • settingsAppliedRef — protects against re-fire while the first
  //     restore fetch is still in flight (settingsFromDb can re-emit).
  //   • prayerTimes — if a location is already loaded (user just
  //     interactively set it), the restore would be a redundant network
  //     call. fetchByCoords's useCallback rebuilds on every userSettings
  //     change, which puts this effect in a re-run loop without this guard.
  //   • settingsFromDb null — initial render before Firestore returned.
  //
  // Geo path wins if both lat/lng AND city/country are present, but the
  // city/country values still pre-populate the form inputs so a later
  // "Change city" tap shows the user's last typed values rather than
  // empty fields.
  // Fetch today's times for a location without touching settings or the
  // loading spinner. Shared by the restore, Retry, and the rollover refresh.
  const refetchSilently = useCallback((loc) => (loc.kind === "coords"
    ? fetchByCoords(loc.lat, loc.lng, { silent: true, persist: false })
    : fetchPrayersFromSettings(loc.city, loc.country)
  ), [fetchByCoords, fetchPrayersFromSettings]);

  useEffect(() => {
    if (settingsAppliedRef.current || prayerTimes || !settingsFromDb) return;
    if (settingsFromDb.prayerCity) setCityInput(settingsFromDb.prayerCity);
    if (settingsFromDb.prayerCountry) setCountryInput(settingsFromDb.prayerCountry);
    const loc = locFromSettings(settingsFromDb);
    if (!loc) return;
    settingsAppliedRef.current = true;
    // Show the last fetched times for this place straight away (and offline).
    // Today's → nothing to fetch. An earlier day's → still far better than an
    // empty screen while the refresh runs (times shift ~1 min/day).
    const cached = readTimesCache();
    const usable = !!(cached?.timings && cached.key === prayerLocKey(loc) && cached.calc === calcParam());
    if (usable) {
      setPrayerTimes(cached.timings);
      setPrayerCity(cached.label || "");
      setTimesMeta({ date: cached.date, tz: cached.tz });
      if (cached.hijri) setHijriDate(cached.hijri);
      lastLocRef.current = loc;
      if (cached.date === dateInTimeZone(cached.tz)) return;
    } else {
      setPrayerRestoring(true);
    }
    refetchSilently(loc)
      .then((ok) => { if (!ok && !usable) setRestoreFailed(true); })
      .finally(() => setPrayerRestoring(false));
  }, [settingsFromDb, refetchSilently, prayerTimes]);

  // Retry a failed restore (the view's Retry button).
  const retryRestore = useCallback(() => {
    const loc = locFromSettings(settingsFromDb);
    if (!loc) return;
    setPrayerRestoring(true);
    setPrayerError("");
    refetchSilently(loc)
      .then((ok) => setRestoreFailed(!ok))
      .finally(() => setPrayerRestoring(false));
  }, [settingsFromDb, refetchSilently]);

  // Day rollover. The timings are for one day at the location; once that day
  // has passed (app left open overnight, or resumed the next morning), fetch
  // the new day's. Checked every minute and on foreground. A failed refresh
  // (offline) keeps the old times and retries after ROLLOVER_RETRY_MS.
  const rolloverAttemptRef = useRef({ date: null, at: 0 });
  useEffect(() => {
    if (!timesMeta) return;
    const check = () => {
      const loc = lastLocRef.current;
      if (!loc || document.visibilityState === "hidden") return;
      const due = dateInTimeZone(timesMeta.tz);
      if (due === timesMeta.date) return;
      const last = rolloverAttemptRef.current;
      if (last.date === due && Date.now() - last.at < ROLLOVER_RETRY_MS) return;
      rolloverAttemptRef.current = { date: due, at: Date.now() };
      refetchSilently(loc);
    };
    check();
    const id = setInterval(check, ROLLOVER_CHECK_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", check);
    };
  }, [timesMeta, refetchSilently]);

  // Auto-clear prayer-fetch errors so a stale "City not found" doesn't
  // sit on the screen indefinitely after the user has moved on. 8s gives
  // enough time to read.
  useEffect(() => {
    if (!prayerError) return;
    const t = setTimeout(() => setPrayerError(""), 8000);
    return () => clearTimeout(t);
  }, [prayerError]);

  // Mirror today's prayer times to the notifications field so the server
  // cron (which can't call Aladhan per-tick) has authoritative times to
  // match against. Skip the write when the stored payload is already today's
  // and within a minute of what we computed — see prayerTimesMirrorFresh.
  // WITHOUT that tolerance, two open app instances whose Aladhan fetches
  // disagree by a single minute each rewrite the other's value on every
  // snapshot: an infinite write ping-pong that pulses "Saving…" while idle
  // and burns Firestore quota. A strict === on the five times was the bug.
  // We only mirror when the user has opted in (notifications.prayer.enabled);
  // no point bloating the doc for users who'll never see a push.
  //
  // The mirror carries the location's day + IANA zone: the cron matches on the
  // LOCATION's clock, not the device's (a traveller's phone zone would fire a
  // saved city's reminders hours off). Only times for the location's current
  // day are mirrored — yesterday's wait for the rollover refresh, rather than
  // being stamped with today's date.
  useEffect(() => {
    if (!prayerTimes || !timesMeta || !updateNotifications) return;
    if (!notifications?.prayer?.enabled) return;
    const { date, tz } = timesMeta;
    if (date !== dateInTimeZone(tz)) return;
    const times = {
      Fajr: bareTime(prayerTimes.Fajr),
      Dhuhr: bareTime(prayerTimes.Dhuhr),
      Asr: bareTime(prayerTimes.Asr),
      Maghrib: bareTime(prayerTimes.Maghrib),
      Isha: bareTime(prayerTimes.Isha),
    };
    if (prayerTimesMirrorFresh(notifications?.prayerTimes, date, times, 1, tz)) return;
    // Functional updater (not a spread of the `notifications` snapshot) so a
    // concurrent notifications write still in the debounce window — e.g. an
    // FCM-token registration or a per-prayer toggle — isn't clobbered by a
    // stale render value.
    updateNotifications((prev) => ({ ...prev, prayerTimes: { date, tz, times } }));
  }, [prayerTimes, timesMeta, notifications, updateNotifications]);

  return {
    prayerTimes,
    prayerCity,
    cityInput,
    countryInput,
    prayerLoading,
    prayerRestoring,
    restoreFailed,
    retryRestore,
    prayerError,
    hijriDate,
    prayerMethod,
    prayerSchool,
    setPrayerTimes,
    setCityInput,
    setCountryInput,
    fetchPrayers,
    fetchByGeo,
    setPrayerCalc,
  };
}
