export interface DemoLink {
  label: string;
  href: string;
}

/** Everything the landing needs from the (unchanged) home-page logic. */
export interface LandingData {
  /** true when the app runs against the simulated chain */
  mock: boolean;
  /** campaigns anyone can verify without a wallet (real Preprod refs, or the simulated one) */
  verifyLinks: DemoLink[];
  /** link to the demo flow (/demo) when live, else null */
  demoHref: string | null;
}
