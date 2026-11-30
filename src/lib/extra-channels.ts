/**
 * Curated S-tier additions — merged into the library's channel list at load
 * time (see library.ts) rather than baked into videos.json, so they survive
 * future re-harvests and never touch the harvested video indexes.
 *
 * Picked to deepen the centers of gravity the R tier and the ★ niche
 * playlist already have — every channel here echoes a theme the feed
 * carries today:
 *
 *  - precision maker & workshop engineering, the Clickspring / Applied
 *    Science / Stuff Made Here territory: Wintergatan, colinfurze,
 *    SmarterEveryDay, Tom Stanton
 *  - engineering & science explainers, the Steve Mould / AlphaPhoenix /
 *    Kurzgesagt / TED-Ed territory: Veritasium, Practical Engineering,
 *    Real Engineering, The Efficient Engineer, Mark Rober
 *  - tech deep-dives & retro-computing restoration, the Louis Rossmann /
 *    Ben Eater / Hugh Jeffreys territory: Technology Connections,
 *    CuriousMarc, Usagi Electric
 *
 * Every channel id was resolved from the channel's own YouTube page and
 * verified against the <author><name> of its RSS feed before landing
 * here — nothing guessed. The additions ship no snapshot videos: their
 * uploads flow in through the live RSS overlay (/api/live) like every
 * other channel's, and their tier-weighted S grade puts them at the front
 * of the feed's "new" half (see ranking.ts for the 60/40 deal).
 */

/** A type alias, not an interface: object-literal types carry an implicit
    index signature, so these merge straight into the library's
    Record<string, unknown>[] channel list (see library.ts). */
export type ExtraChannel = {
  n: string;
  tier: "S";
  cid: string;
  count: number;
};

export const EXTRA_CHANNELS: ExtraChannel[] = [
  // Engineering & science explainers
  { n: "Veritasium", tier: "S", cid: "UCHnyfMqiRRG1u-2MsSQLbXA", count: 0 },
  { n: "Practical Engineering", tier: "S", cid: "UCMOqf8ab-42UUQIdVoKwjlQ", count: 0 },
  { n: "Real Engineering", tier: "S", cid: "UCR1IuLEqb6UEA_zQ81kwXfg", count: 0 },
  { n: "The Efficient Engineer", tier: "S", cid: "UCXAS_Ekkq0iFJ9dSUIkcAkw", count: 0 },
  { n: "Mark Rober", tier: "S", cid: "UCY1kMZp36IQSyNx_9h4mpCg", count: 0 },
  // Precision maker & workshop engineering
  { n: "Wintergatan", tier: "S", cid: "UCcXhhVwCT6_WqjkEniejRJQ", count: 0 },
  { n: "colinfurze", tier: "S", cid: "UCp68_FLety0O-n9QU6phsgw", count: 0 },
  { n: "SmarterEveryDay", tier: "S", cid: "UC6107grRI4m0o2-emgoDnAA", count: 0 },
  { n: "Tom Stanton", tier: "S", cid: "UC67gfx2Fg7K2NSHqoENVgwA", count: 0 },
  // Tech deep-dives & retro-computing restoration
  { n: "Technology Connections", tier: "S", cid: "UCy0tKL1T7wFoYcxCe0xjN6Q", count: 0 },
  { n: "CuriousMarc", tier: "S", cid: "UC3bosUr3WlKYm4sBaLs-Adw", count: 0 },
  { n: "Usagi Electric", tier: "S", cid: "UCE4xstUnu0YmkG-W9_PyYrQ", count: 0 },
];
