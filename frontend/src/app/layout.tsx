import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Cinejoy — Movies & TV Shows Streaming",
  description: "Adaptive HLS streaming platform for movies, shows, and curated collections.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="bg-zinc-950 text-zinc-100 antialiased selection:bg-amber-400 selection:text-zinc-950">
        {children}
      </body>
    </html>
  );
}