"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BEN_PERSONAS } from "@/lib/ben/personas";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  getSoundPreferences,
  initAudio,
  playCoins,
  playError,
  playBell,
  setSoundEnabled,
  setSoundVolume,
} from "@/lib/sounds";
import BillReminderSettings from "@/components/BillReminderSettings";

const SMITHY_BG = "/055F883D-453E-4D8A-8A8A-9DE9A309F58B.png";

type ProfileRow = {
  full_name?: string | null;
  ben_voice?: string | null;
  dark_mode?: boolean | null;
  sound_effects?: boolean | null;
  reduced_motion?: boolean | null;
  is_premium?: boolean | null;
  premium_status?: string | null;
  xp?: number | null;
  level?: number | null;
  reputation?: number | null;
  ben_avatar?: string | null;
};

const PANEL: React.CSSProperties = {
  background: "rgba(8,5,3,0.9)",
  border: "1px solid rgba(201,168,76,0.38)",
  borderRadius: "1.25rem",
  boxShadow: "0 18px 70px rgba(0,0,0,.45)",
};

const INPUT: React.CSSProperties = {
  width: "100%",
  background: "#f5e6c8",
  color: "#2d1810",
  border: "1px solid rgba(201,168,76,0.6)",
  borderRadius: "0.75rem",
  padding: "0.75rem 0.9rem",
  fontFamily: "EB Garamond, serif",
  fontSize: "15px",
};

function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => {
        onChange(!checked);
        playBell();
      }}
      className="flex w-full items-center justify-between rounded-xl px-4 py-3"
      style={{
        background: "rgba(107,68,35,.14)",
        border: "1px solid rgba(201,168,76,.22)",
      }}
    >
      <span className="font-cinzel text-sm font-bold text-[#f5e6c8]">{label}</span>
      <span
        className="rounded-full px-4 py-1 text-xs font-bold"
        style={{
          background: checked ? "#c9a84c" : "rgba(0,0,0,.35)",
          color: checked ? "#1a0f0a" : "#9a7d5a",
        }}
      >
        {checked ? "On" : "Off"}
      </span>
    </button>
  );
}

