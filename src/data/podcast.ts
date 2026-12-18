export interface Episode {
  slug: string;
  guest: string;
  date: string;
  duration: string;
  youtubeId: string;
  spotifyUrl?: string;
  appleUrl?: string;
}

export const show = {
  title: "no agendas",
  description: "a place where aaron shoots the shit with rc'ers.",
  spotifyUrl: "https://open.spotify.com/show/0qLt5acHVaRRu1YGpUObS5",
  appleUrl: "https://podcasts.apple.com/us/podcast/no-agendas/id6830902411",
  feedUrl: "https://media.rss.com/no-agendas/feed.xml",
};

export const episodes: Episode[] = [
  {
    slug: "walter-min",
    guest: "Walter Min",
    date: "dec 17, 2026",
    duration: "66:27",
    youtubeId: "cTHcOScgskE",
    spotifyUrl: "https://open.spotify.com/episode/4oxYYUYO8PLvuOLQt18kWR",
    appleUrl: "https://podcasts.apple.com/us/podcast/no-agendas-walter-min/id6830902411?i=1000808150952",
  },
  {
    slug: "sami-smith",
    guest: "Sami Smith",
    date: "dec 17, 2026",
    duration: "47:05",
    youtubeId: "baWPYhcVp8s",
    spotifyUrl: "https://open.spotify.com/episode/16Jn1EoGyB7isMLx9Thz9B",
    appleUrl: "https://podcasts.apple.com/us/podcast/no-agendas-sami-smith/id6830902411?i=1000808130633",
  },
  {
    slug: "minh-anh-day",
    guest: "Minh-Anh Day",
    date: "dec 3, 2026",
    duration: "66:30",
    youtubeId: "IaasEC8TOo0",
    spotifyUrl: "https://open.spotify.com/episode/7uCCp2zfmx3NbEmwJ1WH1X",
    appleUrl: "https://podcasts.apple.com/us/podcast/no-agendas-minh-anh-day/id6830902411?i=1000805616631",
  },
  {
    slug: "sebastian-k",
    guest: "Sebastian K.",
    date: "nov 13, 2026",
    duration: "35:47",
    youtubeId: "KH53q1Nn_EE",
    spotifyUrl: "https://open.spotify.com/episode/3rK4TDwKiOw42MSrlbKBrO",
    appleUrl: "https://podcasts.apple.com/us/podcast/no-agendas-sebastian-k/id6830902411?i=1000801637532",
  },
  {
    slug: "levi-fussell",
    guest: "Levi Fussell",
    date: "nov 4, 2026",
    duration: "54:49",
    youtubeId: "6f173qV2hYE",
    spotifyUrl: "https://open.spotify.com/episode/2uTyq3lbQDWyGP1IGyclZh",
    appleUrl: "https://podcasts.apple.com/us/podcast/levi-fussell/id6830902411?i=1000799886496",
  },
];
