import MarketingNav from "../../components/MarketingNav";
import MarketingFooter from "../../components/MarketingFooter";
import LegalFrenchNotice from "../../components/LegalFrenchNotice";

export default function LegalLayout({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ background: "var(--l-bg)", color: "var(--l-text)", minHeight: "100vh" }}>
      <MarketingNav />
      <div style={{ paddingTop: "68px" }}>
        <LegalFrenchNotice />
        {children}
      </div>
      <MarketingFooter />
    </div>
  );
}