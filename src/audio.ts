let context: AudioContext | undefined;
export function sound(kind: "remove" | "error" | "win") {
  try {
    context ||= new AudioContext();
    void context.resume();
    const notes =
      kind === "win"
        ? [523, 659, 784]
        : kind === "error"
          ? [180, 140]
          : [520, 760];
    notes.forEach((frequency, i) => {
      const osc = context!.createOscillator(),
        gain = context!.createGain(),
        t = context!.currentTime + i * 0.09;
      osc.type = "sine";
      osc.frequency.value = frequency;
      gain.gain.setValueAtTime(0.045, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      osc.connect(gain).connect(context!.destination);
      osc.start(t);
      osc.stop(t + 0.17);
    });
  } catch {
    /* Audio may be unavailable until the first user gesture. */
  }
}
