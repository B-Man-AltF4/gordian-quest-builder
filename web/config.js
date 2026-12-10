// Site configuration. Everything here is public (it ships with the page) — never put passwords or secret keys here.
export const CONFIG = {
  // Community backend (Supabase). Leave empty to run in LOCAL mode (votes and published builds stay in this browser only).
  // Setup: see docs/SETUP.md — create a free Supabase project, run web/supabase/schema.sql, enable anonymous sign-ins,
  // then paste the project URL and the anon PUBLIC key here.
  supabaseUrl: "https://zjabchhexoiekeqbflyw.supabase.co",
  supabaseAnonKey: "sb_publishable_z9vrOz2q1Z5mbfksDztVOA_kbl2MocM",

  // Public GitHub repository "owner/name" — used for the footer link and "Report a bug" (opens a pre-filled GitHub issue).
  githubRepo: "B-Man-AltF4/gordian-quest-builder",

  // Optional privacy-friendly visit counts (no cookies): your GoatCounter site code, e.g. "gqbuilder" for gqbuilder.goatcounter.com.
  goatcounter: "",
};
