// Textes du cadre commun des pages marketing (menu, pied de page, bandeau légal).
// Dictionnaire local : le contenu de ces pages (blog, annuaire, documents légaux)
// reste, lui, en français.
import type { Lang } from "../lib/i18n";

export type FrameT = {
  features: string; pricing: string; byTrade: string; blog: string; directory: string;
  tryFree: string; freeTrial: string; login: string; close: string; menu: string;
  footerDesc: string; product: string; howItWorks: string; trades: string;
  physio: string; nurse: string; plumber: string; sportsCoach: string; allTrades: string;
  access: string; createSite: string; legal: string; terms: string; privacy: string;
  dpa: string; subprocessors: string; legalNotice: string; rights: string; tagline: string;
  legalFrenchOnly: string;
};

export const FRAME_T: Record<Lang, FrameT> = {
  fr: {
    features: "Fonctionnalités", pricing: "Tarifs", byTrade: "Par métier", blog: "Blog", directory: "Annuaire",
    tryFree: "Essayer gratuitement", freeTrial: "Essai gratuit", login: "Se connecter", close: "Fermer", menu: "Menu",
    footerDesc: "La plateforme tout-en-un pour indépendants et TPE — site, RDV, CRM et agents IA en un seul outil.",
    product: "Produit", howItWorks: "Comment ça marche", trades: "Métiers",
    physio: "Kinésithérapeute", nurse: "Infirmier libéral", plumber: "Plombier", sportsCoach: "Coach sportif", allTrades: "Tous les métiers →",
    access: "Accès", createSite: "Créer mon site", legal: "Légal", terms: "CGU", privacy: "Confidentialité",
    dpa: "Sous-traitance (DPA)", subprocessors: "Sous-traitants", legalNotice: "Mentions légales",
    rights: "Tous droits réservés.", tagline: "Site + RDV + CRM pour indépendants",
    legalFrenchOnly: "",
  },
  en: {
    features: "Features", pricing: "Pricing", byTrade: "By trade", blog: "Blog", directory: "Directory",
    tryFree: "Try for free", freeTrial: "Free trial", login: "Sign in", close: "Close", menu: "Menu",
    footerDesc: "The all-in-one platform for freelancers and small businesses — website, bookings, CRM and AI agents in a single tool.",
    product: "Product", howItWorks: "How it works", trades: "Trades",
    physio: "Physiotherapist", nurse: "Self-employed nurse", plumber: "Plumber", sportsCoach: "Sports coach", allTrades: "All trades →",
    access: "Access", createSite: "Create my site", legal: "Legal", terms: "Terms of use", privacy: "Privacy",
    dpa: "Data processing (DPA)", subprocessors: "Sub-processors", legalNotice: "Legal notice",
    rights: "All rights reserved.", tagline: "Website + bookings + CRM for freelancers",
    legalFrenchOnly: "This document is available in French only. The French version prevails.",
  },
  de: {
    features: "Funktionen", pricing: "Preise", byTrade: "Nach Beruf", blog: "Blog", directory: "Verzeichnis",
    tryFree: "Kostenlos testen", freeTrial: "Gratis testen", login: "Anmelden", close: "Schließen", menu: "Menü",
    footerDesc: "Die All-in-One-Plattform für Selbstständige und Kleinunternehmen — Website, Termine, CRM und KI-Agenten in einem Tool.",
    product: "Produkt", howItWorks: "So funktioniert's", trades: "Berufe",
    physio: "Physiotherapeut", nurse: "Selbstständige Pflegekraft", plumber: "Installateur", sportsCoach: "Sporttrainer", allTrades: "Alle Berufe →",
    access: "Zugang", createSite: "Meine Website erstellen", legal: "Rechtliches", terms: "Nutzungsbedingungen", privacy: "Datenschutz",
    dpa: "Auftragsverarbeitung (AVV)", subprocessors: "Unterauftragsverarbeiter", legalNotice: "Impressum",
    rights: "Alle Rechte vorbehalten.", tagline: "Website + Termine + CRM für Selbstständige",
    legalFrenchOnly: "Dieses Dokument ist nur auf Französisch verfügbar. Maßgeblich ist die französische Fassung.",
  },
  nl: {
    features: "Functies", pricing: "Tarieven", byTrade: "Per beroep", blog: "Blog", directory: "Gids",
    tryFree: "Gratis proberen", freeTrial: "Gratis proberen", login: "Inloggen", close: "Sluiten", menu: "Menu",
    footerDesc: "Het alles-in-één platform voor zelfstandigen en kleine bedrijven — website, afspraken, CRM en AI-agenten in één tool.",
    product: "Product", howItWorks: "Hoe het werkt", trades: "Beroepen",
    physio: "Kinesitherapeut", nurse: "Zelfstandig verpleegkundige", plumber: "Loodgieter", sportsCoach: "Sportcoach", allTrades: "Alle beroepen →",
    access: "Toegang", createSite: "Mijn site maken", legal: "Juridisch", terms: "Algemene voorwaarden", privacy: "Privacy",
    dpa: "Verwerking (DPA)", subprocessors: "Subverwerkers", legalNotice: "Juridische vermeldingen",
    rights: "Alle rechten voorbehouden.", tagline: "Website + afspraken + CRM voor zelfstandigen",
    legalFrenchOnly: "Dit document is alleen in het Frans beschikbaar. De Franse versie is bindend.",
  },
};
