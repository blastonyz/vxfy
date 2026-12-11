import type { Metadata } from "next";
import "./globals.css";
import Nav from "../components/Nav";

export const metadata: Metadata = {
  title: "Vxfy - prefunded grants, publicly verifiable",
  description: "Raw frontend (mock provider) for Vxfy, Cardano DevX hackathon.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <div className="banner">Preprod - test funds only</div>
        <Nav />
        <main>{children}</main>
      </body>
    </html>
  );
}
