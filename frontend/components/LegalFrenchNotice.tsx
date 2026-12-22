"use client";
import { useLanguage } from "../contexts/LanguageContext";
import { FRAME_T } from "./marketingFrameI18n";

/** Les documents légaux ne sont rédigés qu'en français : dans une autre langue,
 *  on le dit en haut de page et on précise que la version française fait foi. */
export default function LegalFrenchNotice() {
  const { lang } = useLanguage();
  if (lang === "fr") return null;
  return (
    <div
      role="note"
      style={{
        maxWidth: "760px", margin: "0 auto", padding: "24px 24px 0",
      }}
    >
      <p style={{
        margin: 0, padding: "12px 16px", borderRadius: "10px", fontSize: "13px", lineHeight: 1.6,
        color: "var(--l-text)", background: "rgba(221,170,64,.10)", border: "1px solid rgba(221,170,64,.35)",
      }}>
        🇫🇷 {FRAME_T[lang].legalFrenchOnly}
      </p>
    </div>
  );
}
