/** Computes sounds away from the main thread, so building the library never costs a frame. */
import { impulse } from './dsp.js';
import { make, type SoundName } from './recipes.js';
import { SPACES } from './sites.js';

export type Job =
  | { kind: 'sound'; name: SoundName; take: number }
  | { kind: 'space'; space: keyof typeof SPACES; rate: number };
export type Done = Job & { channels: Float32Array<ArrayBuffer>[] };

const scope = self as unknown as {
  onmessage: (e: MessageEvent<Job>) => void;
  postMessage(done: Done, transfer: Transferable[]): void;
};

scope.onmessage = ({ data }) => {
  const channels =
    data.kind === 'sound'
      ? make(data.name, data.take)
      : (impulse(data.rate, 7, SPACES[data.space]) as Float32Array<ArrayBuffer>[]);
  scope.postMessage(
    { ...data, channels },
    channels.map((c) => c.buffer),
  );
};