export default function SettingsPage() {
  const router = useRouter();
  const supabase = createSupabaseBrowserClient();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [userId, setUserId] = useState("");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [fullName, setFullName] = useState("");
  const [benVoice, setBenVoice] = useState("encouraging");
  const [benAvatar, setBenAvatar] = useState("female_classic");
  const [darkMode, setDarkMode] = useState(false);
  const [soundEffects, setSoundEffects] = useState(true);
  const [soundVolume, setSoundVolumeState] = useState(70);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [isPremium, setIsPremium] = useState(false);
  const [premiumStatus, setPremiumStatus] = useState("free");
  const [xp, setXp] = useState(0);
  const [level, setLevel] = useState(1);
  const [reputation, setReputation] = useState(0);

  useEffect(() => {
    const preferences = getSoundPreferences();
    setSoundVolumeState(Math.round(preferences.volume * 100));
    void (async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        window.location.href = "/login";
        return;
      }
      setUserId(user.id);
      setEmail(user.email ?? "");
      const { data } = await supabase
        .from("profiles")
        .select(
          "full_name, ben_voice, dark_mode, sound_effects, reduced_motion, is_premium, premium_status, xp, level, reputation, ben_avatar"
        )
        .eq("user_id", user.id)
        .maybeSingle<ProfileRow>();
      if (data) {
        setFullName(data.full_name ?? "");
        setBenVoice(data.ben_voice ?? "encouraging");
        setBenAvatar(data.ben_avatar ?? "female_classic");
        setDarkMode(data.dark_mode ?? false);
        setSoundEffects(data.sound_effects ?? true);
        setSoundEnabled(data.sound_effects ?? true);
        setReducedMotion(data.reduced_motion ?? false);
        setIsPremium(data.is_premium ?? false);
        setPremiumStatus(data.premium_status ?? "free");
        setXp(data.xp ?? 0);
        setLevel(data.level ?? 1);
        setReputation(data.reputation ?? 0);
      }
      setLoading(false);
    })();
  }, [supabase]);

  async function saveSettings() {
    if (!userId) return;
    setSaving(true);
    const { error } = await supabase.from("profiles").upsert(
      {
        user_id: userId,
        full_name: fullName,
        ben_voice: benVoice,
        ben_avatar: benAvatar,
        dark_mode: darkMode,
        sound_effects: soundEffects,
        reduced_motion: reducedMotion,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" }
    );
    if (error) {
      playError();
      setMessage(error.message);
    } else {
      playCoins();
      setMessage("Settings saved in the Smithy.");
    }
    setSaving(false);
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-black">
        <p className="font-cinzel text-[#c9a84c]">Stoking the Smithy fire…</p>
      </div>
    );
  }

  return (
    <main
      className="min-h-screen bg-black text-[#f5e6c8]"
      style={{ fontFamily: "EB Garamond, serif" }}
    >
      <section className="relative mx-auto max-w-5xl">
        <img src={SMITHY_BG} alt="Smithy" className="block h-auto w-full" />
        <button
          onClick={() => router.push("/world")}
          className="absolute left-4 top-4 rounded-full px-4 py-2 text-sm"
          style={{
            background: "rgba(0,0,0,.72)",
            border: "1px solid rgba(201,168,76,.45)",
          }}
        >
          ← Back to Town
        </button>
      </section>

      <section className="relative z-10 mx-auto -mt-3 max-w-5xl px-4 pb-28 sm:-mt-10">
        <div className="p-4 sm:p-5" style={PANEL}>
          <div className="mb-5 text-center">
            <p className="font-cinzel text-xs uppercase tracking-[0.35em] text-[#c9a84c]">
              Governor Settings
            </p>
            <h1 className="font-cinzel text-4xl font-bold text-[#f5e6c8]">
              The Smithy
            </h1>
            <p className="text-sm italic text-[#d6c09a]">
              Level {level} · {xp.toLocaleString()} XP · {reputation.toLocaleString()} rep
            </p>
          </div>

          {message && (
            <div
              className="mb-4 rounded-xl px-4 py-3 text-center text-sm font-cinzel text-[#c9a84c]"
              style={{
                background: "rgba(201,168,76,.12)",
                border: "1px solid rgba(201,168,76,.35)",
              }}
            >
              ✦ {message}
            </div>
          )}

          <div className="grid gap-4 md:grid-cols-2">
            <div
              className="rounded-2xl p-4"
              style={{
                border: "1px solid rgba(201,168,76,.28)",
                background: "rgba(0,0,0,.45)",
              }}
            >
              <h2 className="mb-3 font-cinzel text-lg font-bold text-[#c9a84c]">
                Account
              </h2>
              <p className="mb-1 text-[10px] font-cinzel uppercase tracking-widest text-[#c9a84c]">
                Governor Name
              </p>
              <input
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                style={INPUT}
              />
              <p className="mb-1 mt-3 text-[10px] font-cinzel uppercase tracking-widest text-[#c9a84c]">
                Email
              </p>
              <input value={email} disabled style={{ ...INPUT, opacity: 0.75 }} />
            </div>

            <div
              className="rounded-2xl p-4"
              style={{
                border: "1px solid rgba(201,168,76,.28)",
                background: "rgba(0,0,0,.45)",
              }}
            >
              <h2 className="mb-3 font-cinzel text-lg font-bold text-[#c9a84c]">
                Ben Personality
              </h2>
              <p className="mb-1 text-[10px] font-cinzel uppercase tracking-widest text-[#c9a84c]">
                Voice
              </p>
              <select
                value={benVoice}
                onChange={(e) => setBenVoice(e.target.value)}
                style={INPUT}
              >
                {BEN_PERSONAS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.emoji} {p.label}
                  </option>
                ))}
              </select>
              <p className="mb-1 mt-3 text-[10px] font-cinzel uppercase tracking-widest text-[#c9a84c]">
                Avatar
              </p>
              <select
                value={benAvatar}
                onChange={(e) => setBenAvatar(e.target.value)}
                style={INPUT}
              >
                <option value="female_classic">Classic Ben</option>
                <option value="ben_colonial">Colonial Ben</option>
                <option value="ben_mastermind">Mastermind Ben</option>
                <option value="ben_winning">Victory Ben</option>
                <option value="ben_thinking">Thinking Ben</option>
              </select>
            </div>

            <div
              className="rounded-2xl p-4"
              style={{
                border: "1px solid rgba(201,168,76,.28)",
                background: "rgba(0,0,0,.45)",
              }}
            >
              <h2 className="mb-3 font-cinzel text-lg font-bold text-[#c9a84c]">
                Experience
              </h2>
              <div className="space-y-3">
                <Toggle label="Dark Mode" checked={darkMode} onChange={setDarkMode} />
                <Toggle
                  label="Sound Effects"
                  checked={soundEffects}
                  onChange={(on) => {
                    setSoundEffects(on);
                    setSoundEnabled(on);
                    if (on) void initAudio().then((r) => r && playBell());
                  }}
                />
                <label className="block text-sm">
                  <span className="font-cinzel text-[#c9a84c]">
                    Volume {soundVolume}%
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={soundVolume}
                    disabled={!soundEffects}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      setSoundVolumeState(n);
                      setSoundVolume(n / 100);
                    }}
                    className="mt-2 w-full accent-[#c9a84c]"
                  />
                </label>
                <Toggle
                  label="Reduced Motion"
                  checked={reducedMotion}
                  onChange={setReducedMotion}
                />
              </div>
            </div>

            <BillReminderSettings />

            <div
              className="rounded-2xl p-4"
              style={{
                border: "1px solid rgba(201,168,76,.28)",
                background: "rgba(0,0,0,.45)",
              }}
            >
              <h2 className="mb-3 font-cinzel text-lg font-bold text-[#c9a84c]">
                Subscription
              </h2>
              <p className="font-cinzel text-2xl font-bold text-[#c9a84c]">
                {isPremium ? "AskBen Pro" : "Free Colony"}
              </p>
              <p className="text-xs text-[#9a7d5a]">Status: {premiumStatus}</p>
              <Link
                href="/signup?plan=monthly"
                className="mt-3 flex w-full justify-center rounded-xl px-5 py-3 font-cinzel font-bold"
                style={{
                  background: isPremium ? "rgba(107,68,35,.2)" : "#c9a84c",
                  color: isPremium ? "#c9a84c" : "#1a0f0a",
                }}
              >
                {isPremium ? "Manage Plan" : "Upgrade to Pro"}
              </Link>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <button
              onClick={() => void saveSettings()}
              disabled={saving}
              className="rounded-xl py-4 font-cinzel text-lg font-bold disabled:opacity-50"
              style={{ background: "#166534", border: "1px solid #4ade80" }}
            >
              {saving ? "Saving…" : "Save Settings"}
            </button>
            <Link
              href="/dashboard"
              className="rounded-xl py-4 text-center font-cinzel text-lg font-bold"
              style={{ border: "1px solid rgba(201,168,76,.35)" }}
            >
              Dashboard
            </Link>
            <button
              onClick={async () => {
                await supabase.auth.signOut();
                window.location.href = "/login";
              }}
              className="rounded-xl py-4 font-cinzel text-lg font-bold text-[#f87171]"
              style={{ border: "1px solid rgba(248,113,113,.35)" }}
            >
              Sign Out
            </button>
          </div>
        </div>
      </section>
    </main>
  );
}
