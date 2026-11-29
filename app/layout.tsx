import type { Metadata } from "next";
import { Cinzel, Inter, JetBrains_Mono } from "next/font/google";
import Link from "next/link";
import "./globals.css";

const cinzel = Cinzel({ variable: "--font-cinzel", subsets: ["latin"], display: "swap" });
const inter = Inter({ variable: "--font-inter", subsets: ["latin"], display: "swap" });
const jetbrainsMono = JetBrains_Mono({ variable: "--font-jetbrains-mono", subsets: ["latin"], display: "swap" });

export const metadata: Metadata = {
  title: {
    default: "Revenant · The web forgets. Revenant remembers.",
    template: "%s · Revenant",
  },
  description:
    "Paste a dead website URL. Revenant finds it in the Internet Archive, rebuilds it, and hosts it live again.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${cinzel.variable} ${inter.variable} ${jetbrainsMono.variable} antialiased`}>
      <body className="flex min-h-dvh flex-col">
        <a
          href="#main"
          className="sr-only rounded-lg bg-ectoplasm px-4 py-3 font-medium text-night focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50"
        >
          Skip to content
        </a>
        <header className="mx-auto w-full max-w-6xl px-6 py-4">
          <Link
            href="/"
            className="inline-flex min-h-11 items-center font-display text-xl tracking-wide text-bone hover:text-ectoplasm"
          >
            Revenant
          </Link>
        </header>
        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-6xl flex-1 px-6 pb-12">
          {children}
        </main>
      </body>
    </html>
  );
}
