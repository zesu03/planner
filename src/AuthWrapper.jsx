import { useEffect, useState } from "react";
import { auth, provider } from "./firebase";
import { signInWithPopup, onAuthStateChanged } from "firebase/auth";
import { BrandMark } from "./components/icons";

export default function AuthWrapper({ children }) {
  const [user, setUser] = useState(undefined); // undefined = loading

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => setUser(u || null));
    return unsub;
  }, []);

  // Theme: <html data-theme> is set pre-mount from localStorage (index.html)
  // and kept in sync with settings.theme by Planner, which also owns the
  // toggle (top bar + desktop sidebar).

  async function handleGoogle() {
    try {
      await signInWithPopup(auth, provider);
    } catch (e) {
      console.error(e);
    }
  }

  if (user === undefined) {
    return (
      <div
        role="status"
        aria-label="Loading Aakhirah Planner"
        style={{
          minHeight: "100vh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 14,
          color: "var(--text-secondary)",
        }}
      >
        <div className="loading-dots" aria-hidden="true"><span /><span /><span /></div>
        <div style={{ fontSize: 13, opacity: 0.7 }}>Loading…</div>
      </div>
    );
  }

  if (!user) {
    return (
      <div
        style={{
          minHeight: "100vh",
          minHeight: "100dvh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "24px",
          /* A soft accent halo top, warm secondary bottom — the login is the
             one full-bleed brand moment, so give it ambient depth. */
          background:
            "radial-gradient(720px 380px at 30% 0%, color-mix(in srgb, var(--gold) 15%, transparent), transparent 60%)," +
            "radial-gradient(640px 420px at 100% 100%, color-mix(in srgb, var(--noor) 12%, transparent), transparent 60%)",
        }}
      >
        <div
          style={{
            maxWidth: 400,
            width: "100%",
            background: "var(--bg-card)",
            border: "0.5px solid var(--border)",
            borderRadius: "var(--border-radius-lg)",
            padding: "36px 28px 30px",
            textAlign: "center",
            boxShadow: "var(--shadow-card)",
          }}
        >
          {/* Brand mark — an 8-point star in the accent, framed. Replaces the
              old 🕌 emoji so the first impression reads as a crafted product. */}
          <div
            style={{
              width: 60,
              height: 60,
              margin: "0 auto 22px",
              display: "grid",
              placeItems: "center",
              borderRadius: "var(--border-radius-md)",
              background: "var(--color-background-secondary)",
              border: "0.5px solid var(--color-border-secondary)",
              color: "var(--gold)",
            }}
          >
            <BrandMark size={32} />
          </div>
          <h1
            style={{
              fontFamily: "'Fraunces', serif",
              fontSize: 30,
              fontWeight: 600,
              letterSpacing: "-0.4px",
              color: "var(--text-primary)",
              lineHeight: 1.1,
            }}
          >
            Aakhirah
          </h1>
          <div style={{ fontSize: 15, color: "var(--text-secondary)", marginTop: 8 }}>
            Plan your dunya, earn your Aakhirah.
          </div>
          <div
            style={{
              margin: "22px auto 26px",
              maxWidth: 320,
            }}
          >
            <div className="arabic" style={{ fontSize: 24, color: "var(--gold)", lineHeight: 1.9 }}>
              فَإِنَّ مَعَ ٱلْعُسْرِ يُسْرًا
            </div>
            <div style={{ fontSize: 13, color: "var(--text-muted)", fontStyle: "italic", marginTop: 8 }}>
              "Verily, with every hardship comes ease." — Quran 94:5
            </div>
          </div>
          <button
            onClick={handleGoogle}
            className="btn-primary"
            style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "center", gap: 10 }}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
              <path fill="currentColor" d="M12 11v2.6h4.3c-.2 1.1-1.4 3.2-4.3 3.2-2.6 0-4.7-2.1-4.7-4.8S9.4 7.2 12 7.2c1.5 0 2.4.6 3 1.2l2-2C15.7 5.2 14 4.5 12 4.5 7.9 4.5 4.6 7.8 4.6 12S7.9 19.5 12 19.5c4.3 0 7.1-3 7.1-7.2 0-.5 0-.9-.1-1.3H12z" />
            </svg>
            Continue with Google
          </button>
          <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 14 }}>
            Your data is private and synced to your account.
          </div>
        </div>
      </div>
    );
  }

  // Signed in. The top bar (brand · live status · theme · sign out) is
  // rendered by Planner, which owns the live state it shows.
  return children(user);
}
