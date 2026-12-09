export type RecommendationSettings = {
  artistVariability: number;
  genreVariability: number;
  energy: number;
  outside: number;
  replay: number;
};

export const defaultSettings: RecommendationSettings = {
  artistVariability: 0.5,
  genreVariability: 0.5,
  energy: 0.5,
  outside: 0.25,
  replay: 0,
};
