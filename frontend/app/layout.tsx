import type { Metadata } from "next";
import "@fontsource-variable/space-grotesk/index.css";
import "./globals.css";
import Nav from "../components/Nav";
import { WalletProvider } from "../components/WalletProvider";

export const metadata: Metadata = {
  title: "Vxfy - prefunded grants, publicly verifiable",
  description: "Verify which grants were funded on Cardano Preprod.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <WalletProvider>
          <Nav />
          <main>{children}</main>
        </WalletProvider>
      </body>
    </html>
  );
}
