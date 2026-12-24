import type { Metadata, Viewport } from "next";
import {
  Libre_Caslon_Text,
  Libre_Franklin,
  Playfair_Display,
} from "next/font/google";
import "./globals.css";

// Every page renders per request so Next can stamp its scripts with the
// middleware's per-request CSP nonce; a prerendered page would carry no
// nonce (or a stale one) and its scripts would be blocked (slice 2 spec E).
export const dynamic = "force-dynamic";

const display = Playfair_Display({
  subsets: ["latin"],
  weight: "900",
  variable: "--font-display",
  display: "swap",
});

const body = Libre_Caslon_Text({
  subsets: ["latin"],
  weight: ["400", "700"],
  style: ["normal", "italic"],
  variable: "--font-body",
  display: "swap",
});

const ui = Libre_Franklin({
  subsets: ["latin"],
  weight: ["400", "700"],
  variable: "--font-ui",
  display: "swap",
});

// Private app: never indexed, no OpenGraph / Twitter card metadata.
export const metadata: Metadata = {
  title: "caughtUp",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      className={`${display.variable} ${body.variable} ${ui.variable}`}
    >
      <body>{children}</body>
    </html>
  );
}
