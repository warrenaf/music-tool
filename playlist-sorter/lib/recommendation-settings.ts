export type RecommendationSettings = {
  variability: number;
  energy: number;
  outside: number;
  replay: number;
};

export const defaultSettings: RecommendationSettings = {
  variability: 0.5,
  energy: 0.5,
  outside: 0,
  replay: 0,
};
