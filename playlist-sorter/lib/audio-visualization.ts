export const bandCount = 40;
export const waveformPoints = 64;

export type AudioFrame = {
  level: number;
  bands: Float32Array;
  waveform: Float32Array;
};

// Sources write into reusable buffers. They own their audio graph and its lifecycle.
export type AudioVisualizationSource = {
  sample(frame: AudioFrame): void;
};

export function audioFrame(): AudioFrame {
  return {level:0, bands:new Float32Array(bandCount), waveform:new Float32Array(waveformPoints)};
}

export function fromAnalyser(analyser: AnalyserNode): AudioVisualizationSource {
  let spectrum = new Uint8Array(analyser.frequencyBinCount);
  let samples = new Float32Array(analyser.fftSize);

  return {
    sample(frame) {
      if (spectrum.length !== analyser.frequencyBinCount) spectrum = new Uint8Array(analyser.frequencyBinCount);
      if (samples.length !== analyser.fftSize) samples = new Float32Array(analyser.fftSize);
      analyser.getByteFrequencyData(spectrum);
      analyser.getFloatTimeDomainData(samples);

      let power = 0;
      for (const sample of samples) power += sample * sample;
      frame.level = Math.min(1, Math.sqrt(power / samples.length) * 2.5);

      for (let index = 0; index < frame.bands.length; index++) {
        // Allocate more bars to lower frequencies, where musical fundamentals tend to cluster.
        const start = Math.max(1, Math.floor((index / frame.bands.length) ** 2 * spectrum.length));
        const end = Math.max(start + 1, Math.floor(((index + 1) / frame.bands.length) ** 2 * spectrum.length));
        let peak = 0;
        for (let bin = start; bin < end; bin++) peak = Math.max(peak, spectrum[bin]);
        frame.bands[index] = peak / 255;
      }
      for (let index = 0; index < frame.waveform.length; index++) {
        frame.waveform[index] = Math.max(-1, Math.min(1, samples[Math.floor(index * samples.length / frame.waveform.length)]));
      }
    },
  };
}

// Ambient motion for players that only expose playback state.
export function playbackMotion(seconds: number, frame: AudioFrame, bpm?: number) {
  const phase = bpm ? seconds * bpm / 60 * 2 * Math.PI : seconds * 2.2;
  const pulse = bpm ? ((1 + Math.cos(phase)) / 2) ** 2 : 0;
  frame.level = bpm ? 0.12 + 0.88 * pulse : 0.32 + 0.13 * Math.sin(phase) + 0.07 * Math.sin(phase * 1.7);
  for (let index = 0; index < frame.bands.length; index++) {
    const angle = index * Math.PI * 2 / frame.bands.length;
    frame.bands[index] = 0.35 * pulse + 0.29 + 0.17 * Math.sin(angle * 3 - phase) + 0.12 * Math.sin(angle * 7 + phase * 1.4);
  }
  for (let index = 0; index < frame.waveform.length; index++) {
    const angle = index * Math.PI * 2 / frame.waveform.length;
    frame.waveform[index] = 0.47 * Math.sin(angle * 5 + phase) + 0.18 * Math.sin(angle * 9 - phase * 1.3);
  }
}
