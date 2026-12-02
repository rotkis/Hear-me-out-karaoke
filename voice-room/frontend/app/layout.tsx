import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Voice Room",
  description: "Salas de voz P2P com WebRTC",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>
        <main className="container">{children}</main>
      </body>
    </html>
  );
}
